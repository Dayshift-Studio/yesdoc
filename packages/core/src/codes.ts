// One-time codes (rule 7 in docs/plan.md). A code goes to the address the
// sender set, is stored only as a hash, expires in 10 minutes, allows 5
// tries, is used once, and is tied to one frozen version.

import { randomBytes, randomInt } from "node:crypto";

import { sha256 } from "./canonical.ts";

export const CODE_TTL_MS = 10 * 60 * 1000;
export const CODE_TRIES = 5;
/** Codes one signer may ask for on one version before they must wait for a new one. */
export const CODES_PER_VERSION = 5;

/** What a sender needs to deliver a code. */
export type CodeMessage = {
  /** An email address, or for a text a phone number in international form. */
  to: string;
  /** How it goes. Email unless said. */
  by?: "email" | "text";
  code: string;
  /** The document's title, and the version the code is tied to. */
  title: string;
  n: number;
  expiresAt: Date;
};

/** Delivers a code to the signer. Kept small, like SealKey, so a host can
 * plug in its own mail or text service. mailer.ts has the email one. */
export interface CodeSender {
  send(message: CodeMessage): Promise<void>;
  /** Whether it can send codes by text message, to signers who have a phone. */
  texts?: boolean;
}

/** Where a signer's code goes: their phone by text when they have one and
 * the install can text, otherwise their email. */
export function codeTarget(signer: { email: string; phone?: string }, texts: boolean): { to: string; by: "email" | "text" } {
  return signer.phone && texts ? { to: signer.phone, by: "text" } : { to: signer.email, by: "email" };
}

/** Compare a typed signature with the name the agreement was sent to. */
export function sameSignerName(typed: string, expected: string): boolean {
  const norm = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  return Boolean(norm(typed)) && norm(typed) === norm(expected);
}

export function nameMismatchWarning(typed: string, expected: string): string {
  return `You typed "${typed.trim()}", but this agreement was sent to ${expected}. Check the name, or confirm you want to sign as "${typed.trim()}".`;
}

/** +1 •••-•••-9863 style: the last four digits, enough to recognise. */
export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length < 4 ? "•••" : `•••${digits.slice(-4)}`;
}

/** A signer as someone other than the sender may see them: email and phone masked. */
export function maskSigner<T extends { email: string; phone?: string }>(signer: T): T {
  return { ...signer, email: maskEmail(signer.email), ...(signer.phone ? { phone: maskPhone(signer.phone) } : {}) };
}

/** A code destination as the signer sees it: a masked email or phone. */
export function maskTo(to: string): string {
  return to.startsWith("+") ? maskPhone(to) : maskEmail(to);
}

/** Sends codes as text messages through Twilio's API. */
export function twilioCodeSender(options: { accountSid: string; authToken: string; from: string; fetch?: typeof fetch; timeoutMs?: number }): CodeSender {
  const call = options.fetch ?? fetch;
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(options.accountSid)}/Messages.json`;
  const auth = Buffer.from(`${options.accountSid}:${options.authToken}`).toString("base64");
  return {
    texts: true,
    async send(message) {
      const minutes = Math.round(CODE_TTL_MS / 60_000);
      const title = message.title.replace(/\s+/g, " ").trim().slice(0, 60);
      const body = new URLSearchParams({
        To: message.to,
        // A Messaging Service id (MG…) or a phone number.
        [options.from.startsWith("MG") ? "MessagingServiceSid" : "From"]: options.from,
        Body: `${message.code} is your YesDoc code to sign "${title}". It works once, for ${minutes} minutes. Don't share it: whoever types it signs as you.`,
      });
      let response: Response;
      try {
        response = await call(url, {
          method: "POST",
          headers: { authorization: `Basic ${auth}`, "content-type": "application/x-www-form-urlencoded" },
          body: body.toString(),
          signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
        });
      } catch (error) {
        throw new Error(`Twilio could not be reached: ${(error as Error).message}`, { cause: error });
      }
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        throw new Error(`Twilio refused the text (${response.status}): ${text.slice(0, 300)}`);
      }
    },
  };
}

/** Sends each code the way it says: texts through one sender, email through the other. */
export function codeSenders(email: CodeSender, text?: CodeSender): CodeSender {
  if (!text) return email;
  return { texts: true, send: (message) => (message.by === "text" ? text.send(message) : email.send(message)) };
}

/** Six digits, from the system's secure random source. */
export function newCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function newChallengeId(): string {
  return randomBytes(16).toString("base64url");
}

/** The hash the store keeps. Salted with the challenge id, so the same code
 * on two challenges never gives the same hash. */
export function codeHash(challengeId: string, code: string): string {
  return sha256(`yesdoc-code:${challengeId}:${code.trim()}`);
}

/** j•••@example.com: enough for the signer to recognise, not enough to copy. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "•••";
  return `${email[0]}•••${email.slice(at)}`;
}

/** The demo mode that shows the code on screen. Off unless the host sets
 * YESDOC_DEMO_SHOW_CODE=1 (rule 8). */
export function demoFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.YESDOC_DEMO_SHOW_CODE === "1";
}
