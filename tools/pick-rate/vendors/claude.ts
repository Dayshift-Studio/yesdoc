// Claude, through the Anthropic SDK. Credentials come from the environment.

import Anthropic from "@anthropic-ai/sdk";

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
