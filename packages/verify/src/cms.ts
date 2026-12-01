// Reads a detached CMS signature (RFC 5652) as PDF seals carry it, and checks
// it with WebCrypto: the message digest against the signed bytes, and the
// signer's signature over its signed attributes. RSA keys only for now, which
// is what yesdoc seals with.

import { children, content, context, DerError, equalBytes, expect, oid, read, TAG, text, whole, type Node } from "./der.ts";

const OID = {
  signedData: "1.2.840.113549.1.7.2",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  timeStampToken: "1.2.840.113549.1.9.16.2.14",
  commonName: "2.5.4.3",
  organization: "2.5.4.10",
  rsaEncryption: "1.2.840.113549.1.1.1",
} as const;

const DIGESTS: Record<string, Hash> = {
  "2.16.840.1.101.3.4.2.1": "SHA-256",
  "2.16.840.1.101.3.4.2.2": "SHA-384",
  "2.16.840.1.101.3.4.2.3": "SHA-512",
};

const RSA_SIGNATURES: Record<string, Hash> = {
  "1.2.840.113549.1.1.11": "SHA-256",
  "1.2.840.113549.1.1.12": "SHA-384",
  "1.2.840.113549.1.1.13": "SHA-512",
};

export type Hash = "SHA-256" | "SHA-384" | "SHA-512";

export type CertificateFacts = {
  /** SHA-256 of the certificate, as hex. Compare it with the install's published seal certificate. */
  sha256: string;
  /** The names the certificate claims. Only a certificate authority vouches for them. */
  commonName: string | null;
  organization: string | null;
  /** True when the certificate names itself as its issuer, as each install's own seal does. */
  selfSigned: boolean;
};

export type CmsCheck = {
  digestAlgorithm: Hash | null;
  digestMatches: boolean;
  signatureValid: boolean;
  certificate: CertificateFacts | null;
  timestamped: boolean;
  problems: string[];
};

type Certificate = {
  node: Node;
  issuer: Uint8Array;
  serial: Uint8Array;
  subject: Uint8Array;
  subjectKeyId: Uint8Array | null;
  spki: Node;
};

/** A copy only when the bytes are not already backed by a plain ArrayBuffer. */
export function plain(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer ? (bytes as Uint8Array<ArrayBuffer>) : new Uint8Array(bytes);
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function digest(hash: Hash, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest(hash, plain(data)));
}

function readCertificate(bytes: Uint8Array, node: Node): Certificate {
  const tbs = expect(children(bytes, expect(node, TAG.sequence, "a certificate"))[0], TAG.sequence, "a certificate body");
  const fields = children(bytes, tbs);
  const at = fields[0]?.tag === context(0) ? 1 : 0;
  const serial = expect(fields[at], TAG.integer, "a serial number");
  const issuer = expect(fields[at + 2], TAG.sequence, "an issuer");
  const subject = expect(fields[at + 4], TAG.sequence, "a subject");
  const spki = expect(fields[at + 5], TAG.sequence, "a public key");
  let subjectKeyId: Uint8Array | null = null;

  // Extensions are [3] { SEQUENCE OF Extension { id, critical?, OCTET STRING } }.
  const extensions = fields.find((field) => field.tag === context(3));

  if (extensions) {
    for (const extension of children(bytes, expect(children(bytes, extensions)[0], TAG.sequence, "extensions"))) {
      const parts = children(bytes, extension);

      if (parts[0] && oid(bytes, parts[0]) === "2.5.29.14") {
        const wrapped = parts[parts.length - 1]!;
        const inner = read(bytes, wrapped.contentStart, wrapped.end);

        subjectKeyId = content(bytes, inner);
      }
    }
  }

  return {
    node,
    issuer: whole(bytes, issuer),
    serial: content(bytes, serial),
    subject: whole(bytes, subject),
    subjectKeyId,
    spki,
  };
}

function nameField(name: Uint8Array, wanted: string): string | null {
  const root = read(name);

  for (const rdn of children(name, root)) {
    for (const pair of children(name, rdn)) {
      const [type, value] = children(name, pair);

      if (type && value && oid(name, type) === wanted) return text(name, value);
    }
  }

  return null;
}

function attributes(bytes: Uint8Array, node: Node): Map<string, Node[]> {
  const out = new Map<string, Node[]>();

  for (const attribute of children(bytes, node)) {
    const [type, values] = children(bytes, expect(attribute, TAG.sequence, "an attribute"));

    out.set(oid(bytes, type!), children(bytes, expect(values, TAG.set, "attribute values")));
  }

  return out;
}

async function verifySignature(
  bytes: Uint8Array,
  certificate: Certificate,
  algorithm: string,
  digestHash: Hash,
  signature: Uint8Array,
  signed: Uint8Array,
): Promise<boolean> {
  const spki = whole(bytes, certificate.spki);
  const [keyAlgorithm] = children(bytes, certificate.spki);
  const [keyType] = children(bytes, expect(keyAlgorithm, TAG.sequence, "a key algorithm"));
  const type = oid(bytes, keyType!);

  if (type === OID.rsaEncryption) {
    const hash = algorithm === OID.rsaEncryption ? digestHash : RSA_SIGNATURES[algorithm];

    if (!hash) throw new DerError(`The signature algorithm ${algorithm} is not supported.`);

    const key = await crypto.subtle.importKey("spki", plain(spki), { name: "RSASSA-PKCS1-v1_5", hash }, false, ["verify"]);

    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, plain(signature), plain(signed));
  }

  throw new DerError(`The key type ${type} is not supported.`);
}

/**
 * Checks a detached CMS signature over `signedContent`. Every failure is
 * reported in `problems` rather than thrown.
 */
export async function checkCms(bytes: Uint8Array, signedContent: Uint8Array): Promise<CmsCheck> {
  const result: CmsCheck = {
    digestAlgorithm: null,
    digestMatches: false,
    signatureValid: false,
    certificate: null,
    timestamped: false,
    problems: [],
  };

  try {
    const contentInfo = children(bytes, expect(read(bytes), TAG.sequence, "a CMS ContentInfo"));

    if (oid(bytes, contentInfo[0]!) !== OID.signedData) throw new DerError("The seal is not CMS SignedData.");

    const signedData = expect(children(bytes, expect(contentInfo[1], context(0), "signed data"))[0], TAG.sequence, "signed data");
    const parts = children(bytes, signedData);
    const encapsulated = children(bytes, expect(parts[2], TAG.sequence, "the encapsulated content"));

    if (encapsulated.length > 1) result.problems.push("The signature carries its own content instead of signing the file.");

    const certificates = parts
      .filter((part) => part.tag === context(0))
      .flatMap((part) => children(bytes, part))
      .filter((node) => node.tag === TAG.sequence)
      .map((node) => readCertificate(bytes, node));
    const signerInfos = children(bytes, expect(parts[parts.length - 1], TAG.set, "signer infos"));

    if (signerInfos.length !== 1) throw new DerError(`Expected one signer, found ${String(signerInfos.length)}.`);

    const signer = children(bytes, expect(signerInfos[0], TAG.sequence, "a signer info"));
    const [, sid, digestAlgorithm] = signer;
    const signedAttributes = signer.find((node) => node.tag === context(0));

    if (!signedAttributes) throw new DerError("The signer has no signed attributes.");

    const afterAttributes = signer.indexOf(signedAttributes) + 1;
    const signatureAlgorithm = expect(signer[afterAttributes], TAG.sequence, "a signature algorithm");
    const signatureValue = expect(signer[afterAttributes + 1], TAG.octetString, "a signature value");
    const unsigned = signer.find((node) => node.tag === context(1));

    const digestOid = oid(bytes, children(bytes, expect(digestAlgorithm, TAG.sequence, "a digest algorithm"))[0]!);
    const hash = DIGESTS[digestOid];

    if (!hash) throw new DerError(`The digest algorithm ${digestOid} is not supported.`);
    result.digestAlgorithm = hash;

    // The message digest attribute must equal the hash of the signed bytes.
    const signedAttrs = attributes(bytes, signedAttributes);
    const messageDigest = signedAttrs.get(OID.messageDigest)?.[0];

    if (!messageDigest) throw new DerError("The signer has no message digest.");

    result.digestMatches = equalBytes(
      content(bytes, expect(messageDigest, TAG.octetString, "a message digest")),
      await digest(hash, signedContent),
    );
    if (!result.digestMatches) result.problems.push("The file was changed after it was sealed: its hash does not match the seal.");

    // Find the signer's certificate, by issuer and serial or by key id.
    let certificate: Certificate | undefined;

    if (sid?.tag === TAG.sequence) {
      const [issuer, serial] = children(bytes, sid);

      certificate = certificates.find(
        (candidate) =>
          equalBytes(candidate.issuer, whole(bytes, issuer!)) && equalBytes(candidate.serial, content(bytes, serial!)),
      );
    } else if (sid?.tag === context(0, false)) {
      certificate = certificates.find(
        (candidate) => candidate.subjectKeyId && equalBytes(candidate.subjectKeyId, content(bytes, sid)),
      );
    }

    if (!certificate) throw new DerError("The seal does not include the certificate that made it.");

    const certificateBytes = whole(bytes, certificate.node);
    const certificateHash = await digest("SHA-256", certificateBytes);

    result.certificate = {
      sha256: hex(certificateHash),
      commonName: nameField(certificate.subject, OID.commonName),
      organization: nameField(certificate.subject, OID.organization),
      selfSigned: equalBytes(certificate.subject, certificate.issuer),
    };

    // ESS signing-certificate-v2, when present, must name this certificate.
    const essAttribute = signedAttrs.get(OID.signingCertificateV2)?.[0];

    if (essAttribute) {
      const [certIds] = children(bytes, essAttribute);
      const [first] = children(bytes, expect(certIds, TAG.sequence, "certificate ids"));
      const idParts = children(bytes, expect(first, TAG.sequence, "a certificate id"));
      const essHash = idParts[0]?.tag === TAG.sequence ? DIGESTS[oid(bytes, children(bytes, idParts[0])[0]!)] : "SHA-256";
      const essValue = idParts.find((node) => node.tag === TAG.octetString);

      if (!essHash || !essValue) {
        result.problems.push("The seal's certificate reference cannot be read.");
      } else if (!equalBytes(content(bytes, essValue), await digest(essHash, certificateBytes))) {
        result.problems.push("The seal names a different certificate from the one it carries.");
      }
    }

    // The signature covers the signed attributes encoded as a SET (RFC 5652 5.4).
    const signedAttributesDer = new Uint8Array(whole(bytes, signedAttributes));

    signedAttributesDer[0] = TAG.set;
    result.signatureValid = await verifySignature(
      bytes,
      certificate,
      oid(bytes, children(bytes, signatureAlgorithm)[0]!),
      hash,
      content(bytes, signatureValue),
      signedAttributesDer,
    );
    if (!result.signatureValid) result.problems.push("The seal's signature does not match its certificate.");

    result.timestamped = Boolean(unsigned && attributes(bytes, unsigned).has(OID.timeStampToken));
  } catch (error) {
    result.problems.push(error instanceof Error ? error.message : String(error));
  }

  return result;
}
