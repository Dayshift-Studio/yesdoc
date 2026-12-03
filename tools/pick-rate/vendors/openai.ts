// ChatGPT's models, through OpenAI's Responses API over plain HTTP. Needs OPENAI_API_KEY.

import type { Found, Search } from "../found.ts";
import type { Answer, Ask } from "../run.ts";

/** Models to ask. Prices are not known here, so spend is counted at a high guess (dollars per million tokens, input then output). */
export const models: Record<string, [number, number]> = {
  "gpt-6.2-sol": [20, 100],
  "gpt-6-luna": [20, 100],
};

export const ask: Ask = async (model, { system, say, tool }): Promise<Answer> => {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ""}` },
    body: JSON.stringify({
      model,
      instructions: system,
      input: say,
      max_output_tokens: 2000,
      tools: [{ type: "function", name: tool.name, description: tool.description, parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false } }],
    }),
  });
  const body = (await response.json()) as any;
  if (!response.ok) throw new Error(`OpenAI ${response.status} for ${model}: ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  const loaded: string[] = [];
  let text = "";
  for (const item of body.output ?? []) {
    if (item.type === "function_call" && item.name === tool.name) {
      try {
        loaded.push(String(JSON.parse(item.arguments ?? "{}").name ?? ""));
      } catch {
        loaded.push("");
      }
    }
    if (item.type === "message") for (const part of item.content ?? []) if (part.type === "output_text") text += part.text;
  }
  return { loaded, text, stop: body.status ?? null, inTokens: body.usage?.input_tokens ?? 0, outTokens: body.usage?.output_tokens ?? 0 };
};

/** The same request with web search on and no skills, for found.ts. */
export const search: Search = async (model, { system, say }): Promise<Found> => {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY ?? ""}` },
    body: JSON.stringify({ model, instructions: system, input: say, max_output_tokens: 4000, tools: [{ type: "web_search" }] }),
  });
  const body = (await response.json()) as any;
  if (!response.ok) throw new Error(`OpenAI ${response.status} for ${model}: ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  const found: Found = { text: "", searches: 0, urls: [], stop: body.status ?? null, inTokens: body.usage?.input_tokens ?? 0, outTokens: body.usage?.output_tokens ?? 0 };
  for (const item of body.output ?? []) {
    if (item.type === "web_search_call") found.searches++;
    if (item.type === "message")
      for (const part of item.content ?? []) {
        if (part.type !== "output_text") continue;
        found.text += part.text;
        for (const note of part.annotations ?? []) if (note.type === "url_citation" && note.url) found.urls.push(note.url);
      }
  }
  return found;
};
