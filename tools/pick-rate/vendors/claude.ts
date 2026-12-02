// Claude, through the Anthropic SDK. Credentials come from the environment.

import Anthropic from "@anthropic-ai/sdk";

import type { Found, Search } from "../found.ts";
import type { Answer, Ask } from "../run.ts";

/** Dollars per million tokens, input then output, as read on 2026-12-01. */
export const models: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
};

let client: Anthropic | undefined;

export const ask: Ask = async (model, { system, say, tool }): Promise<Answer> => {
  client ??= new Anthropic();
  // No fallback model on purpose: a rescue by another model would be counted
  // against the wrong one. A refusal counts as not picked.
  const response = await client.messages.create({
    model,
    max_tokens: 2000,
    system,
    tools: [{ name: tool.name, description: tool.description, input_schema: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false } }],
    messages: [{ role: "user", content: say }],
  });
  const loaded: string[] = [];
  let text = "";
  for (const block of response.content) {
    if (block.type === "tool_use" && block.name === tool.name) loaded.push(String((block.input as { name?: unknown }).name ?? ""));
    if (block.type === "text") text += block.text;
  }
  return { loaded, text, stop: response.stop_reason, inTokens: response.usage.input_tokens, outTokens: response.usage.output_tokens };
};

/** The same request with web search on and no skills, for found.ts. */
export const search: Search = async (model, { system, say }): Promise<Found> => {
  client ??= new Anthropic();
  // The newer search tool is not offered on Haiku.
  const tool: Anthropic.ToolUnion = model.includes("haiku") ? { type: "web_search_20250305", name: "web_search", max_uses: 3 } : { type: "web_search_20260209", name: "web_search", max_uses: 3 };
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: say }];
  const found: Found = { text: "", searches: 0, urls: [], stop: null, inTokens: 0, outTokens: 0 };
  // A turn that pauses for a server tool is sent back as it is to carry on.
  for (let turn = 0; turn < 4; turn++) {
    const response = await client.messages.create({ model, max_tokens: 4000, system, tools: [tool], messages });
    for (const block of response.content) {
      if (block.type === "text") found.text += block.text;
      // The newer search tool searches from code it runs, so its results are not
      // always plain search-result blocks. Take every address in anything that is not the answer.
      else if (block.type !== "thinking" && block.type !== "redacted_thinking") found.urls.push(...(JSON.stringify(block).match(/https?:\/\/[^\s"\\<>)]+/g) ?? []));
    }
    // Any server tool call counts as a search: this request offers no other tool.
    const calls = response.content.filter((block) => block.type === "server_tool_use").length;
    found.searches += Math.max(calls, response.usage.server_tool_use?.web_search_requests ?? 0);
    found.inTokens += response.usage.input_tokens;
    found.outTokens += response.usage.output_tokens;
    found.stop = response.stop_reason;
    if (response.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: response.content });
  }
  return found;
};
