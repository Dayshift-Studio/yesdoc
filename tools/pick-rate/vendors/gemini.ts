// Gemini, through Google's generateContent over plain HTTP. Needs GEMINI_API_KEY.

import type { Found, Search } from "../found.ts";
import type { Answer, Ask } from "../run.ts";

/** Models to ask, by Google's own "latest" names. Prices are not known here, so spend is counted at a high guess (dollars per million tokens, input then output). */
export const models: Record<string, [number, number]> = {
  "gemini-pro-latest": [20, 100],
  "gemini-flash-latest": [20, 100],
};

export const ask: Ask = async (model, { system, say, tool }): Promise<Answer> => {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: say }] }],
      tools: [{ functionDeclarations: [{ name: tool.name, description: tool.description, parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } }] }],
    }),
  });
  const body = (await response.json()) as any;
  if (!response.ok) throw new Error(`Gemini ${response.status} for ${model}: ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  const loaded: string[] = [];
  let text = "";
  const candidate = body.candidates?.[0];
  for (const part of candidate?.content?.parts ?? []) {
    if (part.functionCall?.name === tool.name) loaded.push(String(part.functionCall.args?.name ?? ""));
    if (typeof part.text === "string" && !part.thought) text += part.text;
  }
  const usage = body.usageMetadata ?? {};
  return { loaded, text, stop: candidate?.finishReason ?? null, inTokens: usage.promptTokenCount ?? 0, outTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) };
};

/** The same request with Google Search on and no skills, for found.ts. */
export const search: Search = async (model, { system, say }): Promise<Found> => {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: say }] }], tools: [{ google_search: {} }] }),
  });
  const body = (await response.json()) as any;
  if (!response.ok) throw new Error(`Gemini ${response.status} for ${model}: ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  const candidate = body.candidates?.[0];
  const usage = body.usageMetadata ?? {};
  const ground = candidate?.groundingMetadata ?? {};
  let text = "";
  for (const part of candidate?.content?.parts ?? []) if (typeof part.text === "string" && !part.thought) text += part.text;
  return {
    text,
    searches: (ground.webSearchQueries ?? []).length,
    // Google gives its own redirect address for each source, and the site's name as the title.
    urls: (ground.groundingChunks ?? []).map((chunk: any) => String(chunk.web?.title ?? chunk.web?.uri ?? "")),
    stop: candidate?.finishReason ?? null,
    inTokens: usage.promptTokenCount ?? 0,
    outTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
  };
};
