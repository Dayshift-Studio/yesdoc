// @yesdoc/verify: checks a sealed PDF, in the browser or anywhere with
// WebCrypto, without asking the server that sealed it.
//
// It finds each seal's byte range, hashes the bytes the range covers, and
// compares that with the digest inside the seal. Then it checks the seal's
// signature with the certificate the seal carries, and that the last seal
// reaches the end of the file, so nothing was added after it.
//
// What a pass means: the file is byte for byte what the holder of that
// certificate sealed. It does not say who that holder is. A yesdoc install
// makes its own certificate, so compare `certificate.sha256` with the one the
// install publishes, or ask the install's check page about `sha256`.

import { checkCms, digest, hex, type CertificateFacts, type Hash } from "./cms.ts";

export type { CertificateFacts, Hash };

export type SignatureCheck = {
  /** [start, length, start, length]: the two runs of bytes the seal covers. */
  byteRange: [number, number, number, number];
  /** True when the second run ends at the end of the file. */
  coversWholeFile: boolean;
  /** For example "ETSI.CAdES.detached". */
  subFilter: string | null;
  /** The time the sealer wrote into the seal (/M), as ISO 8601. A claim, not proof. */
  signedAt: string | null;
  digestAlgorithm: Hash | null;
  /** The hash of the covered bytes equals the digest inside the seal. */
  digestMatches: boolean;
  /** The seal's signature checks out against the certificate it carries. */
  signatureValid: boolean;
  certificate: CertificateFacts | null;
  /** A timestamp token is attached. Its own signature is not checked here. */
  timestamped: boolean;
  /** Why the seal fails, in plain words. Empty when it passes. */
  problems: string[];
};

export type Status =
  /** Sealed, every check passed, and nothing follows the last seal. */
  | "intact"
  /** The seals check out, but bytes were added after the last one. */
  | "appended"
  /** A seal is present but fails a check. */
  | "broken"
  /** No seal was found. */
  | "unsealed";

export type VerifyResult = {
  status: Status;
  /** SHA-256 of the whole file, as hex. A host's check page looks it up by this. */
  sha256: string;
  size: number;
  /** Every seal in the file, in the order they appear. */
  signatures: SignatureCheck[];
};

const HEX_DIGIT = /^[0-9a-fA-F]$/;
const WHITESPACE = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);

/** SHA-256 of some bytes, as lowercase hex. */
export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  return hex(await digest("SHA-256", bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)));
}

function hexToBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length >> 1);

  for (let i = 0; i < out.length; i++) out[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);

  return out;
}

/** D:YYYYMMDDHHmmSSOHH'mm' (PDF 32000 7.9.4) to ISO 8601, or null. */
export function pdfDate(value: string): string | null {
  const match = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([Zz+-])(\d{2})?'?(\d{2})?'?)?/.exec(value);

  if (!match) return null;

  const [, year, month = "01", day = "01", hour = "00", minute = "00", second = "00", sign, offsetHours = "00", offsetMinutes = "00"] = match;
  const zone = !sign || sign === "Z" || sign === "z" ? "Z" : `${sign}${offsetHours}:${offsetMinutes}`;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** The signature dictionary's text around a byte range, without the hex in its gap. */
function dictionaryText(text: string, at: number, gapStart: number, gapEnd: number): string {
  const objectStart = Math.max(text.lastIndexOf(" obj", at), at - 4096, 0);
  const endAfterGap = text.indexOf("endobj", Math.max(gapEnd, at));
  const objectEnd = endAfterGap === -1 ? Math.min(text.length, at + 4096) : endAfterGap;

  if (gapStart >= objectStart && gapEnd <= objectEnd) {
    return text.slice(objectStart, gapStart) + text.slice(gapEnd, objectEnd);
  }

  return text.slice(objectStart, objectEnd);
}

async function checkSignature(
  bytes: Uint8Array,
  text: string,
  at: number,
  byteRange: [number, number, number, number],
): Promise<SignatureCheck> {
  const [a, b, c, d] = byteRange;
  const problems: string[] = [];
  const dictionary = dictionaryText(text, at, a + b, c);
  const subFilter = /\/SubFilter\s*\/([^\s/<>[\]()]+)/.exec(dictionary)?.[1] ?? null;
  const signedAtText = /\/M\s*\((D:[^)]*)\)/.exec(dictionary)?.[1];
  const check: SignatureCheck = {
    byteRange,
    coversWholeFile: false,
    subFilter,
    signedAt: signedAtText ? pdfDate(signedAtText) : null,
    digestAlgorithm: null,
    digestMatches: false,
    signatureValid: false,
    certificate: null,
    timestamped: false,
    problems,
  };

  // The ranges must start at byte 0, leave a gap, and stay inside the file.
  if (a !== 0 || b <= 0 || c <= a + b + 1 || d < 0 || c + d > bytes.length) {
    problems.push("The seal's byte range does not fit this file.");
    return check;
  }

  // The gap must hold exactly the seal: <hex>, and nothing else.
  const gap = text.slice(a + b, c);

  if (gap[0] !== "<" || gap[gap.length - 1] !== ">" || gap.length % 2 !== 0) {
    problems.push("The gap in the seal's byte range holds something other than the seal.");
    return check;
  }

  for (let i = 1; i < gap.length - 1; i++) {
    if (!HEX_DIGIT.test(gap[i]!)) {
      problems.push("The gap in the seal's byte range holds something other than the seal.");
      return check;
    }
  }

  check.coversWholeFile = bytes.subarray(c + d).every((byte) => WHITESPACE.has(byte));

  if (subFilter === "ETSI.RFC3161") {
    problems.push("Document timestamps are not checked yet.");
    return check;
  }

  // Zeros pad the slot after the signature; the DER header says where it ends.
  const cms = hexToBytes(gap.slice(1, -1));
  const signedContent = new Uint8Array(b + d);

  signedContent.set(bytes.subarray(a, a + b), 0);
  signedContent.set(bytes.subarray(c, c + d), b);

  const result = await checkCms(cms, signedContent);

  return { ...check, ...result, problems: [...problems, ...result.problems] };
}

/**
 * Checks every seal in a PDF. It never throws on a bad file: what is wrong is
 * in `status` and in each signature's `problems`.
 */
export async function verifyPdf(input: Uint8Array | ArrayBuffer): Promise<VerifyResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  // One character per byte, so string offsets are byte offsets.
  const text = new TextDecoder("latin1").decode(bytes);
  const pattern = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
  const signatures: SignatureCheck[] = [];

  for (const match of text.matchAll(pattern)) {
    const range = match.slice(1, 5).map(Number) as [number, number, number, number];

    signatures.push(await checkSignature(bytes, text, match.index, range));
  }

  const last = signatures.reduce<SignatureCheck | undefined>(
    (latest, signature) => (!latest || signature.byteRange[2] + signature.byteRange[3] > latest.byteRange[2] + latest.byteRange[3] ? signature : latest),
    undefined,
  );
  let status: Status;

  if (!last) status = "unsealed";
  else if (signatures.some((signature) => signature.problems.length > 0 || !signature.digestMatches || !signature.signatureValid)) status = "broken";
  else if (!last.coversWholeFile) status = "appended";
  else status = "intact";

  return { status, sha256: await sha256Hex(bytes), size: bytes.length, signatures };
}
