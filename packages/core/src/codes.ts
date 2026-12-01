// One-time codes (rule 7 in docs/plan.md). A code goes to the address the
// sender set, is stored only as a hash, expires in 10 minutes, allows 5
// tries, is used once, and is tied to one frozen version.

import { randomBytes, randomInt } from "node:crypto";

import { sha256 } from "./canonical.ts";

export const CODE_TTL_MS = 10 * 60 * 1000;
export const CODE_TRIES = 5;
/** Codes one signer may ask for on one version before they must wait for a new one. */
export const CODES_PER_VERSION = 5;

/** What a sender needs to deliver a code. The real mailer is a later step. */
export type CodeMessage = {
  to: string;
  code: string;
  /** The document's title, and the version the code is tied to. */
  title: string;
  n: number;
  expiresAt: Date;
};

/** Delivers a code to the signer. Kept small, like SealKey, so a host can
 * plug in its own mail or text service. */
export interface CodeSender {
  send(message: CodeMessage): Promise<void>;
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
