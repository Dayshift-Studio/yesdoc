// Who is acting: kept on every log line a step writes, so the record says
// which side moved and whether a person did it on the page or an agent did it
// for them. The host says who is acting for the length of a request (actAs);
// the service reads it when it writes a line. Because the line is in the hash
// chain, who-did-what can't be changed later without breaking the log.

import { AsyncLocalStorage } from "node:async_hooks";

export type Actor = {
  /** Whose side moved: the business that sent it, or the person it was sent to. */
  side: "business" | "signer";
  /** "page": a person on a YesDoc page. "card": a person pressing in the
   * agreement their AI chat draws (the model can't press for them). "agent":
   * an AI acting through a connector for that side. "api": a program posting
   * to the API. */
  via: "page" | "card" | "agent" | "api";
  /** The agent's own name as it registered (e.g. "Claude"), when via is "agent". */
  agent?: string;
  /** Set when a person sent what an AI drafted for them. */
  drafted?: "agent";
};

const acting = new AsyncLocalStorage<Actor>();

/** Runs `fn` with `actor` as the one acting. */
export function actAs<T>(actor: Actor, fn: () => T): T {
  return acting.run(actor, fn);
}

/** Who is acting now, or undefined outside actAs. The object is the one
 * passed to actAs, so a host can name the agent once it knows it. */
export function actor(): Actor | undefined {
  return acting.getStore();
}

/** A copy fit for a log line: plain strings, nothing empty, names cut short. */
export function actorData(one: Actor | undefined): Record<string, string> | undefined {
  if (!one) return undefined;
  const clean = (text: unknown) => (typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) : "");
  const agent = one.via === "agent" ? clean(one.agent) : "";
  return { side: one.side, via: one.via, ...(agent ? { agent } : {}), ...(one.drafted ? { drafted: one.drafted } : {}) };
}
