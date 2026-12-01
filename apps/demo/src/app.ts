// The demo host: a small web app on top of the signing service, in plain
// HTML. It is also where "who may call which step" is decided, which the
// service leaves to its host:
//
//   The business (signed in with the business key)
//     create, revise, list documents, read a document's log, email the link
//   Anyone holding a document's link (/d/<id>, 128 random bits)
//     read the draft in force, preview picks, freeze, ask for a code, sign,
//     and download the version PDFs and the sealed PDF
//   Anyone
//     the check page, which answers only "version N, sealed at time T"
//
// Signing needs more than the link: the code goes to the address the
// business set. The link holder can make the host send codes there, so
// freezes and codes are capped per document per hour.

import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";

import {
  consent,
  LogConflict,
  YesdocError,
  money,
  type Draft,
  type Frozen,
  type LogLine,
  type Mailer,
  type Picks,
  type SigningService,
  type Store,
} from "@yesdoc/core";

import type { DocIndex } from "./docs.ts";
import { fieldsOf, FormError, MAX_ROWS, readDraft, rowCount, sampleFields, type Fields } from "./draft-form.ts";
import { page, type PageOptions } from "./html.ts";
import * as views from "./views.ts";

export type AppOptions = {
  service: SigningService;
  store: Store;
  docs: DocIndex;
  /** What the business types to sign in. */
  businessKey: string;
  /** Where this install is reached, e.g. https://sign.example.com. Links in emails start with it. */
  publicUrl: string;
  /** Demo mode is on in the service: every page carries the banner. */
  demo: boolean;
  /** How pages name this install, as on the signature page. */
  sealedBy?: string;
  /** Emails the signer their link. Without it the business shares the link itself. */
  links?: { mailer: Mailer; from: string };
  /** The app sits behind one reverse proxy, so the client address is in X-Forwarded-For. */
  trustProxy?: boolean;
  now?: () => Date;
  log?: (message: string) => void;
};

const HOUR = 60 * 60 * 1000;
/** How often a link holder may freeze a version or ask for a code, per document. */
export const FREEZES_PER_HOUR = 20;
export const CODES_PER_HOUR = 10;
const SIGN_IN_TRIES_PER_MINUTE = 10;
const BODY_LIMIT = 600_000;
const COOKIE = "yesdoc_business";
const DOC_ID = "[A-Za-z0-9_-]{22}";

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'self'",
  "X-Content-Type-Options": "nosniff",
  // A document's address is its key, so it must never travel in a Referer.
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const STATIC: Record<string, string> = {
  "style.css": "text/css; charset=utf-8",
  "live.js": "text/javascript; charset=utf-8",
  "sign.js": "text/javascript; charset=utf-8",
  "check.js": "text/javascript; charset=utf-8",
};

/** @yesdoc/verify as the browser loads it: the same source, with the types
 * taken off and the imports pointed at the .js names. No build step. */
async function verifyModules(): Promise<Map<string, string>> {
  const dir = new URL("./", import.meta.resolve("@yesdoc/verify"));
  const out = new Map<string, string>();
  for (const name of ["index", "cms", "der"]) {
    const source = await readFile(new URL(`${name}.ts`, dir), "utf8");
    out.set(`${name}.js`, stripTypeScriptTypes(source).replace(/(from\s+"\.\/[\w-]+)\.ts"/g, '$1.js"'));
  }
  return out;
}

export function createApp(options: AppOptions) {
  const { service, store, docs } = options;
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((message: string) => console.error(message));
  const publicUrl = options.publicUrl.replace(/\/+$/, "");
  const secure = publicUrl.startsWith("https://");
  const sealedBy = options.sealedBy ?? "this yesdoc install";
  const session = createHmac("sha256", options.businessKey).update("yesdoc-business-session").digest("hex");
  const verify = verifyModules();
  const failedSignIns: number[] = [];
  /** Demo codes waiting to be shown once the page reloads. Demo mode only. */
  const demoCodes = new Map<string, { code: string; until: number }>();

  const same = (a: string, b: string) => {
    const x = createHmac("sha256", "compare").update(a).digest();
    const y = createHmac("sha256", "compare").update(b).digest();
    return timingSafeEqual(x, y);
  };

  type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; signedIn: boolean };

  function send(ctx: Ctx, status: number, type: string, body: string | Uint8Array, extra: Record<string, string> = {}) {
    ctx.res.writeHead(status, { ...HEADERS, "Content-Type": type, ...extra });
    ctx.res.end(ctx.req.method === "HEAD" ? undefined : body);
  }

  function show(ctx: Ctx, status: number, options_: Omit<PageOptions, "demo" | "signedIn">) {
    send(ctx, status, "text/html; charset=utf-8", page({ ...options_, demo: options.demo, signedIn: ctx.signedIn }));
  }

  function redirect(ctx: Ctx, to: string, extra: Record<string, string> = {}) {
    ctx.res.writeHead(303, { ...HEADERS, Location: to, ...extra });
    ctx.res.end();
  }

  function pdf(ctx: Ctx, bytes: Uint8Array, name: string) {
    const file = `${name.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "document"}.pdf`;
    send(ctx, 200, "application/pdf", bytes, {
      // A browser's PDF viewer needs room the page policy doesn't give it.
      "Content-Security-Policy": "frame-ancestors 'self'",
      "Content-Disposition": `${ctx.url.searchParams.has("download") ? "attachment" : "inline"}; filename="${file}"`,
    });
  }

  async function form(ctx: Ctx): Promise<URLSearchParams> {
    const type = String(ctx.req.headers["content-type"] ?? "");
    if (!type.startsWith("application/x-www-form-urlencoded")) throw new HttpError(415, "Send this as a form.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of ctx.req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > BODY_LIMIT) throw new HttpError(413, "That is too much to send at once.");
      chunks.push(chunk);
    }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  }

  function clientOf(req: IncomingMessage) {
    const forwarded = options.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim() : undefined;
    return { ip: forwarded || req.socket.remoteAddress || undefined, userAgent: req.headers["user-agent"] };
  }

  const today = () => now().toISOString().slice(0, 10);
  const linkOf = (docId: string) => `${publicUrl}/d/${docId}`;

  async function frozenOf(docId: string, n: number): Promise<Frozen> {
    const stored = await store.getVersion(docId, n);
    if (!stored) throw new YesdocError("not_found", `No version ${n} of this document`);
    return JSON.parse(stored.bytes) as Frozen;
  }

  /** How many lines of a kind the log gained in the last hour. */
  const recent = (lines: LogLine[], kind: string) => {
    const since = now().getTime() - HOUR;
    return lines.filter((line) => line.kind === kind && Date.parse(line.at) > since).length;
  };

  async function limit(docId: string, kind: "frozen" | "code.sent", most: number) {
    const { lines } = await service.audit(docId);
    if (recent(lines, kind) >= most)
      throw new YesdocError("slow_down", "That was asked too many times in the last hour. Wait a while, then try again.");
  }

  /** The picks a submitted live page asks for. Only what the draft offers is read. */
  function picksFrom(draft: Draft, q: URLSearchParams): Picks {
    if (q.get("picked") !== "1") return {};
    const picks: Required<Picks> = { on: {}, choice: {}, qty: {} };
    for (const item of draft.items) {
      const kind = item.kind ?? "fixed";
      if (kind === "optional") picks.on[item.id] = q.get(`on.${item.id}`) === "1";
      if (kind === "choice" && item.group) {
        const picked = q.get(`choice.${item.group}`);
        if (picked !== null) picks.choice[item.group] = picked;
      }
      if (item.qtyRange) {
        const qty = q.get(`qty.${item.id}`);
        if (qty !== null && qty.trim() !== "") picks.qty[item.id] = Number(qty);
      }
    }
    return picks;
  }

  /** The picks that gave a frozen version, so "change your choices" starts from them. */
  function picksOf(draft: Draft, frozen: Frozen): Picks {
    const kept = new Map(frozen.lines.map((line) => [line.id, line]));
    const picks: Required<Picks> = { on: {}, choice: {}, qty: {} };
    for (const item of draft.items) {
      const line = kept.get(item.id);
      if (item.kind === "optional") picks.on[item.id] = Boolean(line);
      if (item.kind === "choice" && item.group && line) picks.choice[item.group] = item.id;
      if (item.qtyRange && line) picks.qty[item.id] = line.qty;
    }
    return picks;
  }

  async function mailLink(draft: Draft, docId: string, revisedNote?: string): Promise<boolean> {
    if (!options.links) return false;
    const signer = draft.signers[0]!;
    const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
    const title = oneLine(draft.title);
    const from = oneLine(draft.from.name);
    try {
      await options.links.mailer.send({
        from: options.links.from,
        to: signer.email,
        subject: revisedNote ? `${from} revised ${title}` : `${from} sent you ${title}`,
        text: [
          `Hello ${oneLine(signer.name)},`,
          "",
          revisedNote ? `${from} revised "${title}": ${oneLine(revisedNote)}` : `${from} sent you "${title}" to read and sign.`,
          "",
          "Open it here:",
          linkOf(docId),
          "",
          "You can make the choices it offers and see the total change. When you sign, a one-time code is sent to this address.",
          "",
          "Anyone with this link can read the document, so pass it only to people who should see it.",
        ].join("\n"),
      });
      return true;
    } catch (error) {
      log(`The link for ${docId} could not be emailed: ${(error as Error)?.message ?? error}`);
      return false;
    }
  }

  // The signer's side.

  async function live(ctx: Ctx, docId: string, said: { error?: string; info?: string; picks?: Picks } = {}, status = 200) {
    const { draft, state } = await service.draft(docId);
    const q = ctx.url.searchParams;
    if (state.status === "signed" && state.signed) {
      const frozen = await frozenOf(docId, state.signed.n);
      return show(ctx, 200, { title: draft.title, side: "signer", body: views.signedPage({ frozen, state, justSigned: q.has("signed") }) });
    }
    const asked = said.picks ?? (q.get("picked") === "1" ? picksFrom(draft, q) : undefined);
    if (state.status === "frozen" && !asked && !q.has("edit") && !said.error) return redirect(ctx, `/d/${docId}/sign`);
    let picks = asked ?? (state.status === "frozen" && state.version ? picksOf(draft, await frozenOf(docId, state.version.n)) : {});
    let error = said.error;
    let shown;
    try {
      shown = await service.preview(docId, picks);
    } catch (problem) {
      if (!(problem instanceof YesdocError) || problem.code !== "bad_pick") throw problem;
      error ??= `${problem.message}. The choices below are back to how they started.`;
      picks = {};
      shown = await service.preview(docId, picks);
    }
    show(ctx, status, {
      title: draft.title,
      side: "signer",
      scripts: ["/static/live.js"],
      body: views.livePage({ draft, state, shown, error, info: said.info }),
    });
  }

  async function signStep(
    ctx: Ctx,
    docId: string,
    said: { error?: string; info?: string; challengeId?: string; typedName?: string; mark?: string } = {},
    status = 200,
  ) {
    const state = await service.state(docId);
    if (state.status !== "frozen" || !state.version) return redirect(ctx, `/d/${docId}`);
    const frozen = await frozenOf(docId, state.version.n);
    const challengeId = said.challengeId ?? ctx.url.searchParams.get("c") ?? undefined;
    const demo = challengeId ? demoCodes.get(challengeId) : undefined;
    show(ctx, status, {
      title: `Sign ${frozen.title}`,
      side: "signer",
      scripts: ["/static/sign.js"],
      body: views.signPage({
        frozen,
        state,
        consent: consent(frozen),
        challengeId,
        demoCode: demo && demo.until > now().getTime() ? demo.code : undefined,
        typedName: said.typedName,
        mark: said.mark,
        error: said.error,
        info: said.info,
      }),
    });
  }

  async function freezeStep(ctx: Ctx, docId: string) {
    const body = await form(ctx);
    const { draft } = await service.draft(docId);
    const picks = picksFrom(draft, body);
    try {
      await limit(docId, "frozen", FREEZES_PER_HOUR);
      await service.freeze(docId, Number(body.get("rev")), picks);
    } catch (problem) {
      if (!(problem instanceof YesdocError)) throw problem;
      if (problem.code === "signed") return redirect(ctx, `/d/${docId}`);
      if (problem.code === "revised")
        return live(ctx, docId, { error: "This document was revised while you were reading. Here is the newest revision: check it, then continue." }, 409);
      return live(ctx, docId, { error: problem.message, picks: problem.code === "bad_pick" ? {} : picks }, 400);
    }
    redirect(ctx, `/d/${docId}/sign`);
  }

  async function codeStep(ctx: Ctx, docId: string) {
    const body = await form(ctx);
    try {
      await limit(docId, "code.sent", CODES_PER_HOUR);
      const request = await service.requestCode(docId, Number(body.get("n")));
      if (request.demoCode) {
        for (const [id, kept] of demoCodes) if (kept.until < now().getTime()) demoCodes.delete(id);
        demoCodes.set(request.challengeId, { code: request.demoCode, until: Date.parse(request.expiresAt) });
      }
      redirect(ctx, `/d/${docId}/sign?c=${request.challengeId}`);
    } catch (problem) {
      if (!(problem instanceof YesdocError)) throw problem;
      await signStep(ctx, docId, { error: problem.message }, 400);
    }
  }

  async function signNow(ctx: Ctx, docId: string) {
    const body = await form(ctx);
    const challengeId = body.get("challenge") ?? "";
    const typedName = body.get("name") ?? "";
    const drawn = body.get("mark") ?? "";
    let mark: unknown;
    try {
      mark = JSON.parse(drawn);
    } catch {
      mark = undefined;
    }
    try {
      await service.sign(docId, {
        challengeId,
        code: (body.get("code") ?? "").replace(/\s+/g, ""),
        typedName,
        mark,
        agree: body.get("agree") === "1",
        client: clientOf(ctx.req),
      });
    } catch (problem) {
      if (!(problem instanceof YesdocError)) throw problem;
      // A code that can no longer be used: back to "Get your code".
      const spent = ["code_missing", "code_expired", "code_used", "code_locked", "code_superseded"].includes(problem.code);
      const error = problem.code === "bad_mark" ? "Draw your signature in the box before signing." : problem.message;
      return signStep(ctx, docId, { error, challengeId: spent ? "" : challengeId, typedName, mark: mark ? drawn : undefined }, 400);
    }
    redirect(ctx, `/d/${docId}?signed=1`);
  }

  // The business side.

  async function list(ctx: Ctx) {
    const rows: views.ListRow[] = [];
    let broken = 0;
    for (const docId of await docs.list(200)) {
      try {
        const { draft, state } = await service.draft(docId);
        rows.push({ docId, title: draft.title, to: draft.to.name, status: state.status, rev: state.rev, at: state.head.at });
      } catch (problem) {
        broken += 1;
        log(`Document ${docId} could not be read: ${(problem as Error)?.message ?? problem}`);
      }
    }
    show(ctx, 200, { title: "Documents", side: "business", wide: true, body: views.businessList(rows, broken) });
  }

  async function startFields(): Promise<Fields> {
    const fields: Fields = { date: today(), currency: "CAD" };
    const [latest] = await docs.list(1);
    if (!latest) return fields;
    try {
      // The business's own details rarely change: start from the last ones used.
      const { from, taxBps, taxLabel, currency } = (await service.draft(latest)).draft;
      const last = fieldsOf({ title: "", from, to: { name: "" }, date: today(), items: [], taxBps, taxLabel, currency, signers: [] });
      for (const name of ["from_name", "from_address", "from_email", "from_phone", "tax", "tax_label", "currency"]) fields[name] = last[name] ?? "";
    } catch {
      // A fresh form is fine.
    }
    return fields;
  }

  function draftPage(ctx: Ctx, status: number, fields: Fields, revise?: { docId: string; title: string; rev: number }, error?: string) {
    show(ctx, status, {
      title: revise ? `Revise ${revise.title}` : "New document",
      side: "business",
      wide: true,
      body: views.draftForm({ fields, revise, error, mails: Boolean(options.links) }),
    });
  }

  /** Reads a submitted draft form. Draws the form again, and returns nothing, when it can't be sent yet. */
  async function submitted(ctx: Ctx, revise?: { docId: string; title: string; rev: number }) {
    const body = await form(ctx);
    const fields: Fields = Object.fromEntries(body);
    if (body.has("more")) {
      fields.rows = String(Math.min(rowCount(fields) + 5, MAX_ROWS));
      draftPage(ctx, 200, fields, revise);
      return undefined;
    }
    try {
      return { draft: readDraft(fields), note: (fields.note ?? "").trim(), fields };
    } catch (problem) {
      if (!(problem instanceof FormError)) throw problem;
      draftPage(ctx, 400, fields, revise, problem.message);
      return undefined;
    }
  }

  async function createDoc(ctx: Ctx) {
    const sent = await submitted(ctx);
    if (!sent) return;
    let docId: string;
    try {
      ({ docId } = await service.create(sent.draft, sent.note || undefined));
    } catch (problem) {
      if (!(problem instanceof YesdocError)) throw problem;
      return draftPage(ctx, 400, sent.fields, undefined, problem.message);
    }
    await docs.add(docId, now().toISOString());
    const mailed = await mailLink({ ...sent.draft, id: docId }, docId);
    redirect(ctx, `/business/d/${docId}?did=${options.links ? (mailed ? "sent-mailed" : "sent-unmailed") : "sent"}`);
  }

  async function reviseDoc(ctx: Ctx, docId: string) {
    const { draft, state } = await service.draft(docId);
    const revise = { docId, title: draft.title, rev: state.rev };
    const sent = await submitted(ctx, revise);
    if (!sent) return;
    try {
      await service.revise(docId, sent.draft, sent.note);
    } catch (problem) {
      if (!(problem instanceof YesdocError)) throw problem;
      return draftPage(ctx, 400, sent.fields, revise, problem.message);
    }
    const mailed = await mailLink({ ...sent.draft, id: docId }, docId, sent.note);
    redirect(ctx, `/business/d/${docId}?did=${options.links ? (mailed ? "revised-mailed" : "revised-unmailed") : "revised"}`);
  }

  const DID: Record<string, { ok?: string; error?: string }> = {
    sent: { ok: "Sent. Share the link below with the signer." },
    "sent-mailed": { ok: "Sent. The signer was emailed their link." },
    "sent-unmailed": { error: "The document is ready, but the email with the link could not be sent. Share the link below yourself, or try the email again." },
    revised: { ok: "Revision sent. The same link now shows it." },
    "revised-mailed": { ok: "Revision sent. The signer was emailed that it changed." },
    "revised-unmailed": { error: "The revision is live on the same link, but the email about it could not be sent." },
    mailed: { ok: "The signer was emailed their link." },
    unmailed: { error: "The email with the link could not be sent. Share the link below yourself." },
  };

  async function businessDoc(ctx: Ctx, docId: string) {
    const { draft, state } = await service.draft(docId);
    const { lines, check } = await service.audit(docId);
    const amount = state.signed
      ? `signed for ${money((await frozenOf(docId, state.signed.n)).totalCents, draft.currency)}`
      : `${money((await service.preview(docId)).frozen.totalCents, draft.currency)} as it starts`;
    show(ctx, 200, {
      title: draft.title,
      side: "business",
      wide: true,
      body: views.businessDoc({ draft, state, link: linkOf(docId), amount, lines, check, mails: Boolean(options.links), ...DID[ctx.url.searchParams.get("did") ?? ""] }),
    });
  }

  async function signIn(ctx: Ctx) {
    const since = now().getTime() - 60_000;
    while (failedSignIns.length && failedSignIns[0]! < since) failedSignIns.shift();
    if (failedSignIns.length >= SIGN_IN_TRIES_PER_MINUTE)
      return show(ctx, 429, { title: "Sign in", side: "business", body: views.signIn("Too many wrong keys. Wait a minute, then try again.") });
    const key = (await form(ctx)).get("key") ?? "";
    if (!same(key, options.businessKey)) {
      failedSignIns.push(now().getTime());
      return show(ctx, 401, { title: "Sign in", side: "business", body: views.signIn("That key is not right.") });
    }
    redirect(ctx, "/business", { "Set-Cookie": `${COOKIE}=${session}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secure ? "; Secure" : ""}` });
  }

  // Routing.

  async function route(ctx: Ctx): Promise<void> {
    const { req, url } = ctx;
    const path = url.pathname;
    const method = req.method === "HEAD" ? "GET" : (req.method ?? "GET");
    if (method !== "GET" && method !== "POST") throw new HttpError(405, "This page takes GET or POST.");
    const at = (pattern: string) => new RegExp(`^${pattern}$`).exec(path);
    let m: RegExpExecArray | null;

    if (method === "POST") {
      // A form on another site must not be able to post here.
      const origin = req.headers.origin;
      if (origin && origin !== "null") {
        let host = "";
        try {
          host = new URL(origin).host;
        } catch {
          // Not a URL: refused below.
        }
        if (host !== req.headers.host && origin !== new URL(publicUrl).origin) throw new HttpError(403, "This form was sent from another site.");
      }
    }

    // Open to anyone.
    if (method === "GET") {
      if (path === "/health") return send(ctx, 200, "text/plain; charset=utf-8", "ok");
      if (path === "/") return show(ctx, 200, { title: "Send a link, not a PDF", side: "public", body: views.home() });
      if ((m = at("/static/([a-z.]+)")) && STATIC[m[1]!]) {
        const body = await readFile(new URL(`../public/${m[1]}`, import.meta.url));
        return send(ctx, 200, STATIC[m[1]!]!, body, { "Cache-Control": "no-cache" });
      }
      if ((m = at("/static/verify/([a-z]+\\.js)"))) {
        const body = (await verify).get(m[1]!);
        if (body) return send(ctx, 200, "text/javascript; charset=utf-8", body, { "Cache-Control": "no-cache" });
      }
      if (path === "/check")
        return show(ctx, 200, {
          title: "Check a sealed PDF",
          side: "public",
          scripts: ["/static/check.js"],
          body: views.checkPage({ certificate: await service.sealCertificate(), sealedBy }),
        });
      if (path === "/check/lookup") {
        const sha = url.searchParams.get("sha256") ?? "";
        if (!/^[0-9a-f]{64}$/.test(sha)) throw new HttpError(400, "sha256 must be 64 hex digits.");
        const seal = await store.findSealByHash(sha);
        // Version and time only, never names or contents (rule 10).
        return send(ctx, 200, "application/json", JSON.stringify(seal ? { found: true, n: seal.n, sealedAt: seal.sealedAt } : { found: false }));
      }
    }

    // Open to anyone holding the document's link.
    if ((m = at(`/d/(${DOC_ID})`)) && method === "GET") return live(ctx, m[1]!);
    if ((m = at(`/d/(${DOC_ID})/sign`))) return method === "GET" ? signStep(ctx, m[1]!) : signNow(ctx, m[1]!);
    if ((m = at(`/d/(${DOC_ID})/freeze`)) && method === "POST") return freezeStep(ctx, m[1]!);
    if ((m = at(`/d/(${DOC_ID})/code`)) && method === "POST") return codeStep(ctx, m[1]!);
    if ((m = at(`/d/(${DOC_ID})/v/(\\d{1,6})\\.pdf`)) && method === "GET") {
      const { draft } = await service.draft(m[1]!);
      return pdf(ctx, await service.versionPdf(m[1]!, Number(m[2])), `${draft.title} version ${m[2]}`);
    }
    if ((m = at(`/d/(${DOC_ID})/sealed\\.pdf`)) && method === "GET") {
      const { draft } = await service.draft(m[1]!);
      return pdf(ctx, await service.sealedPdf(m[1]!), `${draft.title} signed`);
    }

    // The business.
    if (path === "/business/signin") {
      if (method === "POST") return signIn(ctx);
      return ctx.signedIn ? redirect(ctx, "/business") : show(ctx, 200, { title: "Sign in", side: "business", body: views.signIn() });
    }
    if (path.startsWith("/business")) {
      if (!ctx.signedIn) {
        if (method === "GET") return redirect(ctx, "/business/signin");
        throw new HttpError(403, "Sign in as the business first.");
      }
      if (path === "/business/signout" && method === "POST")
        return redirect(ctx, "/", { "Set-Cookie": `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}` });
      if (path === "/business" && method === "GET") return list(ctx);
      if (path === "/business/new") {
        if (method === "POST") return createDoc(ctx);
        return draftPage(ctx, 200, url.searchParams.has("sample") ? sampleFields(today()) : await startFields());
      }
      if ((m = at(`/business/d/(${DOC_ID})`)) && method === "GET") return businessDoc(ctx, m[1]!);
      if ((m = at(`/business/d/(${DOC_ID})/revise`))) {
        if (method === "POST") return reviseDoc(ctx, m[1]!);
        const { draft, state } = await service.draft(m[1]!);
        if (state.status === "signed") return redirect(ctx, `/business/d/${m[1]}`);
        return draftPage(ctx, 200, fieldsOf(draft), { docId: m[1]!, title: draft.title, rev: state.rev });
      }
      if ((m = at(`/business/d/(${DOC_ID})/send`)) && method === "POST") {
        const { draft } = await service.draft(m[1]!);
        return redirect(ctx, `/business/d/${m[1]}?did=${(await mailLink(draft, m[1]!)) ? "mailed" : "unmailed"}`);
      }
    }
    throw new HttpError(404, "There is no such page.");
  }

  return async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://host");
    const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`).exec(String(req.headers.cookie ?? ""));
    const ctx: Ctx = { req, res, url, signedIn: Boolean(cookie && same(cookie[1]!, session)) };
    const side = url.pathname.startsWith("/business") ? "business" : url.pathname.startsWith("/d/") ? "signer" : "public";
    const sorry = (status: number, title: string, text: string) => {
      if (res.headersSent) return res.end();
      const back = side === "business" ? { href: "/business", label: "Back to documents" } : undefined;
      show(ctx, status, { title, side, body: views.message(title, text, back) });
    };
    try {
      await route(ctx);
    } catch (problem) {
      if (problem instanceof HttpError) return sorry(problem.status, problem.status === 404 ? "Not found" : "That didn't work", problem.message);
      if (problem instanceof YesdocError) {
        if (problem.code === "not_found")
          return sorry(404, "Not found", "There is no document at this address. Check the link, or ask whoever sent it for a new one.");
        return sorry(400, "That didn't work", problem.message);
      }
      if (problem instanceof LogConflict)
        return sorry(409, "Try that again", "Something else changed this document at the same moment. Go back, reload the page, and try again.");
      log(`${req.method} ${url.pathname.replace(new RegExp(DOC_ID, "g"), "<doc>")} failed: ${(problem as Error)?.stack ?? problem}`);
      sorry(500, "Something went wrong", "That is on our side. Try again in a moment.");
    }
  };
}
