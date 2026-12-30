// A link identifies an agreement, not a person. A short-lived proof permits
// one specific change request or scheduling response. Never sign with it.
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { appendLog, maskEmail, YesdocError, type Doc, type Mailer, type Store } from "@yesdoc/core";
import { letterHtml, plainLook } from "./email.ts";

type Signer = Doc["signers"][number];
export type RequestFields = { signer: string; rev: number; text: string; about: string; wanted: string; withdraw: number; declines: boolean };
export type CodePrompt = { challenge: string; to: string; demoCode?: string; error?: string };
export type ProofFields = RequestFields | { term: string; summary: string; head: string } | { slot: string; answer: "confirmed" | "reschedule"; time: string };
const hour = 3600_000;

export function requestProof(options: {
  businessKey: string; store: Store; now: () => Date; secure: boolean; demo?: boolean;
  links?: { mailer: Mailer; from: string };
}) {
  const { store, now, links } = options;
  const hash = (...parts: unknown[]) => createHmac("sha256", options.businessKey).update(JSON.stringify(["yesdoc-request-v1", ...parts])).digest("hex");
  const identity = (id: string, s: Signer, until: number) => hash("identity", id, s.id, s.email, until);

  function verified(id: string, signers: Signer[], cookies: string, remembered?: string) {
    const match = /(?:^|;\s*)yesdoc_request=(\d{1,15})\.([0-9a-f]{64})(?:;|$)/.exec(cookies);
    if (match && Number(match[1]) > now().getTime()) {
      const signer = signers.find((s) => timingSafeEqual(Buffer.from(match[2]!), Buffer.from(identity(id, s, Number(match[1])))));
      if (signer) return signer.id;
    }
    const known = signers.filter((s) => s.email.trim().toLowerCase() === remembered?.toLowerCase());
    return known.length === 1 ? known[0]!.id : undefined;
  }

  function cookie(id: string, signer: Signer) {
    const until = now().getTime() + hour;
    return `yesdoc_request=${until}.${identity(id, signer, until)}; Path=/d/${id}; HttpOnly; SameSite=Lax; Max-Age=3600${options.secure ? "; Secure" : ""}`;
  }

  async function issue(doc: Doc, signer: Signer, fields: ProofFields) {
    if (!links && !options.demo) throw new YesdocError("no_mail", "Verification email is unavailable. Contact the sender directly.");
    const at = now();
    const id = "request_" + randomBytes(16).toString("base64url");
    const code = String(randomInt(100000, 1000000));
    await appendLog(store, doc.id, { kind: "request.code", data: { signer: signer.id }, at });
    await store.createChallenge({
      id, docId: doc.id, n: 0, to: signer.email, fingerprint: hash(doc.id, fields),
      codeHash: hash(id, doc.id, signer.email, fields, code), maxTries: 5, expiresAt: at.getTime() + 10 * 60_000,
    });
    if (!options.demo && links) {
      try {
        const action = "term" in fields ? `confirm “${fields.summary}”` : "slot" in fields
          ? (fields.answer === "confirmed" ? "confirm the time " : "request another time instead of ") + fields.time
          : fields.withdraw ? (fields.declines ? "change your mind" : "withdraw a change request") : fields.declines ? "decline" : "request a change";
        const lead = `Enter this code to ${action} on “${doc.title}”.`;
        await links.mailer.send({
          from: links.from, to: signer.email, subject: "term" in fields ? "Your YesDoc term verification code" : "slot" in fields ? "Your YesDoc time verification code" : fields.declines ? "Your YesDoc code to answer" : "Your YesDoc change request code",
          text: [
            lead,
            "", `    ${code}`, "", "It expires in 10 minutes. It cannot sign an agreement.",
            "If you did not request this code, ignore this email.",
          ].join("\n"),
          html: letterHtml(plainLook(), { lead: [lead], code, note: "It expires in 10 minutes. It cannot sign an agreement. If you did not request this code, ignore this email." }),
        });
      } catch {
        throw new YesdocError("no_mail", "The verification email couldn't be sent. Try again or contact the sender directly.");
      }
    }
    return { challenge: id, to: maskEmail(signer.email), demoCode: options.demo ? code : undefined };
  }

  async function confirm(doc: Doc, signer: Signer, fields: ProofFields, id: string, code: string) {
    if (!/^request_[\w-]{22}$/.test(id)) return false;
    const result = await store.consumeChallenge(id, hash(id, doc.id, signer.email, fields, code.trim()), now().getTime());
    return result.ok && result.challenge.docId === doc.id && result.challenge.to === signer.email &&
      result.challenge.n === 0 && result.challenge.fingerprint === hash(doc.id, fields);
  }

  return { verified, cookie, issue, confirm };
}
