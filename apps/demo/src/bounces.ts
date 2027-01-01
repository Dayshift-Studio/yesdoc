// News from Resend about an email it accepted and then couldn't deliver, such as
// one to a mistyped address. Signed the way Svix signs webhooks:
// https://docs.svix.com/receiving/verifying-payloads/how-manual
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** How old, or how far ahead, a signed request may be. */
const TOLERANCE = 5 * 60;
/** What Resend calls an email that will not arrive. A delay is still being tried. */
const LOST = new Set(["email.bounced", "email.failed", "email.suppressed"]);

/** Which signing email this is. The signer's id is hashed, since a tag can't hold every character an id can. */
export const signingTags = (docId: string, rev: number, signerId: string, round = 0) => ({
  doc: docId, rev: String(rev), signer: signerTag(signerId),
  // No round on the first attempt also matches existing messages in flight.
  ...(round ? { round: String(round) } : {}),
});
export const signerTag = (signerId: string) => createHash("sha256").update(signerId).digest("hex").slice(0, 24);

/** Whether Resend sent this body, now. */
export function fromResend(secret: string, headers: Record<string, string | string[] | undefined>, body: string, now: Date): boolean {
  const id = String(headers["svix-id"] ?? ""), sent = String(headers["svix-timestamp"] ?? "");
  if (!id || !/^\d{1,12}$/.test(sent) || Math.abs(now.getTime() / 1000 - Number(sent)) > TOLERANCE) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (!key.length) return false;
  const right = createHmac("sha256", key).update(`${id}.${sent}.${body}`).digest();
  return String(headers["svix-signature"] ?? "").split(" ").some((one) => {
    if (!one.startsWith("v1,")) return false;
    const given = Buffer.from(one.slice(3), "base64");
    return given.length === right.length && timingSafeEqual(given, right);
  });
}

/** The signing email that was lost, or nothing when this is about anything else. */
export function lostInvite(body: string): { docId: string; rev: number; signer: string; round: number } | undefined {
  let event: any;
  try { event = JSON.parse(body); } catch { return; }
  const tags = event?.data?.tags;
  if (!LOST.has(event?.type) || !tags) return;
  const { doc, rev, signer } = tags;
  if (typeof doc !== "string" || !/^[\w-]{22}$/.test(doc) || !/^\d{1,6}$/.test(String(rev)) || !/^[0-9a-f]{24}$/.test(String(signer))) return;
  if (tags.round !== undefined && (typeof tags.round !== "string" || !/^[1-9]\d{0,8}$/.test(tags.round))) return;
  return { docId: doc, rev: Number(rev), signer: String(signer), round: Number(tags.round ?? 0) };
}
