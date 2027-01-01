// The sender's desk, drawn in the chat: everything they have out, what needs
// them first, and a receipt for each thing their assistant did on their word.
//
// One page draws both. The list never acts by itself: a row says what the
// person wants in the chat ("Show me ..."), so the assistant opens the
// agreement's own card there. The single exception is the reminder email, which
// the person presses twice.
//
// What it draws travels in the result's `_meta`, which chats hand to the card
// and keep from the model, so a long list costs the conversation nothing.
//
// Everything a sender or client wrote is set as text, never as markup.

import type { BrandLook } from "@yesdoc/core";

import { cardMark } from "./card-frame.ts";
import { CARD_CAPABILITIES, HOST_SCRIPT, HOST_STYLE } from "./card-host.ts";
import { CARD_ART, CARD_STYLE, LETTER_SCRIPT } from "./document-card.ts";

export const DESK_CARD = "yesdoc/card";

/** needs: waits on this person. wait: waits on someone else. done: signed. off: withdrawn or expired. */
export type DeskTone = "needs" | "wait" | "done" | "off";

export type DeskRow = {
  title: string;
  /** Who it is with. */
  who?: string;
  /** Where it stands, in a few words. */
  state: string;
  tone: DeskTone;
  /** When it last moved. The card says it in the reader's own time. */
  at?: string;
  amount?: string;
  /** The day it is about (YYYY-MM-DD), drawn as a calendar leaf in place of the sheet. */
  day?: string;
  /** What pressing the row says in the chat. */
  say?: string;
  /** What the assistant is told with it, so it opens the right one. */
  about?: string;
  /** Where the row goes when the chat can't be written to. */
  url?: string;
  /** The label at the end of a row that needs the person. */
  verb?: string;
  /** Signers who can be emailed again now. */
  remind?: { documentId: string; rev: number; signerIds: string[]; who: string };
};

export type DeskCard =
  | {
      kind: "list";
      title: string;
      /** A line under the title, in place of how many need the person. */
      sub?: string;
      rows: DeskRow[];
      /** Shown when there is nothing. */
      empty: { line: string; say?: string; verb?: string };
      /** Asked again by Refresh. */
      again?: { tool: "inbox" | "list_documents" | "coming_up"; args: Record<string, unknown> };
      /** Only the sender’s general lists can switch between status and dates. */
      other?: { tool: "list_documents" | "coming_up"; args: Record<string, unknown> };
      /** There are more than were read. */
      more?: boolean;
      /** Words for the tabs. Without them the rows are one plain list. */
      tabs?: true;
      at?: string;
    }
  | {
      kind: "done";
      /** e.g. "Sent". */
      stage: string;
      tone: "good" | "warn" | "off";
      title: string;
      from?: string;
      who?: string;
      look?: BrandLook;
      /** What happened, in one sentence. */
      line?: string;
      facts?: { label: string; value: string; strong?: true }[];
      /** What still needs a person. */
      warn?: string;
      act?: { label: string; url?: string; say?: string; about?: string };
    };

/** What the card is told that the assistant need not read. */
export const deskMeta = (card: DeskCard) => ({ [DESK_CARD]: card });

const STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; font: 14px/1.45 var(--font-sans, system-ui, sans-serif); overflow-wrap: anywhere; }
button { font: inherit; color: inherit; border: 0; background: none; cursor: pointer; }
h1, p { margin: 0; }
[hidden] { display: none !important; }
#root.document { min-height: 0; }
html.beside #root.document { border-radius: 0; box-shadow: none; min-height: 100vh; }
.desk-head { display: flex; align-items: center; gap: 8px; padding: 13px 20px 11px; }
.desk-heading { flex: 1; min-width: 0; }
.desk-swap { font-size: 13px; font-weight: 580; padding: 6px 10px; min-height: 36px; border-radius: 99px; background: var(--color-background-tertiary); }
.desk-swap:hover { box-shadow: inset 0 0 0 1px var(--rule); }
.desk-swap:disabled { color: var(--muted); cursor: default; }
.desk-head h1 { font-size: 19px; line-height: 1.2; letter-spacing: -.035em; font-weight: 680; }
.desk-head p { color: var(--muted); font-size: 13px; }
.desk-tabs { display: flex; flex-wrap: wrap; gap: 4px; padding: 0 16px 10px; }
.desk-tabs button { min-height: 32px; padding: 4px 11px; border-radius: 99px; font-size: 13px; font-weight: 550; color: var(--muted); }
.desk-tabs button[aria-pressed=true] { background: var(--color-background-tertiary); color: var(--text); }
.desk-tabs .n { font-variant-numeric: tabular-nums; font-weight: 450; margin-left: 3px; }
.desk-rows { list-style: none; margin: 0; padding: 0; }
.desk-rows li { display: flex; align-items: stretch; border-top: 1px solid var(--rule); }
.desk-row { flex: 1; min-width: 0; min-height: 58px; display: grid; grid-template-columns: 26px minmax(0, 1fr) auto; align-items: center; gap: 0 12px; text-align: left; padding: 9px 20px; }
.desk-row:hover { background: var(--color-background-tertiary); }
.desk-row > svg { width: 26px; height: 32px; display: block; }
.desk-row:has(.leaf) { grid-template-columns: 34px minmax(0, 1fr) auto; }
.leaf { border: 1px solid var(--rule); border-radius: 7px; overflow: hidden; text-align: center; line-height: 1.15; }
.leaf span { display: block; font-size: 10.500px; font-weight: 600; color: var(--muted); background: var(--color-background-tertiary); padding: 1px 0; }
.leaf b { display: block; font-size: 15px; font-weight: 640; padding: 2px 0; font-variant-numeric: tabular-nums; }
li.needs .leaf span { background: #ffe360; color: #1b1a12; }
.desk-row strong { display: block; font-weight: 620; letter-spacing: -.012em; line-height: 1.3; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.desk-row .sub { color: var(--muted); font-size: 13px; }
.desk-row .end { text-align: right; font-size: 13px; color: var(--muted); white-space: nowrap; }
.desk-row .end b { display: block; color: var(--text); font-weight: 580; font-variant-numeric: tabular-nums; font-size: 14px; }
.desk-row .verb { display: inline-block; background: #ffe360; color: #1b1a12; font-weight: 620; border-radius: 99px; padding: 5px 12px; }
.off strong, .off b { color: var(--muted) !important; font-weight: 550 !important; }
.sheet-paper { fill: light-dark(#fff, #313238); stroke: light-dark(#c9cac8, #63646b); }
.sheet-print { stroke: light-dark(#d3d3cf, #5c5d63); stroke-width: 1.6; stroke-linecap: round; }
.sheet-line { stroke: light-dark(#a9aaa7, #7d7e85); stroke-width: 1.2; }
.sheet-ink { stroke: light-dark(#2433a0, #a9b3f5); stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; fill: none; }
.sheet-tab { fill: #ffde46; }
.off svg { opacity: .55; }
.nudge { flex: none; max-width: 46%; overflow-wrap: anywhere; align-self: center; margin-right: 14px; min-height: 36px; padding: 6px 12px; border-radius: 99px; font-size: 13px; font-weight: 580; box-shadow: inset 0 0 0 1px var(--rule); }
.nudge:hover { background: var(--color-background-tertiary); }
.nudge.sure { background: #ffe360; color: #1b1a12; box-shadow: none; }
.nudge:disabled { box-shadow: none; background: none; color: var(--muted); cursor: default; padding-inline: 4px; }
.desk-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 20px; min-height: 52px; border-top: 1px solid var(--rule); color: var(--muted); font-size: 13px; }
.desk-foot button { min-height: 36px; font-weight: 580; color: var(--text); padding: 4px 0; }
.desk-foot button:hover { text-decoration: underline; }
.desk-empty { padding: 4px 20px 20px; color: var(--muted); }
.desk-empty button, .done-foot button { display: inline-flex; align-items: center; min-height: 40px; padding: 8px 16px; border-radius: 99px; background: #ffe360; color: #1b1a12; font-weight: 620; font-size: 13px; }
.desk-empty button { margin-top: 12px; }
.done-line { padding: 13px 20px 0; font-size: 15px; }
.done-facts { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 18px; margin: 0; padding: 13px 20px 15px; font-size: 14px; }
.done-facts dt { color: var(--muted); }
.done-facts dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
.done-facts .strong { font-size: 19px; font-weight: 680; letter-spacing: -.03em; line-height: 1.2; }
.done-warn { margin: 0 20px 14px; padding: 9px 13px; border-radius: 10px; background: light-dark(#fff4d6, #3a3222); font-size: 13px; }
.done-foot { display: flex; justify-content: flex-end; border-top: 1px solid var(--rule); padding: 9px 20px; }
.document .letter-state.good { color: light-dark(#11633e, #92dfb9); background: light-dark(#e6f4ec, #203a2d); }
.document .letter-state.warn { color: light-dark(#7a5200, #ffd98a); background: light-dark(#fff1cc, #40351d); }
.desk-note { padding: 16px 20px; color: var(--muted); }
.ghost { border-top: 1px solid var(--rule); height: 58px; padding: 14px 20px; }
.ghost::before { content: ""; display: block; height: 12px; width: 46%; border-radius: 6px; background: var(--color-background-tertiary); }
.ghost::after { content: ""; display: block; height: 10px; width: 28%; margin-top: 8px; border-radius: 6px; background: var(--color-background-tertiary); }
button:focus-visible { outline: 2px solid light-dark(#2459ae, #8abaff); outline-offset: -2px; }
@media (max-width: 480px) {
  .desk-head, .desk-foot, .desk-row, .desk-empty, .done-line, .done-facts, .done-foot { padding-inline: 14px; }
  .desk-tabs { padding-inline: 8px; }
  .desk-tabs button { padding-inline: 9px; min-height: 36px; }
  .desk-row { gap: 0 10px; }
  .done-warn { margin-inline: 14px; }
  .nudge { min-height: 40px; }
}
@media (prefers-reduced-motion: no-preference) {
  .sheet-ink.fresh { stroke-dasharray: 40; animation: ink .7s ease-out both; }
  @keyframes ink { from { stroke-dashoffset: 40; } to { stroke-dashoffset: 0; } }
}
`;

const SCRIPT = String.raw`
(function () {
  var root = document.getElementById("root");
  var pending = {}, nextId = 1;
  var INLINE = 5;
  function post(message) { window.parent.postMessage(message, "*"); }
  function request(method, params) {
    var id = nextId++;
    return new Promise(function (resolve, reject) {
      var timer = method === "ui/initialize" ? 0 : setTimeout(function () { delete pending[id]; reject(new Error("No reply from the host")); }, 30000);
      function finish(reply) { clearTimeout(timer); resolve(reply); }
      if (method === "tools/call" && window.openai && typeof window.openai.callTool === "function") {
        Promise.resolve().then(function () { return window.openai.callTool(params.name, params.arguments); })
          .then(function (result) { finish({ result: result }); }, function () { finish({ error: true }); });
        return;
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
  function press(cls, text, fn) {
    var b = el("button", cls, text);
    b.type = "button";
    b.addEventListener("click", fn);
    return b;
  }
  ${HOST_SCRIPT}
  ${LETTER_SCRIPT}
  // "2 h ago", then the day. The exact time is on hover.
  function when(iso) {
    var at = new Date(iso);
    if (isNaN(at)) return null;
    var min = Math.round((Date.now() - at) / 60000);
    var far = { month: "short", day: "numeric" };
    if (at.getFullYear() !== new Date().getFullYear()) far.year = "numeric";
    var text = min < 1 ? "just now" : min < 60 ? min + " min ago" : min < 1440 ? Math.round(min / 60) + " h ago"
      : min < 10080 ? Math.round(min / 1440) + " d ago" : at.toLocaleDateString(undefined, far);
    var node = el("time", "", text);
    node.dateTime = iso;
    node.title = at.toLocaleString();
    return node;
  }
  // The agreement as a small sheet: ink on its line once signed, a tab on it when it needs the person.
  function sheet(tone) {
    var ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 26 32");
    svg.setAttribute("aria-hidden", "true");
    function path(d, cls) {
      var p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      p.setAttribute("class", cls);
      svg.appendChild(p);
    }
    path("M3.5 1.5h19a2 2 0 0 1 2 2v25a2 2 0 0 1-2 2h-19a2 2 0 0 1-2-2v-25a2 2 0 0 1 2-2Z", "sheet-paper");
    if (tone === "needs") path("M17 1.5h5.500a2 2 0 0 1 2 2V11l-3.700-2.700L17 11Z", "sheet-tab");
    path("M6 8h7M6 12.500h" + (tone === "needs" ? 9 : 14) + "M6 17h11", "sheet-print");
    path("M6 25.500h14", "sheet-line");
    if (tone === "done") path("M6.500 24c2-5 4-5 3-1.500-.8 2.600 1.500 1.300 2.700-.8.600 2.600 2 1.800 3.100.2.900 1.500 2.300 1 3.700.3", "sheet-ink");
    return svg;
  }

  // The day as a calendar leaf. A date has no time zone, so it is read as written.
  function leaf(day) {
    var at = new Date(day + "T12:00:00"), node = el("span", "leaf");
    node.append(el("span", "", at.toLocaleDateString(undefined, { month: "short" })), el("b", "", at.getDate()));
    node.title = at.toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    return node;
  }

  var card = null, delivered = "", tab = "", all = false, busy = false, note = "", reminded = {}, back = null;
  function sending() { return Object.values(reminded).indexOf("Sending…") !== -1; }
  function matches(row) { return !tab || row.tone === tab; }
  function go(row) {
    if (busy) return;
    if (!row.say) return openUrl(row.url);
    busy = true;
    var source = card;
    sayInChat(row.say, row.about).then(function () { if (card === source) { busy = false; paint(); } }, function () {
      if (card !== source) return;
      busy = false;
      if (row.url) { paint(); return openUrl(row.url); }
      note = "Ask in the chat: " + row.say;
      paint();
    });
  }
  // Two presses: the first says who gets the email, the second sends it.
  function nudge(row) {
    var r = row.remind, key = r.documentId + ":" + r.rev, was = reminded[key];
    var b = press("nudge" + (was === "sure" ? " sure" : ""), was === "sure" ? "Email " + r.who + "?" : was || "Remind", function () {
      if (busy) return;
      if (was === "Refresh list") return refresh();
      if (reminded[key] !== "sure") { reminded[key] = "sure"; return paint(key); }
      var attempts = reminded;
      attempts[key] = "Sending…";
      paint();
      request("tools/call", { name: "send_reminder", arguments: { documentId: r.documentId, revision: r.rev, signerIds: r.signerIds, confirmed: true } }).then(function (reply) {
        var out = reply && !reply.error && reply.result, data = out && out.structuredContent;
        // A reservation isn't a delivery receipt. Only claim success when
        // the server actually confirms it, including after a lost reply.
        if (attempts === reminded && data && data.code === "changed") note = "Signers changed. Nothing sent.";
        if (attempts === reminded && data && data.code === "delivery_failed") note = "Check delivery. Nothing sent.";
        attempts[key] = data && !out.isError && data.reminded === true ? "Reminded"
          : data && (data.code === "changed" || data.code === "delivery_failed") ? "Refresh list"
          : data && data.code === "too_soon" ? "Recent attempt"
          : data && out.isError && data.reminded === false ? "Not sent" : "Unconfirmed";
      }, function () { attempts[key] = "Unconfirmed"; }).then(function () { if (attempts === reminded) paint(); });
    });
    b.dataset.key = key;
    b.disabled = busy || Boolean(was && was !== "sure" && was !== "Refresh list");
    if (!was) b.setAttribute("aria-label", "Remind " + r.who + " about " + row.title);
    return b;
  }
  function drawRow(row) {
    var li = el("li", row.tone);
    var open = press("desk-row", null, function () { go(row); });
    if (!row.say && !row.url) open.disabled = true;
    open.appendChild(row.day ? leaf(row.day) : sheet(row.tone));
    var what = el("span");
    what.append(el("strong", "", row.title), el("span", "sub", [row.who, row.state].filter(Boolean).join(" · ")));
    var end = el("span", "end");
    if (row.tone === "needs" && row.verb) end.appendChild(el("span", "verb", row.verb));
    else if (!row.remind) {
      if (row.amount) end.appendChild(el("b", "", row.amount));
      var at = row.at && when(row.at);
      if (at) end.appendChild(at);
    } else if (row.amount) end.appendChild(el("b", "", row.amount));
    open.append(what, end);
    li.appendChild(open);
    if (row.remind) li.appendChild(nudge(row));
    return li;
  }
  function refresh(switchView) {
    if (busy || sending() || !card.again) return;
    var swap = switchView === true, source = card;
    var target = swap ? (back ? back.again : card.other) : card.again;
    if (!target || (target.tool !== "list_documents" && target.tool !== "coming_up" && !(target.tool === "inbox" && !swap))) return;
    var focus = swap ? "swap" : "refresh";
    var failure = swap ? "Couldn’t switch views. Try again or ask in chat." : "Couldn’t refresh. Last view shown.";
    busy = true;
    note = "Checking…";
    paint();
    request("tools/call", { name: target.tool, arguments: target.args }).then(function (reply) {
      if (card !== source) return;
      var out = reply && !reply.error && reply.result;
      var next = out && !out.isError && cardOf(out._meta);
      busy = false;
      if (next && next.kind === "list" && contentKey(next.again) === contentKey(target)) {
        if (swap) {
          // Remember only the query and display preference, never results or approval.
          var previous = { again: source.again, tab: tab, all: all };
          tab = back ? back.tab : ""; all = back ? back.all : false;
          back = previous;
        }
        note = ""; card = next; reminded = {};
      } else note = failure;
      paint(focus);
    }, function () {
      if (card !== source) return;
      busy = false; note = failure; paint(focus);
    });
  }
  function drawList() {
    var rows = card.rows, count = { needs: 0, wait: 0, done: 0, off: 0 };
    rows.forEach(function (row) { count[row.tone]++; });
    var head = el("header", "desk-head");
    var heading = el("div", "desk-heading");
    heading.appendChild(el("h1", "", card.title));
    var parts = [];
    if (card.sub) parts.push(card.sub);
    else if (count.needs) parts.push(count.needs + " to review");
    if (parts.length) heading.appendChild(el("p", "", parts.join(" · ")));
    head.appendChild(heading);
    if (card.other && card.again) {
      var swap = press("desk-swap", card.other.tool === "coming_up" ? "Coming up →" : "← Agreements", function () { refresh(true); });
      swap.dataset.key = "swap";
      swap.disabled = busy || sending();
      head.appendChild(swap);
    }
    root.appendChild(head);
    if (!rows.length) {
      var none = el("div", "desk-empty");
      none.appendChild(el("p", "", card.empty.line));
      if (card.empty.say) none.appendChild(press("", card.empty.verb, function () { go(card.empty); }));
      root.appendChild(none);
      if (!card.again) return;
    }
    // A refresh can remove the active category or all of the tabs.
    if (!card.tabs || rows.length <= INLINE || !count[tab]) tab = "";
    if (card.tabs && rows.length > INLINE) {
      var tabs = el("div", "desk-tabs");
      tabs.setAttribute("role", "group");
      tabs.setAttribute("aria-label", "Show");
      [["", card.more ? "This page" : "All", rows.length], ["needs", "Needs you", count.needs], ["wait", "Waiting", count.wait], ["done", "Signed", count.done], ["off", "Closed", count.off]].forEach(function (one) {
        if (one[0] && !one[2]) return;
        var b = press("", one[1], function () { tab = one[0]; paint(); });
        b.appendChild(el("span", "n", one[2]));
        b.setAttribute("aria-pressed", String(tab === one[0]));
        tabs.appendChild(b);
      });
      root.appendChild(tabs);
    }
    var mine = rows.filter(matches), open = all || beside() || mine.length <= INLINE + 1;
    var list = el("ul", "desk-rows");
    (open ? mine : mine.slice(0, INLINE)).forEach(function (row) { list.appendChild(drawRow(row)); });
    if (mine.length) root.appendChild(list);
    var foot = el("div", "desk-foot");
    var left = el("span");
    left.setAttribute("role", "status");
    if (note) left.textContent = note;
    else if (card.more && open) left.textContent = "Ask in the chat for older ones.";
    else if (card.at && !isNaN(new Date(card.at))) {
      var asOf = new Date(card.at), clock = { hour: "numeric", minute: "2-digit" };
      if (asOf.toDateString() !== new Date().toDateString()) Object.assign(clock, { month: "short", day: "numeric" });
      left.textContent = "As of " + asOf.toLocaleString(undefined, clock);
    }
    foot.appendChild(left);
    if (!open) foot.appendChild(press("", (card.more ? "Show " : "Show all ") + mine.length, function () {
      if (!roomy()) { all = true; return paint(); }
      widen().then(function (wide) { if (!wide) all = true; paint(); });
    }));
    else if (card.again) {
      var check = press("", "Refresh", refresh);
      check.dataset.key = "refresh";
      check.disabled = busy || sending();
      foot.appendChild(check);
    }
    if (left.textContent || foot.children.length > 1) root.appendChild(foot);
  }
  function drawDone() {
    var head = letter({ look: card.look, from: card.from, title: card.title }, card.stage, false, null, card.who);
    head.querySelector(".letter-state").classList.add(card.tone);
    root.appendChild(head);
    var body = el("div", "sheet-body");
    body.style.padding = "0";
    if (card.line) body.appendChild(el("p", "done-line", card.line));
    if (card.facts && card.facts.length) {
      var facts = el("dl", "done-facts");
      card.facts.forEach(function (fact) { facts.append(el("dt", "", fact.label), el("dd", fact.strong ? "strong" : "", fact.value)); });
      body.appendChild(facts);
    } else if (card.line && !card.warn) body.lastChild.style.paddingBottom = "14px";
    if (card.warn) {
      var warn = el("p", "done-warn", card.warn);
      if (!card.facts || !card.facts.length) warn.style.marginTop = "12px";
      body.appendChild(warn);
    }
    if (body.firstChild) root.appendChild(body);
    if (note) root.appendChild(el("p", "desk-note", note));
    if (card.act) {
      var foot = el("div", "done-foot");
      foot.appendChild(press("", card.act.label, function () { go(card.act); }));
      root.appendChild(foot);
    }
  }
  function paint(focus) {
    if (!card) return;
    // A redraw keeps the keyboard where it was.
    var held = document.activeElement && root.contains(document.activeElement) ? Array.prototype.indexOf.call(root.querySelectorAll("button"), document.activeElement) : -1;
    root.className = "document";
    root.textContent = "";
    if (card.kind === "list") drawList(); else drawDone();
    var next = focus ? root.querySelector('[data-key="' + focus + '"]') : held >= 0 ? root.querySelectorAll("button")[held] : null;
    if (next) next.focus({ preventScroll: true });
    size();
  }
  function ghosts() {
    if (card) return;
    root.className = "document";
    root.setAttribute("aria-busy", "true");
    root.replaceChildren(el("div", "ghost"), el("div", "ghost"), el("div", "ghost"));
    size();
  }
  function cardOf(meta) {
    var c = meta && meta["${DESK_CARD}"];
    return c && ((c.kind === "list" && Array.isArray(c.rows)) || c.kind === "done") ? c : null;
  }
  function result(params) {
    var next = params && cardOf(params._meta);
    root.removeAttribute("aria-busy");
    if (next) {
      // Hosts deliver the same result again on layout changes. Keep the tab and the press in progress.
      var key = contentKey(next);
      if (key === delivered || (card && contentKey(card) === key)) return;
      // A replay of the initial result must not undo an in-card refresh.
      delivered = key;
      card = next;
      busy = all = false;
      tab = ""; note = ""; reminded = {}; back = null;
      return paint();
    }
    if (card) return;
    root.className = "document";
    root.replaceChildren(el("p", "desk-note", params && params.isError ? "That didn’t go through. The chat says why." : "Done. The details are in the chat."));
    size();
  }
  var last = "", ready = false, nativeHeight = 0;
  // Give an immediate result one turn to replace the skeleton. A slow
  // host still gets a height even when animation frames are suspended.
  var loading = true;
  setTimeout(function () { loading = false; if (!card) size(); }, 180);
  function size() {
    if (loading && root.hasAttribute("aria-busy")) return;
    var width = Math.ceil(document.documentElement.getBoundingClientRect().width);
    var height = Math.ceil(document.body.getBoundingClientRect().height);
    if (!ready) {
      if (height && height !== nativeHeight && window.openai && typeof window.openai.notifyIntrinsicHeight === "function") {
        nativeHeight = height;
        try { window.openai.notifyIntrinsicHeight(height); } catch (_) {}
      }
      return;
    }
    if (beside() || width + "x" + height === last) return;
    last = width + "x" + height;
    post({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { width: width, height: height } });
  }
  host.changed = function () { last = ""; all = false; paint(); };
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === "ui/notifications/tool-result") result(message.params);
    else if (message.method === "ui/notifications/tool-input" || message.method === "ui/notifications/tool-input-partial") ghosts();
    else if (message.method === "ui/notifications/host-context-changed") context(message.params);
    else if ((message.method === "ui/resource-teardown" || message.method === "ping") && message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} });
    else if (message.id !== undefined && message.method === undefined && pending[message.id]) {
      var done = pending[message.id];
      delete pending[message.id];
      done(message);
    }
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(size).observe(document.body);
  function native() {
    var o = window.openai;
    if (!o) return;
    if (o.displayMode) display(o.displayMode);
    if (o.toolOutput || o.toolResponseMetadata) result({ structuredContent: o.toolOutput, _meta: o.toolResponseMetadata });
  }
  native();
  window.addEventListener("openai:set_globals", native);
  request("ui/initialize", { appInfo: { name: "YesDoc desk", version: "0.1.0" }, appCapabilities: ${CARD_CAPABILITIES}, protocolVersion: "2026-01-26" }).then(function (reply) {
    if (reply.result) context(reply.result.hostContext);
    post({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} });
    ready = true;
    size();
  });
})();
`;

export const DESK_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>YesDoc desk</title>
<style>${CARD_STYLE}${STYLE}${HOST_STYLE}</style>
</head>
<body>
<main id="root" class="document" aria-busy="true"><div class="ghost"></div><div class="ghost"></div><div class="ghost"></div></main>
${CARD_ART}
<script>${SCRIPT.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;

export const DESK_URI = `ui://yesdoc/desk-${cardMark(DESK_HTML)}.html`;

/** Any address this page was ever served at. */
export const isDeskUri = (uri: unknown) => typeof uri === "string" && /^ui:\/\/yesdoc\/desk(-[0-9a-f]{10})?\.html$/.test(uri);
