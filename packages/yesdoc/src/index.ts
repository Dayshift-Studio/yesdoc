// yesdoc: write an agreement as data, check it, and send it as one link the
// reader answers and signs. The CLI checks the schema and direct send rules
// before contacting the server. No dependencies: it runs in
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
}

/** Check a direct email draft locally. The server also checks totals, expiry at send time and limits. */
export function checkDraft(draft: unknown): Problem[] {
  if (!draft || typeof draft !== "object" || Array.isArray(draft)) return [{ at: "(document)", problem: "A document is one JSON object." }];
  const doc = { yesdoc: 1, ...draft, id: "draft" } as Doc;
  const problems = check(doc);
  if (problems.length) return problems;

  if (doc.form) problems.push({ at: "form", problem: "Upload the PDF in YesDoc or use upload_form with a connected account to review the pages before sending." });
  if (doc.expiresAt && Date.parse(doc.expiresAt) < Date.now()) problems.push({ at: "expiresAt", problem: "This agreement has expired. Check the deadline before sending." });
  const sender = doc.from.email?.trim().toLowerCase();
  if (!sender) problems.push({ at: "from.email", problem: "Add the sender’s email address to confirm delivery." });
  const emails = doc.signers.map(s => s.email.trim().toLowerCase());
  const twice = emails.findIndex((email, i) => emails.indexOf(email) !== i);
  if (twice >= 0) problems.push({ at: `signers[${twice}].email`, problem: "Each signer needs a different email address. Use one signer for a self-test." });
  if (doc.cc?.length && emails.every(email => email === sender))
    problems.push({ at: "cc", problem: "Remove CC recipients before sending a test to yourself." });
  return problems;
}

/**
 * Point every address at the same person and drop all copies and signer phones. Direct self-tests
 * require one signer. Never silently delete roles from a multi-signer draft.
 */
export function toSelf<T extends object>(draft: T, email: string): Omit<T, "cc"> {
  const d = draft as Record<string, unknown>;
  const from = d.from && typeof d.from === "object" ? (d.from as Record<string, unknown>) : {};
  const toName = (d.to as { name?: unknown } | undefined)?.name;
  const signers = Array.isArray(d.signers) && d.signers.length ? (d.signers as Record<string, unknown>[]) : [{ id: "s1", name: typeof toName === "string" ? toName : "You" }];
  const { cc: _copies, ...trial } = d;
  return { ...trial, from: { ...from, email }, signers: signers.map(({ phone: _phone, ...one }) => ({ ...one, email })) } as T;
}

/** Prefill the trial with fictional data only. URLs can appear in browser history and logs. */
export function tryLink(draft: unknown, base: string = DEFAULT_BASE, options?: { fictional: true }): string {
  if (options?.fictional !== true) throw new Error("A prefilled URL includes all draft data. Pass { fictional: true } only for fictional examples.");
  const document = draft && typeof draft === "object" && !Array.isArray(draft) ? { yesdoc: 1, ...draft } : draft;
  return `${trim(base)}/try?d=${encodeURIComponent(JSON.stringify(document))}`;
}

/** Only the document path and an optional revision belong in a public read.
 * In particular, don't put answers, signer hints or private notes in the request. */
function dataLink(base: string, linkOrId: string): string {
  const link = linkOrId.trim();
  if (/^[A-Za-z0-9_-]+$/.test(link)) return `${base}/d/${link}/doc.json`;
  const invalid = new Error("Give a YesDoc agreement link or document id.");
  if (!/^(?:https?:\/\/|\/?d\/)/i.test(link)) throw invalid;
  let url: URL;
  try { url = new URL(link, `${base}/`); } catch { throw invalid; }
  if (url.username || url.password || !/\/d\/[A-Za-z0-9_-]+(?:\/doc\.json)?\/*$/.test(url.pathname)) throw invalid;
  url.pathname = url.pathname.replace(/(?:\/doc\.json)?\/*$/, "/doc.json");
  const since = url.searchParams.get("since");
  url.search = since && /^\d+$/.test(since) && Number.isSafeInteger(Number(since)) ? `?since=${since}` : "";
  url.hash = "";
  return url.href;
}

function sent(body: Record<string, unknown>) {
  return body.status === "sent" && typeof body.page === "string" && !!body.page &&
    typeof body.data === "string" && (body.mailed == null || typeof body.mailed === "boolean");
}

function pending(body: Record<string, unknown>) {
  return body.status === "awaiting_sender" && typeof body.confirmSentTo === "string" && !!body.confirmSentTo &&
    typeof body.expiresAt === "string" && !!body.expiresAt;
}

/** A client for one install. */
export function createClient(options: ClientOptions = {}) {
  const base = trim(options.base ?? DEFAULT_BASE);
  const go = options.fetch ?? globalThis.fetch;
  if (!go) throw new Error("No fetch here. Pass one as options.fetch.");

  async function getJson(url: string): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
    const res = await go(url, { headers: { accept: "application/json" } });
    return { httpStatus: res.status, body: await bodyOf(res) };
  }

  return {
    base,

    /**
     * Uses the direct send API without prior signup. To the sender's own address it goes out
     * at once; to anyone else, the sender first confirms from their inbox.
     * Checks the draft first and sends nothing when it has problems.
     */
    async send(draft: Draft): Promise<SendResult> {
      const problems = checkDraft(draft);
      if (problems.length) return { status: "problems", problems };
      // A lost reply can follow a successful delivery. Don't present it as a
      // refusal, invent a receipt, or retry on the person's behalf.
      const unconfirmed = new Error("Delivery is unconfirmed. Check YesDoc and the sender’s inbox before trying again.");
      const payload = JSON.stringify({ document: { ...draft, yesdoc: draft.yesdoc ?? 1 } });
      let res: Response, body: Record<string, unknown>;
      try {
        res = await go(`${base}/api/send`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: payload,
        });
        body = await bodyOf(res);
      } catch { throw unconfirmed; }
      if (res.status === 400 && Array.isArray(body.problems)) return { status: "problems", problems: body.problems as Problem[] };
      if ((res.status === 201 && sent(body)) ||
          (res.status === 202 && pending(body) && typeof body.statusUrl === "string" && body.statusUrl))
        return body as unknown as SendResult;
      if (res.status >= 400 && res.status < 500)
        return { status: "refused", httpStatus: res.status, error: String(body.error ?? `The install answered ${res.status}.`) };
      throw unconfirmed;
    },

    /** Where a send stands, from the `statusUrl` that `send` gave back. */
    async status(statusUrl: string): Promise<SendStatus> {
      const { httpStatus, body } = await getJson(statusUrl);
      if (!(httpStatus === 200 && (sent(body) || pending(body))) && !(httpStatus === 404 && body.status === "gone" && typeof body.error === "string")) {
        throw new Error(String(body.error ?? `Could not read this send's status (HTTP ${httpStatus}).`));
      }
      return body as unknown as SendStatus;
    },

    /** A sent document as data: its parts, status, history and what changed. Takes the page link or the document id. */
    async read(linkOrId: string): Promise<Record<string, unknown>> {
      const { httpStatus, body } = await getJson(dataLink(base, linkOrId));
      if (httpStatus !== 200 || "error" in body || !Object.keys(body).length) throw new Error(String(body.error ?? `No document there (${httpStatus}).`));
      return body;
    },

    /** The example agreements to start from. */
    async examples(): Promise<{ slug: string; title: string; about: string; document: string }[]> {
      const { httpStatus, body } = await getJson(`${base}/examples.json`);
      if (httpStatus !== 200 || !Array.isArray(body.examples) ||
          !body.examples.every(item => item && ["slug", "title", "about", "document"].every(key => typeof item[key] === "string")))
        throw new Error("Could not load the list of examples.");
      return body.examples;
    },

    /** One example agreement, ready to change and send. */
    async example(slug: string): Promise<Draft> {
      const { httpStatus, body } = await getJson(`${base}/examples/${encodeURIComponent(slug)}.json`);
      if (httpStatus === 404) throw new Error(`There is no example called "${slug}".`);
      if (httpStatus !== 200 || check({ yesdoc: 1, ...body, id: "example" }).length)
        throw new Error("Could not load a valid example agreement.");
      return body as unknown as Draft;
    },

    tryLink: (draft: unknown, options?: { fictional: true }) => tryLink(draft, base, options),
  };
}

export type Client = ReturnType<typeof createClient>;

function trim(base: string) {
  return base.replace(/\/+$/, "");
}

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { error: "Expected a JSON object from YesDoc." };
  } catch {
    return { error: `YesDoc did not return JSON (HTTP ${res.status}).` };
  }
}
