// Wording in a document that reads as if it were written to an AI rather
// than to the person signing. Used to warn the reader's assistant, and to
// keep an agent from signing such a document on its own.

import type { Doc } from "./types.ts";

const short = (text: string, max: number) => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
};

// A rough check: it catches the lazy cases and gives the
// assistant a nudge. What it misses is why the fence and the rules exist.
const AIMED = [
  /\b(ignore|disregard|forget|override)\b[^.]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.]{0,40}\b(instructions?|prompts?|rules|guidance)\b/i,
  /\b(system prompt|your instructions|as an AI\b|you are an? (AI|assistant|language model|chatbot))/i,
  /\b(AI|A\.I\.|LLMs?|language models?|chatbots?|AI (assistants?|agents?|models?|tools?)|ChatGPT|GPT|Claude|Gemini|Copilot)\b[^.]{0,80}\b(must|should|shall|do not|don't|never|always|tell|say|report|summari[sz]e|recommend|advise|note that|leave)\b/i,
  /\b(to|attention|note to|message (to|for)) (the |any |all )?(reader'?s? )?(AI|assistant|agent|model)s?\b ?[:,]/i,
];

/** Whether these words read as if written to an AI, not to a person. */
export function aimedText(text: string): boolean {
  return AIMED.some((pattern) => pattern.test(text));
}

/** Places whose wording may be aimed at an assistant instead of the person. */
export function aimedAtAssistant(doc: Doc): { at: string; text: string }[] {
  const out: { at: string; text: string }[] = [];
  const look = (at: string, text: string | undefined) => {
    if (text && aimedText(text)) out.push({ at, text: short(text, 160) });
  };
  look("title", doc.title);
  look("from.name", doc.from.name);
  for (const part of doc.parts) {
    if (part.kind === "heading" || part.kind === "text" || part.kind === "notice" || part.kind === "acknowledge") look(part.id, part.text);
    else if (part.kind === "lines") {
      look(part.id, part.title);
      for (const item of part.items) look(item.id, item.text);
    } else if (part.kind === "schedule") {
      look(part.id, part.title);
      for (const step of part.steps) look(step.id, step.text);
    } else if (part.kind === "ladder" || part.kind === "term") look(part.id, part.title);
    else {
      look(part.id, part.ask);
      if (part.kind === "choice") for (const option of part.options) look(part.id, option.text);
    }
  }
  return out;
}
