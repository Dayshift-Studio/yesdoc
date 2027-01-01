// The preview an assistant's chat draws for a document: one self-contained
// HTML page, served by the connector as an MCP Apps resource
// (text/html;profile=mcp-app). The host shows it in a sandboxed frame and
// hands it the tool result over postMessage.
//
// Owner controls edit drafts and prepared PDF proposals. Calculations, including
// unsaved changes and trial answers, always come from the server. Every
// user-supplied string is drawn with textContent, never as HTML.

import type { BrandLook } from "@yesdoc/core";
import { cardMark } from "./card-frame.ts";
import { CARD_CAPABILITIES, HOST_SCRIPT, HOST_STYLE } from "./card-host.ts";
import { FORM_CARD_SCRIPT, FORM_CARD_STYLE, HOUSE } from "./form-card.ts";
import { CARD_ART, CARD_SCRIPT, CARD_STYLE } from "./document-card.ts";
import { DRAFT_SCRIPT, DRAFT_STYLE } from "./draft-studio.ts";
import { DRAFT_TRIAL_SCRIPT, DRAFT_TRIAL_STYLE } from "./draft-trial.ts";

/** What the page draws. Every string is ready to show. */
export type Preview = {
  title: string;
  from: string;
  /** Binds a standalone preview to its server-priced alternatives. */
  optionsId?: string;
  look?: BrandLook;
  recipient?: string;
  /** Client, date and intended signers. This preview never attests to a signature. */
  sub: string;
  currency?: string;
  draft?: { id: string; rev: number; ready: boolean; proposed?: boolean; revises?: boolean };
  /** Short, sender-facing labels only. No validation internals or delivery addresses. */
  needs?: string[];
  omitted?: number;
  /** Where it stands, e.g. "Not sent. A person at the business reviews it and presses Send." */
  status?: string;
  /** What would change from the document in force, in sentences. */
  changes?: string[];
  blocks: ((
    | { kind: "heading" | "text" | "notice"; text: string; editId?: string }
    | { kind: "lines"; title?: string; items: { text: string; amount: string; detail?: string; tags: string[];
        edit?: { id: string; qty: number; unitCents: number; unit?: string; qtyRange?: { min: number; max: number } } }[] }
    | { kind: "ask"; label: string; text: string; options?: string[] }
  ) & { /** "Shown only if …", for a part with a "when". */ when?: string })[];
  totals?: { label: string; value: string; total?: boolean }[];
  footer: string;
  /** Where a person reviews and sends it. */
  reviewUrl?: string;
  /** Opens the owner's PDF placement screen. Does not apply a signature. */
  selfSignUrl?: string;
  /** A draft's live page, which redraws as the assistant edits: to open beside the chat. */
  liveUrl?: string;
  /** An uploaded form, drawn page by page with who signs where. */
  form?: FormView;
};

/** An uploaded form as the chat draws it: its pages, the places given to
 * signers, and the spots found that nobody has yet. With `proposalId`, the
 * person can change the places right there and save them. */
export type FormView = {
  card?: {
    name: string;
    folder?: string;
    uploaded?: true;
    look?: BrandLook;
    date?: string;
    delivery?: {
      to: { name: string; email: string; step?: number }[];
      cc: string[];
      senderEmail?: string;
      accountCopy?: boolean;
      canSend: boolean;
    };
  };
  pdfUrl: string;
  /** pdf.js and its worker, from the same install. */
  pdfjs: string;
  worker: string;
  pages: { page: number; width: number; height: number; rotate?: 90 | 180 | 270 }[];
  signers: { id: string; name: string; order?: number }[];
  fills?: ({ page: number; x: number; y: number; w: number; h: number } & (
    { kind: "check" } | { kind: "text"; text: string; size: number; lines: string[]; /** The words run along a long, narrow box on a page shown on its side. */ along?: true }
  ))[];
  places: { signer: string; kind: "signature" | "initials" | "date" | "name" | "text" | "check"; id?: string; label?: string; required?: boolean; page: number; x: number; y: number; w: number; h: number }[];
  spots: { id: string; kind: "signature" | "initials" | "date" | "name" | "text" | "check"; label: string; page: number; x: number; y: number; w: number; h: number; field?: string; suggested?: true }[];
  proposalId?: string;
};

export const PREVIEW_MIME = "text/html;profile=mcp-app";

const STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.5 var(--font-sans, system-ui, sans-serif); color: var(--color-text-primary, light-dark(#191b20, #f5f5f5)); background: var(--color-background-primary, light-dark(#fff, #1c1c1c)); overflow-wrap: anywhere; }
/* A streaming call gets one footprint instead of pushing the conversation
   down with each new paragraph. Nothing here scrolls inside the chat: on a
   phone the conversation takes that gesture, so the rest would be out of reach. */
#root { padding: clamp(14px, 4vw, 22px); }
html.beside #root { border-radius: 0; box-shadow: none; min-height: 100vh; }
html.beside #root.document { overflow: visible; }
html.beside #root > .card-actions, html.beside #root.document > .card-actions { position: sticky; bottom: 0; z-index: 2; background: var(--surface); padding-bottom: calc(9px + var(--safe-bottom, 0px)); }
html.beside #root.document > .reader { flex: 1; }
#root.writing { height: 156px; padding:0; }
.writing > :not(.letter) { margin-inline:16px; }
.writing .status { margin-block:8px; }
.soft { color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); }
.byline { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; font-size: 13px; font-weight: 600; }
.stage { margin-left: auto; font-size: 12px; font-weight: 550; color: var(--color-text-secondary, light-dark(#565e6b, #c5c6ce)); }
.stage::before { content: ""; display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: #edbb24; margin-right: 6px; vertical-align: 1px; }
h1 { font-size: clamp(19px, 4.6vw, 24px); line-height: 1.2; letter-spacing: -.035em; margin: 10px 0 4px; }
h2 { font-size: 15px; margin: 18px 0 6px; }
.section-label { font-size: 13px; margin: 12px 0 4px; }
p { margin: 0 0 8px; white-space: pre-wrap; }
.head { padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid var(--color-border-secondary, light-dark(#dee0e5, #444)); }
.head p { margin: 0; font-size: 13px; }
.needs { padding: 4px 12px; border-inline-start: 3px solid #edbb24; margin: 14px 0; font-size: 13px; }
.needs p { margin: 2px 0; }
.changes summary { cursor: pointer; font-weight: 600; }
.status, .notice, .changes { border-radius: var(--border-radius-md, 8px); padding: 8px 12px; margin: 0 0 12px; }
.status { background: var(--color-background-info, light-dark(#e8eef8, #1f2a3d)); }
.notice { background: var(--color-background-secondary, light-dark(#f3f0e8, #2a2a28)); }
.changes { border: 1px solid var(--color-border-secondary, light-dark(#d9d5c9, #3a3a37)); }
.changes ul { margin: 4px 0 0; padding-left: 18px; }
.lines { width: 100%; border-collapse: collapse; margin: 0 0 8px; }
.lines td { padding: 6px 0; border-bottom: 1px solid var(--color-border-secondary, light-dark(#e4e0d5, #333330)); vertical-align: top; }
.lines td:last-child { text-align: right; padding-left: 12px; font-variant-numeric: tabular-nums; width: 32%; font-weight: 550; }
.lines .detail { display: block; font-size: 12px; margin-top: 2px; }
.tag { display: inline-block; font-size: 11px; font-weight: 600; border-radius: 99px; padding: 0 8px; margin: 0 0 0 6px; background: var(--color-background-tertiary, light-dark(#ebe7dc, #343431)); }
.ask { border-left: 3px solid var(--color-border-warning, #d9b657); padding-left: 10px; margin: 0 0 8px; }
.ask .tag { margin: 0 6px 0 0; }
.ask ul { margin: 2px 0 0; padding-left: 18px; }
.when { margin: 10px 0 2px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--color-text-secondary, #6b7280); }
.totals { margin: 12px 0 0; font-variant-numeric: tabular-nums; }
.totals div { display: flex; justify-content: space-between; gap: 16px; padding: 2px 0; }
.totals .total { border-top: 1px solid currentColor; margin-top: 5px; padding-top: 8px; font-weight: 650; font-size: 16px; letter-spacing: -.02em; align-items: baseline; }
.total .soft { margin-left: 6px; font-size: 12px; font-weight: 500; }
.total > span:last-child { font-size: 19px; text-align: right; }
.foot { margin-top: 16px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; font-size: 13px; }
.foot:empty { display: none; }
.foot > span { flex: 1 1 156px; }
.foot button { min-height: 42px; font-size: 14px; max-width: 100%; }
@media (max-width: 390px) { .foot button { width: 100%; } .lines td:last-child { width: 38%; } }
button { font: inherit; font-weight: 600; cursor: pointer; border: 0; border-radius: var(--border-radius-md, 8px); padding: 8px 14px; color: var(--color-text-inverse, light-dark(#fff, #16203a)); background: var(--color-background-inverse, light-dark(#16203a, #ecebe6)); }
button.quiet { color: inherit; background: var(--color-background-tertiary, light-dark(#ebe7dc, #343431)); }
.form { margin: 16px 0 0; }
.people { display: flex; flex-wrap: wrap; gap: 8px; }
.person { display: inline-flex; align-items: baseline; gap: 8px; padding: 6px 12px 6px 10px; border-radius: 99px; font: inherit; font-weight: 600; color: inherit; background: none; border: 1.5px solid var(--color-border-secondary, light-dark(#d9d5c9, #3a3a37)); }
.person::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: var(--ink); align-self: center; }
.person .count { font-weight: 400; font-size: 12px; opacity: .7; }
.person.lacking .count { opacity: 1; color: light-dark(#a04a00, #f0b36a); }
button.person { cursor: pointer; }
button.person.on { border-color: var(--ink); background: color-mix(in srgb, var(--ink) 12%, transparent); box-shadow: inset 0 0 0 1px var(--ink); }
.say { margin: 10px 0 0; font-size: 13px; }
.say.warn { color: light-dark(#a04a00, #f0b36a); font-weight: 600; }
.add { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin: 6px 0 0; font-size: 13px; }
button.kind { padding: 1px 8px; font-weight: 500; color: inherit; background: none; border-radius: 6px; text-decoration: underline dotted; text-underline-offset: 3px; }
button.kind.on { text-decoration: none; font-weight: 700; background: var(--color-background-tertiary, light-dark(#ebe7dc, #343431)); }
.pages { display: grid; gap: 8px; margin: 12px 0 0; }
.page { border-radius: 10px; overflow: hidden; background: var(--color-background-tertiary, light-dark(#eceae4, #2a2a28)); }
button.pagebar { display: flex; justify-content: space-between; width: 100%; padding: 6px 12px; font-size: 12px; font-weight: 600; text-align: left; color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); background: none; border-radius: 0; }
button.pagebar::after { content: "Hide"; font-weight: 400; }
.page.shut button.pagebar::after { content: "Show"; }
.page.shut .sheet { display: none; }
.sheet { position: relative; margin: 0 8px 8px; background: #fff; box-shadow: 0 1px 2px rgba(20,24,40,.18), 0 6px 18px rgba(20,24,40,.08); }
.sheet .entries { position: absolute; inset: 0; width: 100%; height: 100%; font-family: Helvetica, Arial, sans-serif; fill: #14223d; }
.sheet canvas { display: block; width: 100%; height: auto; }
.sheet .blank { aspect-ratio: var(--ratio); }
.place { position: absolute; display: flex; align-items: flex-end; padding: 0 3px; margin: 0; min-height: 13px; overflow: hidden; white-space: nowrap; border: 0; border-radius: 2px; font: 500 11px/1.15 var(--font-sans, system-ui, sans-serif); color: var(--ink); background: color-mix(in srgb, var(--ink) 13%, transparent); border-bottom: 2px solid var(--ink); }
.place span { font: 600 11px/1.2 system-ui, sans-serif; }
.place.initials { justify-content: center; }
.place.initials span { font-size: 13px; }
.place.open { color: #5d6170; background: repeating-linear-gradient(135deg, rgba(93,97,112,.10) 0 4px, transparent 4px 8px); border: 1.5px dashed #8b8f9c; }
.place.open.faint { opacity: .55; }
button.place { cursor: pointer; }
button.place:hover, button.place:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
[hidden] { display: none !important; }
#root.writing .status { animation: writing 1.4s ease-in-out infinite; }
#root.writing > :last-of-type:not(.foot) { animation: arrive .35s ease-out; }
@keyframes writing { 50% { opacity: .55; } }
@keyframes arrive { from { opacity: 0; transform: translateY(4px); } }
@media (prefers-reduced-motion: reduce) { #root.writing * { animation: none !important; } }
.hint { font-size: 12px; }
`;

// Plain script, no build step: it runs as written inside the host's frame.
const SCRIPT = `
(function () {
  var root = document.getElementById("root");
  var pending = {};
  var nextId = 1;
  function post(message) { window.parent.postMessage(message, "*"); }
  function request(method, params) {
    var id = nextId++;
    return new Promise(function (resolve, reject) {
      var timer;
      function finish(reply) { clearTimeout(timer); resolve(reply); }
      if (method === "tools/call" || method === "ui/update-model-context") {
        timer = setTimeout(function () { delete pending[id]; reject(new Error("No reply from the host")); }, params.name === "card_form_status" ? 8000 : 30000);
        if (method === "tools/call" && window.openai && typeof window.openai.callTool === "function") {
          Promise.resolve().then(function () { return window.openai.callTool(params.name, params.arguments); })
            .then(function (result) { finish({ result: result }); }, function () { finish({ error: true }); });
          return;
        }
      }
      pending[id] = finish;
      post({ jsonrpc: "2.0", id: id, method: method, params: params });
    });
  }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function list(items) {
    var ul = el("ul");
    items.forEach(function (item) { ul.appendChild(el("li", "", item)); });
    return ul;
  }
  var studio = null;
  var capabilities = {};
  ${HOST_SCRIPT}
  ${DRAFT_TRIAL_SCRIPT}
  ${CARD_SCRIPT}
  ${DRAFT_SCRIPT}
  ${FORM_CARD_SCRIPT}
  function draw(p, meta) {
    if (!p || typeof p !== "object" || !Array.isArray(p.blocks)) return;
    if (root.classList.contains("branded")) root.removeAttribute("style");
    if (canEdit(p)) {
      studio = draftStudio(p);
      studio.paint();
      return;
    }
    if (!p.writing && !p.form) {
      documentCard(p, meta);
      return;
    }
    root.textContent = "";
    root.className = p.writing ? "writing" : p.form ? "pdf" : "";
    // Hosts can replay uploads made before the compact card existed.
    var upload = p.form && !p.form.proposalId && !p.reviewUrl && Array.isArray(p.form.signers) && !p.form.signers.length;
    if (!p.writing && p.form && (p.form.card || upload) && p.form.pages.length) {
      drawFormCard(p, meta);
      return;
    }
    if (p.drafting) root.classList.add("drafting");
    var caption = p.writing ? (p.drafting ? "Draft" : "Preview") : p.reviewUrl ? "For review" : p.liveUrl ? "Draft" : "Preview";
    root.appendChild(letter(p, caption, p.writing));
    if (p.status) root.appendChild(el("p", "status", p.status));
    drawNeeds(p, root);
    if (Array.isArray(p.changes) && p.changes.length) {
      var fold = !p.writing && p.liveUrl && p.changes.length > 2;
      var changes = el(fold ? "details" : "div", "changes");
      changes.appendChild(el(fold ? "summary" : "strong", "", p.writing ? "Changing" : p.liveUrl ? "Latest edits" : "What would change"));
      changes.appendChild(list(p.changes));
      root.appendChild(changes);
    }
    drawBody(p, root);
    if (p.form && typeof p.form === "object" && Array.isArray(p.form.pages)) drawForm(asRead(p.form), root);
    var foot = el("div", "foot");
    if (p.footer) foot.appendChild(el("span", "soft", p.footer));
    if (p.liveUrl) foot.appendChild(openDraft(p));
    addReview(p, foot);
    root.appendChild(foot);
    size();
  }
  function addReview(p, foot) {
    var review = p.selfSignUrl || p.reviewUrl;
    if (typeof review === "string" && /^https?:\\/\\//.test(review)) {
      var open = el("button", "", p.selfSignUrl ? "Review PDF" : "Review and send");
      open.type = "button";
      open.id = "review";
      open.addEventListener("click", function () {
        if (window.openai && typeof window.openai.openExternal === "function") window.openai.openExternal({ href: review });
        else request("ui/open-link", { url: review });
      });
      foot.appendChild(open);
    }
  }
  function openDraft(p) {
    if (typeof p.liveUrl !== "string" || !/^https?:\\/\\//.test(p.liveUrl)) return document.createDocumentFragment();
    var beside = el("button", p.reviewUrl || p.draft ? "quiet" : "", "Open draft");
    beside.type = "button";
    beside.id = "live";
    beside.addEventListener("click", function () {
      if (window.openai && typeof window.openai.openExternal === "function") window.openai.openExternal({ href: p.liveUrl });
      else request("ui/open-link", { url: p.liveUrl });
    });
    return beside;
  }
  function drawNeeds(p, into) {
    if (p.omitted || (Array.isArray(p.needs) && p.needs.length)) {
      var needs = el("div", "needs");
      needs.appendChild(el("strong", "", "Before review"));
      if (Array.isArray(p.needs)) needs.appendChild(el("p", "", p.needs.join(" · ")));
      if (p.omitted) needs.appendChild(el("p", "", p.omitted + (p.omitted === 1 ? " section omitted" : " sections omitted") + " until corrected."));
      into.appendChild(needs);
    }
  }
  function drawBody(p, root, edit, trial) {
    p.blocks.forEach(function (block, index) {
      var before = edit && edit.before.blocks[index];
      if (block.when) root.appendChild(el("p", "when", block.when));
      if (edit && block.editId) edit.wording(root, block, before);
      else if (block.kind === "heading") root.appendChild(el("h2", "", block.text));
      else if (block.kind === "text") root.appendChild(el("p", "", block.text));
      else if (block.kind === "notice") root.appendChild(el("p", "notice", block.text));
      else if (block.kind === "lines") {
        if (block.title) root.appendChild(el("h2", "section-label", block.title));
        var table = el("table", "lines");
        (block.items || []).forEach(function (item, i) {
          var original = before && before.items && before.items[i];
          var row = el("tr", !trial && (item.tags || []).includes("Optional · excluded") ? "extra" : "");
          if (edit && item.edit) {
            var cell = el("td", "editable");
            cell.colSpan = 2;
            edit.line(cell, item, original);
            row.appendChild(cell);
            table.appendChild(row);
            return;
          }
          var what = el("td", "", item.text);
          if (!trial || !trial.choice(what, item, index, i)) {
            (item.tags || []).forEach(function (tag) { what.appendChild(el("span", "tag", tag)); });
          }
          if (item.detail) what.appendChild(el("span", "detail soft", item.detail));
          row.appendChild(what);
          var value = el("td", "", item.amount);
          if (trial) trial.payment(index, value);
          if (original) edit.delta(value, original.amount, item.amount);
          row.appendChild(value);
          table.appendChild(row);
        });
        root.appendChild(table);
      } else if (block.kind === "ask") {
        var ask = el("div", "ask");
        ask.appendChild(el("span", "tag", block.label));
        ask.appendChild(el("span", "", block.text));
        if (Array.isArray(block.options) && block.options.length) ask.appendChild(list(block.options));
        root.appendChild(ask);
      }
    });
    if (Array.isArray(p.totals) && p.totals.length) {
      var totals = el("div", "totals");
      if (trial) totals.setAttribute("aria-live", "polite");
      p.totals.forEach(function (row, index) {
        var line = el("div", row.total ? "total" : "");
        var label = el("span", "", row.label);
        if (row.total && (p.currency === "CAD" || p.currency === "USD")) label.appendChild(el("span", "soft", p.currency));
        line.appendChild(label);
        var value = el("span", "", row.value);
        if (trial) trial.totals.push(value);
        if (edit && edit.before.totals && edit.before.totals[index]) edit.delta(value, edit.before.totals[index].value, row.value);
        line.appendChild(value);
        totals.appendChild(line);
      });
      root.appendChild(totals);
    }
  }
  // One ink per signer, as if each signed with their own pen.
  var COLORS = ["#2747d4", "#a3277a", "#0b7f6e", "#b06a00", "#6b3fd4", "#c2362b"];
  var KINDS = { signature: "Signature", initials: "Initials", date: "Date", name: "Name", text: "Text", check: "Checkbox" };
  var SIZES = { signature: [170, 26], initials: [44, 18], date: [90, 16], name: [150, 16] };
  var formState = null;

  /** A box on a page once it is turned clockwise. The rest of the circle turns it back. */
  function turned(b, width, height, turn) {
    var round = function (n) { return Math.max(0, Math.round(n * 100) / 100); };
    return Object.assign({}, b, turn === 90 ? { x: b.y, y: round(width - b.x - b.w), w: b.h, h: b.w }
      : turn === 180 ? { x: round(width - b.x - b.w), y: round(height - b.y - b.h) }
      : turn === 270 ? { x: round(height - b.y - b.h), y: b.x, w: b.h, h: b.w } : {});
  }
  /** Places come in the PDF's own coordinates. Lay every page out the way it is read. */
  function asRead(f) {
    if (!f.pages.some(function (pg) { return pg.rotate; })) return f;
    var own = {};
    f.pages.forEach(function (pg) { own[pg.page] = pg; });
    var turn = function (b) { var pg = own[b.page]; return pg && pg.rotate ? turned(b, pg.width, pg.height, pg.rotate) : b; };
    return Object.assign({}, f, {
      pages: f.pages.map(function (pg) { return pg.rotate === 90 || pg.rotate === 270 ? Object.assign({}, pg, { width: pg.height, height: pg.width }) : pg; }),
      places: f.places.map(turn), spots: f.spots.map(turn), fills: f.fills && f.fills.map(turn),
    });
  }
  /** Back to the PDF's own coordinates, for the server. */
  function asStored(f, places) {
    return places.map(function (p) {
      var pg = f.pages.find(function (one) { return one.page === p.page; });
      return pg && pg.rotate ? turned(p, pg.width, pg.height, 360 - pg.rotate) : p;
    });
  }
  /** Unfilled signature fields show assignments only. With a proposal, taps change the places. */
  function drawForm(f, into, readOnly) {
    var box = el("div", "form");
    into.appendChild(box);
    var editable = typeof f.proposalId === "string" && f.signers.length > 0;
    formState = { f: f, places: f.places.slice(), brush: { signer: f.signers[0] && f.signers[0].id, kind: "signature" }, sheets: {}, open: {}, dirty: false,
      container: box, missing: new Set(), replaced: formState ? formState.replaced : [] };
    var state = formState;
    // Share a lazy PDF loader across the thumbnail, viewer and editor.
    var loading = null;
    function pdf() {
      loading = loading || (async function () {
        var lib = await import(f.pdfjs);
        globalThis.pdfjsWorker = await import(f.worker);
        return lib.getDocument({ url: f.pdfUrl, isEvalSupported: false }).promise;
      })();
      return loading;
    }
    async function renderPage(pg, width) {
      var doc = await pdf();
      var page = await doc.getPage(pg.page);
      // A card made before pages said how they turn has places for the unturned page.
      var rotation = pg.rotate || (f.card && !f.card.delivery ? page.rotate : 0);
      var ref = page.getViewport({ scale: 1, rotation: rotation });
      var scale = Math.min(width * Math.min(window.devicePixelRatio || 1, 2) / ref.width, 3000 / Math.max(ref.width, ref.height));
      var view = page.getViewport({ scale: scale, rotation: rotation });
      var canvas = document.createElement("canvas");
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
      return canvas;
    }
    state.raster = function (pg, width) {
      var timer;
      var timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () { reject(new Error("PDF timed out")); }, 12000);
      });
      return Promise.race([renderPage(pg, width), timeout]).catch(function (error) {
        loading = null;
        throw error;
      }).finally(function () { clearTimeout(timer); });
    };
    // No editor DOM or detected fields for the original. The viewer requests
    // just the page the person chose.
    if (readOnly) return state;
    state.editing = !f.card;
    state.showEditor = function () {
      state.editing = true;
      // Only rasterize the selected sheet of a long contract. Keep its
      // controls and the save button within reach even on a phone.
      if (f.pages.length > 2 && !Object.keys(state.open).length) {
        var first = f.places.find(function (p) { return p.kind === "signature"; });
        f.pages.forEach(function (pg) { state.open[pg.page] = pg.page === (first ? first.page : 1); });
      }
      refresh();
    };
    state.discard = function () {
      if (state.saving) return;
      state.places = f.places.slice();
      state.dirty = false;
      state.emails = null;
      state.editing = false;
      said.textContent = "";
      refresh();
    };
    function color(id) {
      var i = f.signers.findIndex(function (s) { return s.id === id; });
      return COLORS[(i < 0 ? 0 : i) % COLORS.length];
    }
    function signer(id) { return f.signers.find(function (one) { return one.id === id; }); }
    function covered(spot) {
      return state.places.concat(f.fills || []).some(function (p) { return p.page === spot.page && p.x < spot.x + spot.w && spot.x < p.x + p.w && p.y < spot.y + spot.h && spot.y < p.y + p.h; });
    }
    function open(spotsOnly) { return f.spots.filter(function (spot) { return !spot.suggested && !covered(spot); }); }

    // Who signs: one chip each, in their ink, with how many places they have. In edit mode the chips pick whose turn it is.
    var people = el("div", "people");
    box.appendChild(people);
    var chips = [];
    f.signers.forEach(function (s) {
      var chip = el(editable ? "button" : "div", "person");
      if (editable) {
        chip.type = "button";
        chip.addEventListener("click", function () { state.brush.signer = s.id; refresh(); });
      }
      chip.style.setProperty("--ink", color(s.id));
      var name = el("span", "who", s.name);
      var count = el("span", "count", "");
      chip.appendChild(name);
      chip.appendChild(count);
      people.appendChild(chip);
      chips.push({ node: chip, count: count, id: s.id });
    });
    var say = el("p", "say", "");
    box.appendChild(say);

    var kinds = [];
    if (editable) {
      var add = el("div", "add");
      add.appendChild(el("span", "soft", "Tap the page to add a"));
      ["signature", "initials", "date", "name"].forEach(function (k) {
        var b = el("button", "kind", KINDS[k].toLowerCase());
        b.type = "button";
        b.addEventListener("click", function () { state.brush.kind = k; refresh(); });
        kinds.push([b, k]);
        add.appendChild(b);
      });
      box.appendChild(add);
    }

    var pages = el("div", "pages");
    box.appendChild(pages);
    f.pages.forEach(function (pg) {
      var wrap = el("div", "page");
      var bar = el("button", "pagebar");
      bar.type = "button";
      var sheet = el("div", "sheet");
      var blank = el("div", "blank");
      blank.style.setProperty("--ratio", pg.width + " / " + pg.height);
      sheet.appendChild(blank);
      // Keep entries out of the public PDF URL. The chat draws them at the
      // same page coordinates and with the same line breaks as the signed PDF.
      var entries = (f.fills || []).filter(function (entry) { return entry.page === pg.page; });
      if (entries.length) {
        var svg = function (tag) { return document.createElementNS("http://www.w3.org/2000/svg", tag); };
        var overlay = svg("svg");
        overlay.setAttribute("class", "entries");
        overlay.setAttribute("viewBox", "0 0 " + pg.width + " " + pg.height);
        overlay.style.pointerEvents = "none";
        entries.forEach(function (entry) {
          var top = pg.height - entry.y - entry.h;
          var group = svg("g");
          group.style.pointerEvents = "all";
          var title = svg("title");
          title.textContent = entry.kind === "text" ? entry.text : "Checked";
          group.appendChild(title);
          var rect = svg("rect");
          rect.setAttribute("x", entry.x);
          rect.setAttribute("y", top);
          rect.setAttribute("width", entry.w);
          rect.setAttribute("height", entry.h);
          rect.setAttribute("fill", "#fff8cd");
          rect.setAttribute("fill-opacity", "0.65");
          group.appendChild(rect);
          var checked = entry.kind === "check";
          var turn = f.pages[pg.page - 1].rotate;
          var along = entry.along && (turn === 90 || turn === 270);
          var box = along ? { x: 0, top: 0, h: entry.w } : { x: entry.x, top: top, h: entry.h };
          var words = svg("g");
          if (along) words.setAttribute("transform", turn === 90 ? "translate(" + (entry.x + entry.w) + " " + top + ") rotate(90)"
            : "translate(" + entry.x + " " + (top + entry.h) + ") rotate(-90)");
          var size = checked ? Math.min(entry.w, entry.h) * 0.8 : entry.size;
          var lines = checked ? ["✓"] : entry.lines;
          var leading = size * 1.25;
          lines.forEach(function (line, i) {
            var text = svg("text");
            text.setAttribute("font-size", size);
            text.setAttribute("x", box.x + (checked ? entry.w * 0.1 : 2));
            text.setAttribute("y", box.top + (box.h - lines.length * leading) / 2 + size + i * leading);
            text.textContent = line;
            words.appendChild(text);
          });
          group.appendChild(words);
          overlay.appendChild(group);
        });
        sheet.appendChild(overlay);
      }
      wrap.appendChild(bar);
      wrap.appendChild(sheet);
      pages.appendChild(wrap);
      state.sheets[pg.page] = { node: sheet, wrap: wrap, bar: bar, pg: pg, drawn: false };
      bar.addEventListener("click", function () {
        var opening = wrap.classList.contains("shut");
        if (opening && f.card && f.pages.length > 2) {
          f.pages.forEach(function (p) { state.open[p.page] = false; });
        }
        state.open[pg.page] = opening;
        refresh();
      });
      if (editable) sheet.addEventListener("click", function (event) {
        if (!sheet.querySelector("canvas")) return;
        if (event.target !== sheet && event.target.tagName !== "CANVAS" && !event.target.classList.contains("blank")) return;
        var r = sheet.getBoundingClientRect();
        var size = SIZES[state.brush.kind];
        var x = ((event.clientX - r.left) / r.width) * pg.width - size[0] / 2;
        var y = (1 - (event.clientY - r.top) / r.height) * pg.height - size[1] / 2;
        state.places.push({ signer: state.brush.signer, kind: state.brush.kind, page: pg.page, x: Math.max(0, Math.min(Math.round(x), pg.width-size[0])), y: Math.max(0, Math.min(Math.round(y), pg.height-size[1])), w: Math.min(size[0],pg.width), h: Math.min(size[1],pg.height) });
        changed();
      });
    });

    // One button at the end: save while there are changes, else on to review.
    var foot = el("div", "foot");
    var said = el("span", "soft", "");
    said.setAttribute("role", "status");
    foot.appendChild(said);
    var save = null;
    if (editable) {
      save = el("button", "", "Save places");
      save.type = "button";
      save.hidden = true;
      save.addEventListener("click", async function () {
        if (save.disabled || !state.dirty) return;
        // A save replaces the proposal. Don't let a second edit race the first one.
        state.saving = save.disabled = people.inert = add.inert = pages.inert = true;
        said.textContent = "Saving…";
        var args = { proposalId: f.proposalId, places: asStored(f, state.places) };
        if (state.emails) args.signerEmails = state.emails.slice();
        var reply = await request("tools/call", { name: "set_places", arguments: args }).catch(function () { return null; });
        if (formState !== state || !box.isConnected) return;
        var res = reply && !reply.error && reply.result;
        var data = res && !res.isError && (res.structuredContent || res);
        var preview = data && data.preview;
        var form = preview && preview.form;
        if (form && data.sent === false && data.replaces === f.proposalId &&
            data.proposalId && data.proposalId !== f.proposalId && data.proposalId === form.proposalId &&
            typeof data.reviewUrl === "string" && data.reviewUrl === preview.reviewUrl &&
            data.reviewUrl.endsWith("/business/proposed/" + data.proposalId) && form.pdfUrl === f.pdfUrl &&
            (!args.signerEmails || (form.card && form.card.delivery && form.card.delivery.to.length === args.signerEmails.length &&
              form.card.delivery.to.every(function (r, i) { return r.email === args.signerEmails[i]; }))) &&
            Array.isArray(preview.blocks) && Array.isArray(form.signers) && Array.isArray(form.pages) &&
            Array.isArray(form.spots) && Array.isArray(form.places) && form.places.length === args.places.length &&
            args.places.every(function (p, i) {
              return form.places[i] && Object.keys(p).every(function (key) { return p[key] === form.places[i][key]; });
            })) {
          state.replaced.push(f.proposalId);
          draw(preview, res._meta);
          if (capabilities.updateModelContext) request("ui/update-model-context", { content: [{ type: "text", text:
            "PDF proposal " + f.proposalId + " was replaced by " + data.proposalId + ". Nothing sent. Use only the new card for review and get fresh approval." }] }).catch(function () {});
          return;
        }
        state.saving = save.disabled = people.inert = add.inert = pages.inert = false;
        said.textContent = (res && res.isError && res.content && res.content[0] && res.content[0].text) ||
          "Couldn’t confirm the save. Your edits are still here. Try again.";
        if (state.emails && state.saveError) state.saveError(said.textContent);
        size();
      });
      foot.appendChild(save);
      box.appendChild(foot);
    }
    state.saveEmails = function (emails) {
      state.emails = emails;
      changed();
      save.click();
    };
    function changed() {
      state.dirty = true;
      said.textContent = "";
      if (state.onChange) state.onChange();
      refresh();
    }

    function put(s, b, cls) {
      var node = el(editable ? "button" : "div", "place " + cls);
      if (editable) node.type = "button";
      node.style.left = (b.x / s.pg.width) * 100 + "%";
      node.style.bottom = (b.y / s.pg.height) * 100 + "%";
      node.style.width = (b.w / s.pg.width) * 100 + "%";
      node.style.height = Math.max((b.h / s.pg.height) * 100, 1.4) + "%";
      s.node.appendChild(node);
      return node;
    }
    function refresh() {
      var left = open();
      chips.forEach(function (chip) {
        var mine = state.places.filter(function (p) { return p.signer === chip.id; });
        var signs = mine.some(function (p) { return p.kind === "signature"; });
        chip.count.textContent = mine.length ? mine.length + (mine.length === 1 ? " place" : " places") : "no places yet";
        chip.node.className = "person" + (editable && chip.id === state.brush.signer ? " on" : "") + (signs ? "" : " lacking");
      });
      kinds.forEach(function (one) { one[0].className = "kind" + (one[1] === state.brush.kind ? " on" : ""); });
      var lacking = f.signers.filter(function (s) { return !state.places.some(function (p) { return p.signer === s.id && p.kind === "signature"; }); });
      var picked = signer(state.brush.signer);
      if (lacking.length) say.textContent = lacking.map(function (s) { return s.name; }).join(" and ") + (lacking.length === 1 ? " has" : " have") + " nowhere to sign yet." + (editable ? " Pick them, then tap a dashed box." : "");
      else if (left.length) say.textContent = left.length + (left.length === 1 ? " place on the form has" : " places on the form have") + " nobody yet." + (editable && picked ? " Tap a dashed box to give it to " + picked.name.split(" ")[0] + "." : "");
      else if (!f.signers.length) say.textContent = f.spots.length ? "These are the places found on the form. Say who signs and they can be given out." : "No places to sign were found on this form.";
      else say.textContent = editable ? "Every place on the form has someone. Tap a place to change whose it is." : "Every place on the form has someone.";
      say.className = "say" + (lacking.length ? " warn" : "");

      Object.keys(state.sheets).forEach(function (n) {
        var s = state.sheets[n];
        Array.prototype.slice.call(s.node.querySelectorAll(".place")).forEach(function (node) { node.remove(); });
        var here = state.places.filter(function (p) { return p.page === s.pg.page; }).length;
        var waiting = left.filter(function (spot) { return spot.page === s.pg.page; }).length;
        // A page with nothing on it folds away, so a long form is not a long scroll.
        var shut = state.open[n] === undefined ? !here && !waiting && !s.node.querySelector(".entries") && f.pages.length > 1 : !state.open[n];
        s.wrap.className = "page" + (shut ? " shut" : "");
        s.bar.textContent = "Page " + s.pg.page + (here || waiting ? "" : ", nothing to sign") + (waiting ? ", " + waiting + " with nobody yet" : "");
        s.bar.setAttribute("aria-expanded", String(!shut));
        if (!shut && state.editing) render(s);
      });
      f.spots.forEach(function (spot) {
        var s = state.sheets[spot.page];
        if (!s || covered(spot) || (spot.suggested && !editable)) return;
        var node = put(s, spot, "open" + (spot.suggested ? " faint" : ""));
        node.appendChild(el("span", "", KINDS[spot.kind].toLowerCase()));
        node.title = spot.label;
        if (editable) node.addEventListener("click", function (event) {
          event.stopPropagation();
          state.places.push({ signer: state.brush.signer, kind: spot.kind, page: spot.page, x: spot.x, y: spot.y, w: spot.w, h: spot.h });
          changed();
        });
      });
      state.places.forEach(function (p, i) {
        var s = state.sheets[p.page];
        if (!s) return;
        var who = signer(p.signer);
        var node = put(s, p, p.kind);
        node.style.setProperty("--ink", color(p.signer));
        node.appendChild(el("span", "", (who ? who.name + " · " : "") + (p.label || KINDS[p.kind])));
        node.title = (who ? who.name : p.signer) + ": " + KINDS[p.kind].toLowerCase();
        // A tap gives it to the person picked; a tap on their own takes it away.
        if (editable) node.addEventListener("click", function (event) {
          event.stopPropagation();
          if (p.signer === state.brush.signer) state.places.splice(i, 1);
          else state.places[i] = Object.assign({}, p, { signer: state.brush.signer });
          changed();
        });
      });
      if (save) { save.hidden = !state.dirty; save.disabled = !!state.saving || !!(f.card && state.editing && pages.querySelector(".unavailable")); }
      var review = document.getElementById("review");
      if (review) review.hidden = state.dirty;
      // The placement editor is seeded off screen for the PDF card. Its
      // empty interim height is not the widget’s height.
      if (!f.card || state.editing) size();
    }

    var failed = false;
    function render(s) {
      if (s.drawn) return;
      s.drawn = true;
      state.raster(s.pg, s.node.clientWidth || 600).then(function (canvas) {
        var blank = s.node.querySelector(".blank");
        if (blank) blank.replaceWith(canvas);
        if (f.card && state.editing) state.missing.delete(s.pg.page);
        if (s.node.classList.contains("unavailable")) {
          s.node.classList.remove("unavailable");
          refresh();
        }
        size();
      }).catch(function () {
        if (f.card) {
          // The later PDF review copies the sender's entries from here.
          // Replace only the loader, never the entries or field positions.
          if (state.editing) state.missing.add(s.pg.page);
          var blank = s.node.querySelector(".blank");
          var retry = el("button", "control", "Retry page " + s.pg.page);
          retry.type = "button";
          retry.onclick = function () {
            retry.replaceWith(blank);
            s.drawn = false;
            render(s);
          };
          blank.replaceWith(retry);
          s.node.classList.add("unavailable");
          refresh();
          return;
        }
        if (failed) return;
        failed = true;
        refresh();
        box.insertBefore(el("p", "soft hint", "The form's pages can't be drawn in this chat, so only the places show. Open the review page to see them on the form."), pages);
        size();
      });
    }
    refresh();
    return state;
  }
  var answered = false;
  function result(params) {
    var data = params && params.structuredContent;
    if (studio && studio.keep(params)) return;
    if (formState && formState.container.isConnected && formState.keep && formState.keep(data, params && params._meta)) return;
    if (formState && formState.container.isConnected && (formState.dirty ||
        (data && data.preview && data.preview.form && formState.replaced.includes(data.preview.form.proposalId)))) return;
    answered = true;
    if (params && !params.isError && data && data.preview && Array.isArray(data.preview.blocks)) {
      draw(data.preview, params._meta);
    } else {
      root.className = "document failed";
      var problem = el("p", "error", "Preview unavailable. Check the draft and try again.");
      problem.setAttribute("role", "alert");
      root.replaceChildren(letter({title:"Check the document"}, "Preview", true), problem);
      size();
    }
  }

  // While the model is still writing the call, the host may hand over its
  // arguments as they grow. Draw what is there so far: the server's own
  // drawing replaces it when the result comes. Nothing is added up here.
  function cash(cents, currency) {
    if (typeof cents !== "number" || !isFinite(cents)) return "";
    var abs = Math.abs(Math.round(cents));
    var whole = String(Math.floor(abs / 100)).replace(/\\B(?=(\\d{3})+(?!\\d))/g, ",");
    return (cents < 0 ? "-" : "") + "$" + whole + "." + String(abs % 100).padStart(2, "0") + (currency && currency !== "CAD" && currency !== "USD" ? " " + currency : "");
  }
  function str(value) { return typeof value === "string" ? value : ""; }
  function sketchPart(part, currency) {
    if (!part || typeof part !== "object") return null;
    var kind = part.kind;
    if (kind === "heading" || kind === "text" || kind === "notice") return str(part.text) ? { kind: kind, text: part.text } : null;
    if (kind === "ladder" && Array.isArray(part.rungs)) {
      return {
        kind: "lines",
        title: str(part.title) || "Cancelling",
        items: part.rungs.filter(function (rung) { return rung && typeof rung.before === "number" && typeof rung.percent === "number"; }).sort(function (a, b) { return b.before - a.before; }).map(function (rung) {
          return { text: rung.before === 0 ? "Closer to the date" : rung.before + "+ days before", amount: rung.percent === 100 ? "Full refund" : rung.percent === 0 ? "No refund" : rung.percent + "% back", tags: [] };
        }),
      };
    }
    if (kind === "term" && typeof part.months === "number") return { kind: "notice", text: (str(part.title) || "Term") + ": " + part.months + (part.months === 1 ? " month" : " months") + (part.renews ? (part.renewMonths || part.months) === 1 ? ", then month to month" : ", renewing" : "") + (typeof part.noticeDays === "number" ? ", " + part.noticeDays + " days' notice" : "") };
    if (kind === "lines" || kind === "schedule") {
      var rows = (Array.isArray(part.items) ? part.items : Array.isArray(part.steps) ? part.steps : []).filter(function (row) { return row && typeof row === "object" && str(row.text); });
      return {
        kind: "lines",
        title: str(part.title) || (kind === "schedule" ? "Schedule" : ""),
        items: rows.map(function (row) {
          var amount = kind === "lines"
            ? (typeof row.unitCents === "number" ? (typeof row.qty === "number" && (row.qty !== 1 || row.unit) ? row.qty + (row.unit ? " " + row.unit : "") + " at " : "") + cash(row.unitCents, currency) : "")
            : typeof row.cents === "number" ? cash(row.cents, currency) : typeof row.percent === "number" ? (row.percent / 100) + "%" : row.rest ? "the rest" : "";
          if (row.every === "month") amount += amount ? " each month" : "each month";
          var tags = [];
          if (row.kind === "optional") tags.push("Optional");
          if (row.kind === "choice") tags.push("One of " + str(row.group));
          return { text: row.text, amount: amount, tags: tags };
        }),
      };
    }
    if (kind === "choice") return str(part.ask) ? { kind: "ask", label: "The client picks", text: part.ask, options: (Array.isArray(part.options) ? part.options : []).map(function (o) { return o && str(o.text); }).filter(Boolean) } : null;
    if (kind === "field") return str(part.ask) ? { kind: "ask", label: "The client fills in", text: part.ask } : null;
    if (kind === "acknowledge") return str(part.text) ? { kind: "ask", label: "The client must tick", text: part.text } : null;
    return null;
  }
  function said(value) {
    if (value === null) return "nothing";
    if (typeof value === "string") return "\u201c" + (value.length > 60 ? value.slice(0, 59) + "\u2026" : value) + "\u201d";
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return "a new value";
  }
  function sketch(args) {
    var doc = args && typeof args.document === "object" && args.document ? args.document : null;
    var fields = doc || (args && typeof args.fields === "object" && args.fields) || {};
    var currency = str(fields.currency);
    var blocks = [];
    if (doc && Array.isArray(doc.parts)) doc.parts.forEach(function (part) { var block = sketchPart(part, currency); if (block) blocks.push(block); });
    var moves = args && Array.isArray(args.moves) ? args.moves : [];
    var changes = [];
    moves.forEach(function (move) {
      if (!move || typeof move !== "object") return;
      if (move.op === "add_part") { var block = sketchPart(move.part, currency); if (block) blocks.push(block); }
      else if (move.op === "add_line" && move.line && str(move.line.text)) blocks.push({ kind: "lines", title: "Adding to " + str(move.to), items: [sketchPart({ kind: "lines", items: [move.line] }, currency).items[0] || { text: move.line.text, amount: "", tags: [] }] });
      else if (move.op === "set" && str(move.id) && move.fields && typeof move.fields === "object")
        Object.keys(move.fields).forEach(function (key) {
          var value = move.fields[key];
          var name = { unitCents: "price", cents: "amount", percent: "share", qty: "quantity", text: "wording", ask: "question", on: "starts on", title: "title" }[key] || key;
          var shown = (key === "unitCents" || key === "cents") && typeof value === "number" ? cash(value, currency) : key === "percent" && typeof value === "number" ? value / 100 + "%" : said(value);
          changes.push(move.id + ": " + name + " to " + shown);
        });
      else if (move.op === "remove" && str(move.id)) changes.push("Taking out " + move.id);
      else if (move.op === "move" && str(move.id)) changes.push("Moving " + move.id + (str(move.after) ? " after " + move.after : str(move.before) ? " before " + move.before : ""));
      else if (move.op === "set_doc" && move.fields && typeof move.fields === "object")
        Object.keys(move.fields).forEach(function (key) {
          var value = move.fields[key];
          changes.push("The " + key + (value && typeof value === "object" && str(value.name) ? " is " + value.name : typeof value === "string" ? " is " + said(value) : " is set"));
        });
    });
    var editing = Boolean(args && args.draftId);
    if (!blocks.length && !changes.length && !str(fields.title)) return null;
    var to = fields.to && typeof fields.to === "object" ? str(fields.to.name) : "";
    return {
      status: editing ? "Editing the live agreement\u2026" : "Writing\u2026",
      writing: true,
      drafting: !doc,
      from: fields.from && typeof fields.from === "object" ? str(fields.from.name) : "",
      title: str(fields.title) || (editing ? "Changes on the way" : "A new agreement"),
      sub: to ? "for " + to : "",
      changes: changes,
      blocks: blocks,
      footer: "Adding it up once it\u2019s written.",
    };
  }
  var queued = null;
  function partial(params) {
    if (answered) return;
    var args = params && params.arguments;
    if (!args || typeof args !== "object") return;
    var next = sketch(args);
    if (!next) return;
    // At most one drawing a frame, however fast the words come.
    var first = !queued;
    queued = next;
    if (first) (window.requestAnimationFrame || setTimeout)(function () { var p = queued; queued = null; if (!answered) draw(p); });
  }
  var last = "", nativeHeight = 0, awaitingReceipt;
  // A cached proposal often turns into a shorter receipt as soon as the host
  // replies. Give a fast read one chance to settle before sizing the iframe.
  // Never make the first height depend on the host replying or showing us.
  function checkOnMount(work) {
    if (last || nativeHeight) return work();
    function release() {
      clearTimeout(timer);
      if (awaitingReceipt !== release) return;
      awaitingReceipt = null;
      size();
    }
    awaitingReceipt = release;
    var timer = setTimeout(release, 200);
    work().then(release, release);
  }
  var ready = false;
  // Layout may change several times in a single tool result. Send only the settled size.
  var sizing = false;
  function size() {
    // The host may keep an iframe hidden until it receives the initial height.
    // Animation frames can be suspended while it waits.
    if (!last && !nativeHeight) return reportSize();
    if (sizing) return;
    sizing = true;
    (window.requestAnimationFrame || setTimeout)(function () {
      sizing = false;
      reportSize();
    });
  }
  function reportSize() {
    if (awaitingReceipt) return;
    if (beside()) { last = ""; return; }
    // Skip the temporary "Waiting" line, including when the host remounts a card.
    if (!answered && !root.classList.contains("writing")) return;
    var box = document.documentElement.getBoundingClientRect();
    var width = Math.ceil(box.width);
    var height = Math.ceil(document.body.getBoundingClientRect().height);
    if (!height) return;
    // A native-only host can deliver a result without replying to ui/initialize.
    if (!ready) {
      if (height && height !== nativeHeight && window.openai && typeof window.openai.notifyIntrinsicHeight === "function") {
        nativeHeight = height;
        try { window.openai.notifyIntrinsicHeight(height); } catch (_) {}
      }
      return;
    }
    if (width + "x" + height === last) return;
    last = width + "x" + height;
    post({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { width: width, height: height } });
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === "ui/notifications/tool-result") result(message.params);
    else if (message.method === "ui/notifications/tool-input-partial" || message.method === "ui/notifications/tool-input") partial(message.params);
    else if (message.method === "ui/notifications/host-context-changed") context(message.params);
    else if (message.method === "ui/resource-teardown" && message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} });
    else if (message.method === "ping" && message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} });
    else if (message.id !== undefined && message.method === undefined && pending[message.id]) {
      var done = pending[message.id];
      delete pending[message.id];
      done(message);
    }
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(size).observe(document.body);
  // A host that fills window.openai hands the result over without the bridge.
  var given = window.openai && window.openai.toolOutput;
  if (given && given.preview) result({ structuredContent: given, _meta: window.openai.toolResponseMetadata });
  else if (window.openai && window.openai.toolInput) partial({ arguments: window.openai.toolInput });
  if (window.openai && window.openai.displayMode) display(window.openai.displayMode);
  window.addEventListener("openai:set_globals", function () {
    if (window.openai && window.openai.displayMode) display(window.openai.displayMode);
    var now = window.openai && window.openai.toolOutput;
    if (now && now.preview) result({ structuredContent: now, _meta: window.openai.toolResponseMetadata });
    else if (window.openai && window.openai.toolInput) partial({ arguments: window.openai.toolInput });
  });
  request("ui/initialize", { appInfo: { name: "YesDoc preview", version: "0.1.0" }, appCapabilities: ${CARD_CAPABILITIES}, protocolVersion: "2026-01-26" }).then(function (reply) {
    if (reply.result) {
      capabilities = reply.result.hostCapabilities || {};
      context(reply.result.hostContext);
    }
    post({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    ready = true;
    size();
  });
})();
`;

export const PREVIEW_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YesDoc preview</title>
<style>${STYLE}${FORM_CARD_STYLE}${DRAFT_STYLE}${DRAFT_TRIAL_STYLE}${CARD_STYLE}${HOST_STYLE}</style>
</head>
<body>
<main id="root"><p class="soft">Waiting for the document.</p></main>
${CARD_ART}
<template id="listing-art">${HOUSE}</template>
<script>${SCRIPT.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;

// A chat keeps the page it fetched for an address, so the address carries a
// mark of the page's contents: when the page changes, hosts fetch it again.
export const PREVIEW_URI = `ui://yesdoc/preview-${cardMark(PREVIEW_HTML)}.html`;

/** Any address this page was ever served at. */
export const isPreviewUri = (uri: unknown) => typeof uri === "string" && /^ui:\/\/yesdoc\/preview(-[0-9a-f]{10})?\.html$/.test(uri);
