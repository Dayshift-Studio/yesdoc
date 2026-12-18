// App-only controls for the sender's PDF preview. Keep the general-purpose
// send_document tool out of the frame. The approval is for one immutable
// proposal, never a template, a mutable draft or another account's document.
import { createHmac, timingSafeEqual } from "node:crypto";

export const FORM_PASS = "yesdoc/formPass";
const privateTool = {
  ui: { visibility: ["app"] }, "openai/visibility": "private", "openai/widgetAccessible": true,
};
const proposalId = { type: "string", minLength: 1 };
const emails = { type: "array", items: { type: "string" } };
export const FORM_ACTIONS = [
  {
    name: "card_send_form", title: "Send the reviewed PDF for signature",
    description: "Only from the PDF card after the sender reviews this proposal and presses Send for signature.",
    inputSchema: {
      type: "object", additionalProperties: false,
      properties: {
        proposalId, pass: { type: "string" }, confirmed: { type: "boolean", const: true },
        to: emails, cc: emails, senderEmail: { type: "string" },
      },
      required: ["proposalId", "pass", "confirmed", "to", "cc", "senderEmail"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true, idempotentHint: true },
    _meta: privateTool,
  },
  {
    name: "card_form_status", title: "Check this PDF invitation",
    description: "Read the current status of the sender's PDF proposal. Never sends or resends an email.",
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
