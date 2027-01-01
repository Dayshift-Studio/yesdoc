import { html, type Html } from "./html.ts";
import { agentMark } from "./marks.ts";
import type { SiteFacts } from "./site.ts";

// The published app authenticates against Dayshift’s connector. Other installs
// need their own MCP address, even when they support OAuth.
export function hasChatGPTListing(facts: Pick<SiteFacts, "setup" | "connector" | "demo" | "publicUrl" | "connectorUrl">): boolean {
  return !!facts.setup && facts.connector && !facts.demo
    && facts.publicUrl === "https://yesdoc.app" && facts.connectorUrl === "https://yesdoc.dev";
}

// Keep this separate from openIn(), where a reader chooses to share a link.
// No return URL, campaign data, prompt or agreement belongs in this URL.
export const CHATGPT_LISTING = "https://chatgpt.com/plugins/plugin_asdk_app_6b25b26e09e481919211e163e5e2d0a0?search=yesdoc";

export function chatGPTLink(label = "Open in ChatGPT", buttonClass?: string): Html {
  return html`<a class="${buttonClass ?? "chatgpt-link"}" href="${CHATGPT_LISTING}" target="_blank" rel="noopener noreferrer">${buttonClass ? agentMark("chatgpt", 20) : ""}${label}</a>`;
}
