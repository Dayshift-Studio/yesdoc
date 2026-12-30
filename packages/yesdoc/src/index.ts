// yesdoc: write an agreement as data, check it, and send it as one link the
// reader answers and signs. The checker is the same one the server runs, so a
// document that passes here is accepted there. No dependencies: it runs in
// Node, a browser, a worker or an agent's sandbox (anywhere with fetch).

import { check, type Doc } from "../../schema/src/index.ts";

export * from "../../schema/src/index.ts";

/** The schema's permanent address. */
export const SCHEMA_URL = "https://yesdoc.dev/schema/v1.json";
/** The hosted install. Pass `base` to use another one. */
export const DEFAULT_BASE = "https://yesdoc.dev";

/** One thing to fix, and where it is. */
export interface Problem {
  at: string;
  problem: string;
}

/** A document as you send it: the server sets `id`, and `yesdoc` defaults to 1. */
export type Draft = Omit<Doc, "id" | "yesdoc"> & { id?: string; yesdoc?: 1 };

export type SendResult =
  /** Sent. To the sender's own address this happens at once. */
  | { status: "sent"; page: string; data: string; statusUrl?: string; sentTo?: string; mailed?: boolean; say?: string }
  /** Waiting for the sender to confirm from their inbox before the signer hears anything. */
  | { status: "awaiting_sender"; confirmSentTo: string; statusUrl: string; expiresAt: string }
  /** Nothing was sent: fix these and send again. */
  | { status: "problems"; problems: Problem[] }
  /** Nothing was sent, for another reason (too many sends this hour, the install takes none). */
  | { status: "refused"; httpStatus: number; error: string };

export type SendStatus =
  | { status: "sent"; page: string; data: string; mailed?: boolean | null }
  | { status: "awaiting_sender"; confirmSentTo: string; expiresAt: string }
  | { status: "gone"; error: string };

export interface ClientOptions {
  /** The install, such as https://yesdoc.dev (the default). */
  base?: string;
  /** Another fetch, for tests or a proxy. */
  fetch?: typeof fetch;
  /** Deadline for one HTTP request, including reading the body. Defaults to 30 seconds. */
  timeoutMs?: number;
}

/** Checks a draft the way the server will, with a placeholder id. An empty list means it can be sent. */
export function checkDraft(draft: unknown): Problem[] {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return [{ at: "(document)", problem: "A document is one JSON object." }];
  return check({ yesdoc: 1, id: "draft", ...(draft as object) }).filter((p) => p.at !== "id");
}

/** A link that opens the draft on the install's try page, where a person adds their email and gets it to sign. For chats that can only write text. */
export function tryLink(draft: unknown, base: string = DEFAULT_BASE): string {
  const document = draft && typeof draft === "object" && !Array.isArray(draft) ? { yesdoc: 1, ...draft } : draft;
  return `${trim(base)}/try?d=${encodeURIComponent(JSON.stringify(document))}`;
}

/** A client for one install. */
export function createClient(options: ClientOptions = {}) {
  const base = trim(options.base ?? DEFAULT_BASE);
  const go = options.fetch ?? globalThis.fetch;
  if (!go) throw new Error("No fetch here. Pass one as options.fetch.");
  const timeout = options.timeoutMs ?? 30_000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2_147_483_647)
    throw new RangeError("timeoutMs must be a positive whole number up to 2147483647.");

  async function getJson(url: string): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
    const res = await go(url, { signal: AbortSignal.timeout(timeout), headers: { accept: "application/json" } });
    return { httpStatus: res.status, body: await bodyOf(res) };
  }

  return {
    base,

    /**
     * Sends a draft with no account. To the sender's own address it goes out
     * at once; to anyone else, the sender first confirms from their inbox.
     * Checks the draft first and sends nothing when it has problems.
     */
    async send(draft: Draft): Promise<SendResult> {
      const problems = checkDraft(draft);
      if (problems.length) return { status: "problems", problems };
      const payload = JSON.stringify({ document: { ...draft, yesdoc: draft.yesdoc ?? 1 } });
      let res: Response;
      let body: Record<string, unknown>;
      try {
        res = await go(`${base}/api/send`, {
          method: "POST",
          signal: AbortSignal.timeout(timeout),
          headers: { "content-type": "application/json", accept: "application/json" },
          body: payload,
        });
        body = await bodyOf(res);
      } catch (error) {
        // A timeout can happen after the agreement has been created.
        throw new Error(uncertainSend, { cause: error });
      }
      if (res.status === 400 && Array.isArray(body.problems) && body.problems.length &&
          body.problems.every(p => typeof p?.at === "string" && typeof p.problem === "string"))
        return { status: "problems", problems: body.problems as Problem[] };
      if ((res.status === 201 && sent(body) && body.mailed !== null &&
           (body.statusUrl === undefined || nonempty(body.statusUrl)) &&
           (body.sentTo === undefined || nonempty(body.sentTo)) &&
           (body.say === undefined || typeof body.say === "string")) ||
          (res.status === 202 && waiting(body) && nonempty(body.statusUrl)))
        return body as unknown as SendResult;
      if (res.ok || res.status >= 500) throw new Error(uncertainSend);
      return { status: "refused", httpStatus: res.status, error: String(body.error ?? `The install answered ${res.status}.`) };
    },

    /** Where a send stands, from the `statusUrl` that `send` gave back. */
    async status(statusUrl: string): Promise<SendStatus> {
      const { httpStatus, body } = await getJson(statusUrl);
      if (!(httpStatus === 200 && (sent(body) || waiting(body))) && !(httpStatus === 404 && body.status === "gone" && nonempty(body.error))) {
        throw new Error(String(body.error ?? `Could not read this send's status (HTTP ${httpStatus}).`));
      }
      return body as unknown as SendStatus;
    },

    /** A sent document as data: its parts, status, history and what changed. Takes the page link or the document id. */
    async read(linkOrId: string): Promise<Record<string, unknown>> {
      // A copied invitation may include a signer hint or a signing anchor.
      // Neither belongs in the data path or in a subsequent request.
      const address = linkOrId.trim().split(/[?#]/, 1)[0]!.replace(/\/+$/, "").replace(/\/doc\.json$/, "");
      if (!address) throw new Error("Give an agreement link or document id.");
      const page = address.startsWith("/d/") ? base + address : address.includes("/") ? address : `${base}/d/${address}`;
      const { httpStatus, body } = await getJson(`${page}/doc.json`);
      if (httpStatus !== 200 || body.error !== undefined) throw new Error(String(body.error ?? `No document there (${httpStatus}).`));
      return body;
    },

    /** The example agreements to start from. */
    async examples(): Promise<{ slug: string; title: string; about: string; document: string }[]> {
      const { body, httpStatus } = await getJson(`${base}/examples.json`);
      if (httpStatus !== 200 || !Array.isArray(body.examples) ||
          !body.examples.every(e => nonempty(e?.slug) && nonempty(e.title) && typeof e.about === "string" && nonempty(e.document)))
        throw new Error(String(body.error ?? `Could not read examples (HTTP ${httpStatus}).`));
      return body.examples as { slug: string; title: string; about: string; document: string }[];
    },

    /** One example agreement, ready to change and send. */
    async example(slug: string): Promise<Draft> {
      const { httpStatus, body } = await getJson(`${base}/examples/${encodeURIComponent(slug)}.json`);
      if (httpStatus === 404) throw new Error(`There is no example called "${slug}".`);
      if (httpStatus !== 200 || checkDraft(body).length)
        throw new Error(String(body.error ?? `Could not read the example (HTTP ${httpStatus}).`));
      return body as unknown as Draft;
    },

    tryLink: (draft: unknown) => tryLink(draft, base),
  };
}

export type Client = ReturnType<typeof createClient>;

function trim(base: string) {
  return base.replace(/\/+$/, "");
}

const uncertainSend = "Could not confirm the send. Check your agreements and inbox before trying again.";
const nonempty = (value: unknown) => typeof value === "string" && value.trim().length > 0;
const sent = (body: Record<string, unknown>) => body.status === "sent" && nonempty(body.page) &&
  nonempty(body.data) && (body.mailed == null || typeof body.mailed === "boolean");
const waiting = (body: Record<string, unknown>) => body.status === "awaiting_sender" &&
  nonempty(body.confirmSentTo) && nonempty(body.expiresAt);

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {
    // An intermediary can return HTML, even with a success status.
  }
  if (res.ok) throw new Error(`The install returned an invalid JSON response (HTTP ${res.status}).`);
  return { error: `The install answered ${res.status}.` };
}
