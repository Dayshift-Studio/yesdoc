// The preview an assistant's chat draws for a document: one self-contained
// HTML page, served by the connector as an MCP Apps resource
// (text/html;profile=mcp-app). The host shows it in a sandboxed frame and
// hands it the tool result over postMessage.
//
// The page is dumb on purpose. The server has already worked out every
// amount and sentence (`Preview` below); the page only lays them out, and
// writes them with textContent, never as HTML.

import { createHash } from "node:crypto";

/** What the page draws. Every string is ready to show. */
export type Preview = {
  title: string;
  from: string;
  /** "for Sam Rivera · 2026-12-01 · signed by Sam Rivera" */
  sub: string;
  /** Where it stands, e.g. "Not sent. A person at the business reviews it and presses Send." */
  status?: string;
  /** What would change from the document in force, in sentences. */
  changes?: string[];
  blocks: ((
    | { kind: "heading" | "text" | "notice"; text: string }
    | { kind: "lines"; title?: string; items: { text: string; amount: string; tags: string[] }[] }
    | { kind: "ask"; label: string; text: string; options?: string[] }
  ) & { /** "Shown only if …", for a part with a "when". */ when?: string })[];
  totals?: { label: string; value: string; total?: boolean }[];
  footer: string;
  /** Where a person reviews and sends it. */
  reviewUrl?: string;
};

export const PREVIEW_MIME = "text/html;profile=mcp-app";

const STYLE = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; font: 14px/1.5 var(--font-sans, system-ui, sans-serif); color: var(--color-text-primary, light-dark(#16203a, #ecebe6)); background: var(--color-background-primary, light-dark(#fffdf8, #1c1c1c)); }
.soft { color: var(--color-text-secondary, light-dark(#646a7a, #a5a49e)); }
.from { font-weight: 600; margin: 0; }
h1 { font-size: 20px; line-height: 1.25; margin: 2px 0 2px; }
h2 { font-size: 15px; margin: 18px 0 6px; }
h3 { font-size: 13px; margin: 12px 0 4px; }
p { margin: 0 0 8px; white-space: pre-wrap; }
.head { border-bottom: 2px solid currentColor; padding-bottom: 10px; margin-bottom: 12px; }
.status, .notice, .changes { border-radius: var(--border-radius-md, 8px); padding: 8px 12px; margin: 0 0 12px; }
.status { background: var(--color-background-info, light-dark(#e8eef8, #1f2a3d)); }
.notice { background: var(--color-background-secondary, light-dark(#f3f0e8, #2a2a28)); }
.changes { border: 1px solid var(--color-border-secondary, light-dark(#d9d5c9, #3a3a37)); }
.changes ul { margin: 4px 0 0; padding-left: 18px; }
.lines { width: 100%; border-collapse: collapse; margin: 0 0 8px; }
.lines td { padding: 6px 0; border-bottom: 1px solid var(--color-border-secondary, light-dark(#e4e0d5, #333330)); vertical-align: top; }
.lines td:last-child { text-align: right; white-space: nowrap; padding-left: 12px; font-variant-numeric: tabular-nums; }
.tag { display: inline-block; font-size: 11px; font-weight: 600; border-radius: 99px; padding: 0 8px; margin: 0 0 0 6px; background: var(--color-background-tertiary, light-dark(#ebe7dc, #343431)); }
.ask { border-left: 3px solid var(--color-border-warning, #d9b657); padding-left: 10px; margin: 0 0 8px; }
.ask .tag { margin: 0 6px 0 0; }
.ask ul { margin: 2px 0 0; padding-left: 18px; }
.when { margin: 10px 0 2px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--color-text-secondary, #6b7280); }
.totals { margin: 12px 0 0 auto; max-width: 260px; font-variant-numeric: tabular-nums; }
.totals div { display: flex; justify-content: space-between; gap: 16px; padding: 2px 0; }
.totals .total { border-top: 2px solid currentColor; margin-top: 4px; padding-top: 6px; font-weight: 700; font-size: 16px; }
.foot { margin-top: 14px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
button { font: inherit; font-weight: 600; cursor: pointer; border: 0; border-radius: var(--border-radius-md, 8px); padding: 8px 14px; color: var(--color-text-inverse, light-dark(#fff, #16203a)); background: var(--color-background-inverse, light-dark(#16203a, #ecebe6)); }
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
    return new Promise(function (resolve) {
      pending[id] = resolve;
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
  function draw(p) {
    if (!p || typeof p !== "object" || !Array.isArray(p.blocks)) return;
    root.textContent = "";
    if (p.status) root.appendChild(el("p", "status", p.status));
    var head = el("div", "head");
    head.appendChild(el("p", "from", p.from));
    head.appendChild(el("h1", "", p.title));
    head.appendChild(el("p", "soft", p.sub));
    root.appendChild(head);
    if (Array.isArray(p.changes) && p.changes.length) {
      var changes = el("div", "changes");
      changes.appendChild(el("strong", "", "What would change"));
      changes.appendChild(list(p.changes));
      root.appendChild(changes);
    }
    p.blocks.forEach(function (block) {
      if (block.when) root.appendChild(el("p", "when", block.when));
      if (block.kind === "heading") root.appendChild(el("h2", "", block.text));
      else if (block.kind === "text") root.appendChild(el("p", "", block.text));
      else if (block.kind === "notice") root.appendChild(el("p", "notice", block.text));
      else if (block.kind === "lines") {
        if (block.title) root.appendChild(el("h3", "", block.title));
        var table = el("table", "lines");
        (block.items || []).forEach(function (item) {
          var row = el("tr");
          var what = el("td", "", item.text);
          (item.tags || []).forEach(function (tag) { what.appendChild(el("span", "tag", tag)); });
          row.appendChild(what);
          row.appendChild(el("td", "", item.amount));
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
      p.totals.forEach(function (row) {
        var line = el("div", row.total ? "total" : "");
        line.appendChild(el("span", "", row.label));
        line.appendChild(el("span", "", row.value));
        totals.appendChild(line);
      });
      root.appendChild(totals);
    }
    var foot = el("div", "foot");
    foot.appendChild(el("span", "soft", p.footer));
    if (typeof p.reviewUrl === "string" && /^https?:\\/\\//.test(p.reviewUrl)) {
      var open = el("button", "", "Review and send");
      open.type = "button";
      open.addEventListener("click", function () {
        if (window.openai && typeof window.openai.openExternal === "function") window.openai.openExternal({ href: p.reviewUrl });
        else request("ui/open-link", { url: p.reviewUrl });
      });
      foot.appendChild(open);
    }
    root.appendChild(foot);
    size();
  }
  function result(params) {
    var data = params && params.structuredContent;
    if (data && data.preview) draw(data.preview);
  }
  function context(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    if (ctx.theme === "light" || ctx.theme === "dark") document.documentElement.style.colorScheme = ctx.theme;
    var vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === "object")
      Object.keys(vars).forEach(function (name) {
        if (/^--[a-z0-9-]+$/.test(name) && typeof vars[name] === "string") document.documentElement.style.setProperty(name, vars[name]);
      });
  }
  var last = "";
  var ready = false;
  function size() {
    // Nothing goes to the host before the handshake is done.
    if (!ready) return;
    var box = document.documentElement.getBoundingClientRect();
    var width = Math.ceil(box.width);
    var height = Math.ceil(document.documentElement.scrollHeight);
    if (width + "x" + height === last) return;
    last = width + "x" + height;
    post({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { width: width, height: height } });
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    if (message.method === "ui/notifications/tool-result") result(message.params);
    else if (message.method === "ui/notifications/host-context-changed") context(message.params);
    else if (message.method === "ui/resource-teardown" && message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} });
    else if (message.method === "ping" && message.id !== undefined) post({ jsonrpc: "2.0", id: message.id, result: {} });
    else if (message.id !== undefined && message.method === undefined && pending[message.id]) {
      var done = pending[message.id];
      delete pending[message.id];
      done(message);
    }
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(size).observe(document.documentElement);
  // A host that fills window.openai hands the result over without the bridge.
  var given = window.openai && window.openai.toolOutput;
  if (given && given.preview) draw(given.preview);
  window.addEventListener("openai:set_globals", function () {
    var now = window.openai && window.openai.toolOutput;
    if (now && now.preview) draw(now.preview);
  });
  request("ui/initialize", { appInfo: { name: "yesdoc preview", version: "0.1.0" }, appCapabilities: {}, protocolVersion: "2026-01-26" }).then(function (reply) {
    if (reply.result) context(reply.result.hostContext);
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
<title>yesdoc preview</title>
<style>${STYLE}</style>
</head>
<body>
<div id="root"><p class="soft">Waiting for the document.</p></div>
<script>${SCRIPT.replace(/<\/script/gi, "<\\/script")}</script>
</body>
</html>
`;

// A chat keeps the page it fetched for an address, so the address carries a
// mark of the page's contents: when the page changes, hosts fetch it again.
export const PREVIEW_URI = `ui://yesdoc/preview-${createHash("sha256").update(PREVIEW_HTML).digest("hex").slice(0, 10)}.html`;

/** Any address this page was ever served at. */
export const isPreviewUri = (uri: unknown) => typeof uri === "string" && /^ui:\/\/yesdoc\/preview(-[0-9a-f]{10})?\.html$/.test(uri);
