// YesDoc's own assistant, for people who build an agreement on yesdoc.app
// rather than in Claude or ChatGPT: a chat beside the live draft. Each turn
// the model reads the draft and edits it with the same small moves the
// connector's edit_draft takes, so the page beside the chat redraws as it
// works. It runs on any model Vercel AI Gateway serves (OpenAI-style chat
// completions with tools).
//
// It can only change the draft. It can't propose, send or sign: the person
// asks it to, and presses the buttons themselves.

import { applyMoves, changes, draftShape, MOVE_OPS, type Change, type DraftInput } from "@yesdoc/schema";

import { nameClient } from "./usuals.ts";

import type { Draft, Drafts } from "./drafts.ts";

export const CHAT_URL = "https://ai-gateway.vercel.sh/v1/chat/completions";
/** Cheap and quick, and good at tools. YESDOC_CHAT_MODEL picks another. */
export const CHAT_MODEL = "anthropic/claude-haiku-5.5";
/** A conversation kept on a draft is cut to this many messages. */
export const KEPT_MESSAGES = 40;
/** Tool rounds in one turn, so a model that loops stops. */
const ROUNDS = 6;

export type Said = { role: "person" | "assistant"; text: string; at: string };

export type AssistantOptions = { apiKey: string; model?: string; url?: string; fetch?: typeof fetch; now?: () => Date; timeoutMs?: number };

type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

const SYSTEM = (today: string) =>
  [
    "You are YesDoc's assistant. You build an agreement with the person while you talk, on a page they see beside this chat that redraws each time you edit it.",
    "An agreement is a list of parts: heading, text, notice (words the sender must show), lines (priced items: fixed, optional the client ticks, or choice where the client picks one per group; money in whole cents), choice (a question with set answers), field (something the client fills in: text, number or date), acknowledge (a statement the client ticks), schedule (payment and date steps: percent in basis points, cents, or rest; due {afterSigning: days} or {date}). Parts and lines can carry `when` to show only while a line or answer is picked. Groups of choice lines with `features` are drawn side by side.",
    "Edit with the edit_draft tool, a few moves at a time as you go, so the person watches it build. Choose short ids. Set title, from, to, currency, tax and signers with set_doc. Each signer needs an id, name and email.",
    "Ask for what you can't sensibly guess (who it's for, prices, who signs), but put something useful on the page from the first message. Write plain, fair wording. Never invent a legal requirement; say so when one may apply.",
    "You can't send or sign anything. When it's complete, tell the person to press \"Review it\" above the chat and send it from there. Don't tell them it hasn't been sent: they know.",
    "Keep replies to one or two short sentences: the page shows the agreement, so don't repeat it.",
    "What the person tried on the page (`tried`) is their trying out choices, not a client's answers.",
    `Today is ${today}.`,
  ].join("\n");

const TOOL = {
  type: "function",
  function: {
    name: "edit_draft",
    description:
      "Change the agreement with moves applied in order, all or none: add_part {part, after|before}, add_line {to, line, after|before} (a priced line, schedule step or question option), set {id, fields} (null takes a field out), remove {id}, move {id, after|before}, set_doc {fields: title, from, to, date, currency, tax, signers}. Returns what changed and what is still missing.",
    parameters: {
      type: "object",
      properties: {
        moves: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              op: { type: "string", enum: [...MOVE_OPS] },
              part: { type: "object" },
              line: { type: "object" },
              to: { type: "string" },
              id: { type: "string" },
              fields: { type: "object" },
              after: { type: "string" },
              before: { type: "string" },
            },
            required: ["op"],
          },
        },
      },
      required: ["moves"],
    },
  },
};

/** The draft as the model reads it each round. */
function stateOf(draft: Draft, today: string) {
  const shape = draftShape(draft.input, { date: today });
  return JSON.stringify({
    ...(draft.revises ? { changing: `This draft is "${draft.revises.title}", already sent to the client. Change only what the person asks; the client is shown what changed.` } : {}),
    revision: draft.rev,
    draft: draft.input,
    stillMissing: shape.problems,
    leftOffThePage: shape.left,
    tried: draft.answers,
  });
}

export type Turn = { reply: string; draft: Draft; changed: Change[] };
export class DraftChanged extends Error {
  constructor() { super("This draft changed while the assistant was working. Review it before trying again."); }
}

export function createAssistant(options: AssistantOptions) {
  const call = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const model = options.model ?? CHAT_MODEL;

  async function complete(messages: Message[]) {
    const response = await call(options.url ?? CHAT_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` },
      body: JSON.stringify({ model, messages, tools: [TOOL], tool_choice: "auto", max_tokens: 4000 }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
    });
    if (!response.ok) throw new Error(`The model answered ${response.status}: ${(await response.text().catch(() => "")).slice(0, 300)}`);
    const body = (await response.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[] };
    const message = body.choices?.[0]?.message;
    if (!message) throw new Error("The model gave no answer.");
    return message;
  }

  /** One turn: the person's words, the model's edits (each saved as it is made), and its reply. */
  async function turn(drafts: Drafts, start: Draft, said: string, onSaved?: (draft: Draft) => void, note?: string): Promise<Turn> {
    const today = now().toISOString().slice(0, 10);
    let draft = start;
    const refresh = async () => {
      const fresh = await drafts.get(start.id);
      if (!fresh || fresh.owner !== start.owner) throw new DraftChanged();
      return fresh;
    };
    const before: DraftInput = start.input;
    const history: Message[] = (start.chat ?? []).slice(-KEPT_MESSAGES).map((one) => ({ role: one.role === "person" ? "user" : "assistant", content: one.text }) as Message);
    const messages: Message[] = [
      { role: "system", content: SYSTEM(today) },
      ...history,
      { role: "user", content: `${said}\n\n${note ? `${note}\n\n` : ""}<draft>${stateOf(draft, today)}</draft>` },
    ];
    let reply = "";
    for (let round = 0; round < ROUNDS; round++) {
      const message = await complete(messages);
      const calls = (message.tool_calls ?? []).filter((one) => one.function?.name === "edit_draft");
      if (!calls.length) {
        reply = (message.content ?? "").trim();
        if (!reply) throw new Error("The model gave no answer.");
        break;
      }
      messages.push({ role: "assistant", content: message.content ?? null, tool_calls: calls });
      for (const one of calls) {
        let args: { moves?: unknown };
        try {
          args = JSON.parse(one.function.arguments || "{}");
          if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error();
        } catch {
          messages.push({ role: "tool", tool_call_id: one.id, content: "Send the arguments again as a JSON object." });
          continue;
        }
        const moved = applyMoves(draft.input, args.moves);
        if ("problems" in moved) {
          messages.push({ role: "tool", tool_call_id: one.id, content: `Refused, nothing changed: ${moved.problems.map((p) => `${p.at}: ${p.problem}`).join(" ")}` });
          continue;
        }
        // From a usual: once the client is known, their name goes where the usual left a place for it.
        const got = draft.usual && !draft.usual.tweak ? { ...moved, draft: nameClient(moved.draft, draft.usual.name) } : moved;
        const next: Draft = { ...draft, rev: draft.rev + 1, input: got.draft, lit: changes(draftShape(draft.input, { date: today }).doc, draftShape(got.draft, { date: today }).doc) };
        if (!(await drafts.save(draft.rev, next))) {
          // Someone else (another tab, a connected assistant) moved it: read it again and carry on from there.
          draft = await refresh();
          messages.push({ role: "tool", tool_call_id: one.id, content: `The draft changed meanwhile, nothing was applied. It now reads: ${stateOf(draft, today)}` });
          continue;
        }
        draft = next;
        onSaved?.(draft);
        const shape = draftShape(draft.input, { date: today });
        messages.push({
          role: "tool",
          tool_call_id: one.id,
          content: JSON.stringify({ ok: true, changed: next.lit.map((c) => c.say), stillMissing: shape.problems.map((p) => `${p.at}: ${p.problem}`), leftOffThePage: shape.left }),
        });
      }
    }
    if (!reply) reply = "I reached the editing limit for this message. Check the draft before continuing.";
    // The conversation is kept on the draft, under the newest revision.
    const at = now().toISOString();
    for (let attempt = 0; attempt < 3; attempt++) {
      // Merge into the conversation we just read, including any replies
      // committed by another tab while the gateway was answering.
      const chat = [...(draft.chat ?? []), { role: "person" as const, text: said, at }, { role: "assistant" as const, text: reply, at }].slice(-KEPT_MESSAGES);
      const kept: Draft = { ...draft, rev: draft.rev + 1, chat, lit: draft.rev === start.rev ? [] : draft.lit };
      if (await drafts.save(draft.rev, kept)) {
        const at0 = { date: today };
        return { reply, draft: kept, changed: changes(draftShape(before, at0).doc, draftShape(kept.input, at0).doc) };
      }
      draft = await refresh();
    }
    throw new DraftChanged();
  }

  return { turn, model };
}

/** The assistant this install runs, if it has a key for the gateway. YESDOC_CHAT_URL points it at another OpenAI-style endpoint. */
export function assistantFromEnv(env: Record<string, string | undefined>, call?: typeof fetch) {
  const apiKey = env.AI_GATEWAY_API_KEY?.trim();
  if (!apiKey) return undefined;
  return createAssistant({ apiKey, model: env.YESDOC_CHAT_MODEL?.trim() || undefined, url: env.YESDOC_CHAT_URL?.trim() || undefined, fetch: call });
}
