// A local agent can send the original file directly. The opaque token is
// valid for one PDF and grants neither read access nor a signing credential.
import { createHmac, randomBytes } from "node:crypto";
import { sha256, YesdocError, type Doc, type FrozenDoc, type SigningService, type Store } from "@yesdoc/core";

export const LOCAL_PDF_BYTES = 4 * 1024 * 1024;
const transferLifetime = 10 * 60_000;

/** For display and excluding personal paperwork from reusable layouts.
 * The account check, never this marker, determines who can sign. */
export function isPersonalPdf(doc: Doc | FrozenDoc): boolean {
  return !!doc.form && doc.parts.length === 1 && doc.parts[0]?.id === "personal_signature" &&
    doc.parts[0].kind === "text" && doc.signers.length === 1 && !doc.cc?.length &&
    !!doc.from.email && doc.from.email === doc.signers[0]!.email;
}

export function localPdfTransfer(options: {
  service: SigningService;
  store: Store;
  now: () => Date;
  publicUrl: string;
  businessKey: string;
  selfSignUrl: (owner: string) => Promise<((pdf: string) => string) | undefined>;
}) {
  const { service, store, now, selfSignUrl } = options;
  const hash = (...parts: string[]) => createHmac("sha256", options.businessKey)
    .update(JSON.stringify(["yesdoc-local-pdf-v1", ...parts])).digest("hex");
  const idOf = (token: string) => "local_pdf_" + hash("token", token);
  const invalid = () => new YesdocError("bad_transfer", "Request a new upload for the original PDF from your connected YesDoc account.");

  async function issue(owner: string, digest: string) {
    if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest) || !await selfSignUrl(owner)) throw invalid();
    const token = randomBytes(32).toString("base64url");
    // Use the existing atomic challenge store in a separate namespace.
    // Neither the upload secret nor the content-addressed PDF id is stored here.
    await store.createChallenge({
      id: idOf(token), docId: "local-pdf", n: 0, to: owner, fingerprint: hash("owner", token, owner),
      codeHash: hash("file", token, digest), maxTries: 1, expiresAt: now().getTime() + transferLifetime,
    });
    return { uploadUrl: new URL("/business/upload/local", options.publicUrl).href, token };
  }

  async function accept(token: string, bytes: Uint8Array) {
    if (!/^[\w-]{43}$/.test(token)) throw invalid();
    if (bytes.byteLength > LOCAL_PDF_BYTES) throw new YesdocError("too_big", "Choose a PDF up to 4 MB.");
    // Consume before parsing or saving anything. Two concurrent requests
    // cannot both succeed, and a changed file requires a new authorization.
    const digest = sha256(bytes);
    const used = await store.consumeChallenge(idOf(token), hash("file", token, digest), now().getTime());
    if (!used.ok || used.challenge.docId !== "local-pdf" || used.challenge.n !== 0 ||
        used.challenge.fingerprint !== hash("owner", token, used.challenge.to)) throw invalid();
    const link = await selfSignUrl(used.challenge.to);
    if (!link) throw invalid();
    // Refuse an existing digital signature before we even store the file.
    // The review page repeats this conservative check for every upload path.
    if (Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes("/ByteRange"))
      throw new YesdocError("bad_pdf", "Ask for the unsigned original to keep the existing digital signature intact.");
    const uploaded = await service.upload(bytes, { localPlacementOnly: true });
    return { selfSignUrl: link(uploaded.pdf) };
  }

  return { issue, accept };
}
