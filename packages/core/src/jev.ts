// Jev, TypeSafe AI's decision model, as the thing that says what each line,
// box and field on an uploaded form is for. It answers typed questions with
// a choice and a probability and writes no text, so nothing it says can end
// up in a document: it only picks among the kinds of place we name.
//
// Called through Vercel's AI Gateway. The form's text leaves the install
// when this is on, so a host turns it on only with zero data retention
// arranged for its gateway key.

import type { Answer, Decide } from "./form.ts";

export const JEV_URL = "https://ai-gateway.vercel.sh/v1/evaluate";
export const JEV_MODEL = "typesafe-ai/jev";

export type JevOptions = { apiKey: string; model?: string; url?: string; fetch?: typeof fetch; /** Gives up after this long, and the form is read by rule. */ timeoutMs?: number };

/** A choice answer, in whichever of the shapes the gateway and TypeSafe's own API give it. */
export function readAnswer(raw: unknown): Answer | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const one = raw as Record<string, unknown>;
  const choice = [one.choice, one.value, one.answer].find((value): value is string => typeof value === "string");
  if (!choice) return undefined;
  const each = [one.probabilities, one.choices].find((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object");
  const probability = [one.probability, one.confidence, each?.[choice]].find((value): value is number => typeof value === "number");
  // No probability given: the choice is taken as made.
  return { choice, probability: probability ?? 1 };
}

export function jevDecide(options: JevOptions): Decide {
  const call = options.fetch ?? fetch;
  return async ({ state, questions }) => {
    const response = await call(options.url ?? JEV_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${options.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: options.model ?? JEV_MODEL, state, questions }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
    if (!response.ok) throw new Error(`The decision model answered ${response.status}.`);
    const body = (await response.json()) as { answers?: Record<string, unknown> };
    const answers: Record<string, Answer> = {};
    for (const [name, raw] of Object.entries(body.answers ?? {})) {
      const answer = readAnswer(raw);
      if (answer) answers[name] = answer;
    }
    return answers;
  };
}

/** The decider a host's settings ask for: on only with YESDOC_JEV=1 and a gateway key. */
export function decideFromEnv(env: Record<string, string | undefined>, call?: typeof fetch): Decide | undefined {
  const apiKey = env.AI_GATEWAY_API_KEY?.trim();
  if (env.YESDOC_JEV !== "1" || !apiKey) return undefined;
  return jevDecide({ apiKey, model: env.YESDOC_JEV_MODEL?.trim() || undefined, fetch: call });
}
