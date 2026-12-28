// App-only controls for the sender's proposal card, PDF or not. Keep the general-purpose
// send_document tool out of the frame. The approval is for one immutable
// proposal, never a template, a mutable draft or another account's document.
import { createHmac, timingSafeEqual } from "node:crypto";

export const FORM_PASS = "yesdoc/formPass";
/** What Send on a proposal's card confirms: who it goes to and what it comes to, with the pass for that one send. */
export const CARD_SEND = "yesdoc/send";
export type CardSend = { proposalId: string; to: { name: string; email: string; step?: number }[]; cc: string[]; senderEmail?: string; accountCopy?: boolean; totalCents: number; pass: string };
const privateTool = {
  ui: { visibility: ["app"] }, "openai/visibility": "private", "openai/widgetAccessible": true,
};
const proposalId = { type: "string", minLength: 1 };
const emails = { type: "array", items: { type: "string" } };
export const FORM_ACTIONS = [
  {
    name: "card_send_form", title: "Send the reviewed agreement",
    description: "Sends this proposal from the card, once the sender has reviewed it and pressed Send. Used only by the card.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        proposalId, pass: { type: "string" }, confirmed: { type: "boolean", const: true },
        to: emails, cc: emails, senderEmail: { type: "string" },
        totalCents: { type: "integer", minimum: 0 },
      },
      required: ["proposalId", "pass", "confirmed", "to", "cc", "senderEmail"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true, idempotentHint: true },
    _meta: privateTool,
  },
  {
    name: "card_form_status", title: "Check what was sent",
    description: "Reads the current status of the sender's proposal. No email is sent or resent.",
    inputSchema: { type: "object", additionalProperties: false, properties: { proposalId }, required: ["proposalId"] },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    _meta: privateTool,
  },
];

export function formPasses(key: Uint8Array, now: () => Date) {
  function mac(owner: string, id: string, until: number) {
    return createHmac("sha256", key).update(JSON.stringify(["send-form", owner, id, until])).digest("base64url");
  }
  return {
    issue(owner: string, id: string) {
      const until = now().getTime() + 6 * 60 * 60 * 1000;
      return until + "." + mac(owner, id, until);
    },
    valid(owner: string, id: string, value: unknown) {
      if (typeof value !== "string" || !/^\d{1,16}\.[a-zA-Z0-9_-]{43}$/.test(value)) return false;
      const [stamp, hash] = value.split(".");
      const until = Number(stamp);
      return until > now().getTime() && timingSafeEqual(Buffer.from(hash!), Buffer.from(mac(owner, id, until)));
    },
  };
}
