// How a chat is told to host YesDoc's cards.
//
// `ui.domain` is left out on purpose. Each host gives it a different meaning:
// Claude accepts only its own sandbox address, worked out from the exact
// connector URL, and refuses to draw the card for anything else. Left out, the
// host picks its own. ChatGPT wants the app's own domain, so it gets that under
// the name only it reads, "openai/widgetDomain".
//   https://claude.com/docs/connectors/building/mcp-apps/troubleshooting
//   https://developers.openai.com/apps-sdk/reference

import { createHash } from "node:crypto";

/** A card's `_meta`: it may load from and call this install, and nowhere else. */
export function cardFrame(publicUrl: string) {
  const origin = new URL(publicUrl).origin;
  return {
    ui: { prefersBorder: true, csp: { connectDomains: [origin], resourceDomains: [origin] } },
    "openai/widgetDomain": origin,
    "openai/widgetCSP": { connect_domains: [origin], resource_domains: [origin] },
  };
}

/** The mark in a card's address. Chats keep a card by its address, so a changed page or changed frame settings must give a new one. */
export const cardMark = (html: string) =>
  createHash("sha256").update(html).update(JSON.stringify(cardFrame("https://yesdoc.invalid"))).digest("hex").slice(0, 10);
