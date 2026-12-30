// Jev, TypeSafe AI's decision model, as the thing that says what each line,
// box and field on an uploaded form is for. It answers typed questions with
// a choice and a probability and writes no text, so nothing it says can end
// up in a document: it only picks among the kinds of place we name.
//
// Called at TypeSafe's own API with a TypeSafe key, or through Vercel's AI
// Gateway with a gateway key. The form's text leaves the install when this
// is on, so a host turns it on only with zero data retention arranged for
// its key.

import type { Answer, Decide } from "./form.ts";

export const JEV_URL = "https://api.typesafe.ai/v1/systemone";
export const JEV_MODEL = "jev-latest";
export const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/evaluate";
export const GATEWAY_MODEL = "typesafe-ai/jev";

export type JevOptions = { apiKey: string; model?: string; url?: string; fetch?: typeof fetch; /** Gives up after this long, and the form is read by rule. */ timeoutMs?: number };

/** A choice answer, in whichever of the shapes the gateway and TypeSafe's own API give it. */
export function readAnswer(raw: unknown): Answer | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const one = raw as Record<string, unknown>;
  const choice = [one.choice, one.value, one.answer].find((value): value is string => typeof value === "string");
  if (!choice) return undefined;
  const each = [one.probabilities, one.choices].find((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object");
  const probability = [each && Object.hasOwn(each, choice) ? each[choice] : undefined, one.probability, one.confidence].find(value => value !== undefined);
  if (probability !== undefined && (typeof probability !== "number" || !Number.isFinite(probability) || probability < 0 || probability > 1))
    return undefined;
  // No probability given: the choice is taken as made.
  return { choice, probability: probability ?? 1 };
}

export function jevDecide(options: JevOptions): Decide {
  const call = options.fetch ?? fetch;
  return async ({ state, questions }) => {
    const response = await call(options.url ?? JEV_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${options.apiKey}`, "content-type": "application/json" },
      // On the wire a choice's options are its "criteria": a map of each label to what it means.
      body: JSON.stringify({ model: options.model ?? JEV_MODEL, state, questions: Object.fromEntries(Object.entries(questions).map(([name, one]) => [name, { type: one.type, instructions: one.instructions, criteria: one.options }])) }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
    if (!response.ok) throw new Error(`The decision model answered ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
    const body = (await response.json()) as { answers?: Record<string, unknown> };
    const answers: Record<string, Answer> = {};
    for (const [name, raw] of Object.entries(body.answers ?? {})) {
      const answer = readAnswer(raw);
      if (answer) answers[name] = answer;
    }
    return answers;
  };
}

/** The decider a host's settings ask for: on only with YESDOC_JEV=1 and a key. A TypeSafe key (TYPESAFE_AI_API_KEY
 * or TYPESAFE_API_KEY) goes to TypeSafe's own API; else a Vercel AI Gateway key (AI_GATEWAY_API_KEY) to the gateway.
 * A key is only ever sent to the host it belongs to. */
export function decideFromEnv(env: Record<string, string | undefined>, call?: typeof fetch, timeoutMs?: number): Decide | undefined {
  if (env.YESDOC_JEV !== "1") return undefined;
  const model = env.YESDOC_JEV_MODEL?.trim() || undefined;
  const own = env.TYPESAFE_AI_API_KEY?.trim() || env.TYPESAFE_API_KEY?.trim();
  const gatewayKey = env.AI_GATEWAY_API_KEY?.trim();
  const gateway = gatewayKey ? jevDecide({ apiKey: gatewayKey, url: GATEWAY_URL, model: model ?? GATEWAY_MODEL, fetch: call, timeoutMs }) : undefined;
  if (!own) return gateway;
  const direct = jevDecide({ apiKey: own, model, fetch: call, timeoutMs });
  return gateway ? withFallback(direct, gateway) : direct;
}

/** TypeSafe's own API first; once it refuses the key (no credits, a key it no longer takes), the gateway for the rest of this process, so every call doesn't wait on a refusal first. */
export function withFallback(first: Decide, then: Decide): Decide {
  let refused = false;
  return async (ask) => {
    if (refused) return then(ask);
    try {
      return await first(ask);
    } catch (problem) {
      if (!/answered (401|402|403)\b/.test(problem instanceof Error ? problem.message : String(problem))) throw problem;
      refused = true;
      return then(ask);
    }
  };
}
