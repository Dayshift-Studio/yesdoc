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
  /** An uploaded form, drawn page by page with who signs where. */
  form?: FormView;
};

/** An uploaded form as the chat draws it: its pages, the places given to
 * signers, and the spots found that nobody has yet. With `proposalId`, the
 * person can change the places right there and save them. */
export type FormView = {
  pdfUrl: string;
  /** pdf.js and its worker, from the same install. */
  pdfjs: string;
  worker: string;
  pages: { page: number; width: number; height: number }[];
  signers: { id: string; name: string }[];
  places: { signer: string; kind: "signature" | "initials" | "date" | "name"; page: number; x: number; y: number; w: number; h: number }[];
  spots: { id: string; kind: "signature" | "initials" | "date" | "name"; label: string; page: number; x: number; y: number; w: number; h: number; field?: string; suggested?: true }[];
  proposalId?: string;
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
button.quiet { color: inherit; background: var(--color-background-tertiary, light-dark(#ebe7dc, #343431)); }
button.on { outline: 2px solid currentColor; outline-offset: 1px; }
.form { margin: 14px 0; }
.legend, .tools { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 6px 0; }
.legend span { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
.legend i { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
.pages { display: grid; gap: 10px; max-height: 70vh; overflow-y: auto; padding: 8px; border-radius: 8px; background: var(--color-background-tertiary, light-dark(#ebe7dc, #2a2a28)); }
.sheet { position: relative; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,.2); }
.sheet canvas { display: block; width: 100%; height: auto; }
.sheet .blank { aspect-ratio: var(--ratio); }
.box { position: absolute; border: 2px solid; border-radius: 3px; font: 600 10px/1.1 system-ui, sans-serif; color: #111; padding: 0 2px; overflow: hidden; white-space: nowrap; cursor: pointer; }
.box.spot { border-style: dashed; border-color: #8a8a8a; background: rgba(140,140,140,.12); color: #555; }
.box .n { position: absolute; top: -1px; left: 2px; }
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
    if (p.form && typeof p.form === "object" && Array.isArray(p.form.pages)) drawForm(p.form, root);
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
  var COLORS = ["#d97706", "#2563eb", "#059669", "#db2777", "#7c3aed", "#0891b2"];
  var KINDS = { signature: "Sign", initials: "Initials", date: "Date", name: "Name" };
  var SIZES = { signature: [170, 26], initials: [44, 18], date: [90, 16], name: [150, 16] };
  var formState = null;
  /** The form's pages with every place and spot on them. With a proposal, taps change the places. */
  function drawForm(f, into) {
    var box = el("div", "form");
    into.appendChild(box);
    var editable = typeof f.proposalId === "string" && f.signers.length > 0;
    formState = { f: f, places: f.places.slice(), brush: { signer: f.signers[0] && f.signers[0].id, kind: "signature" }, sheets: {} };
    box.appendChild(el("h2", "", editable ? "Who signs where" : "Places found on the form"));
    var legend = el("div", "legend");
    f.signers.forEach(function (s, i) {
      var tag = el("span");
      var dot = el("i");
      dot.style.background = COLORS[i % COLORS.length];
      tag.appendChild(dot);
      tag.appendChild(document.createTextNode(s.name));
      legend.appendChild(tag);
    });
    if (f.spots.length) {
      var spotTag = el("span");
      var spotDot = el("i");
      spotDot.style.border = "2px dashed #8a8a8a";
      spotTag.appendChild(spotDot);
      spotTag.appendChild(document.createTextNode("Found, nobody yet"));
      legend.appendChild(spotTag);
    }
    box.appendChild(legend);
    var save = null;
    if (editable) {
      var tools = el("div", "tools");
      var who = [];
      f.signers.forEach(function (s) {
        var b = el("button", "quiet", s.name);
        b.type = "button";
        b.addEventListener("click", function () { formState.brush.signer = s.id; mark(); });
        who.push([b, s.id]);
        tools.appendChild(b);
      });
      var what = [];
      ["signature", "initials", "date"].forEach(function (k) {
        var b = el("button", "quiet", KINDS[k]);
        b.type = "button";
        b.addEventListener("click", function () { formState.brush.kind = k; mark(); });
        what.push([b, k]);
        tools.appendChild(b);
      });
      function mark() {
        who.forEach(function (one) { one[0].className = "quiet" + (one[1] === formState.brush.signer ? " on" : ""); });
        what.forEach(function (one) { one[0].className = "quiet" + (one[1] === formState.brush.kind ? " on" : ""); });
      }
      mark();
      box.appendChild(tools);
      box.appendChild(el("p", "soft hint", "Pick a person, then tap a dashed box to give it to them. To add a place the form doesn't mark, pick what they do and tap the page. Tap a coloured box to take it away. Save when it looks right."));
    }
    var pages = el("div", "pages");
    box.appendChild(pages);
    f.pages.forEach(function (pg) {
      var sheet = el("div", "sheet");
      var blank = el("div", "blank");
      blank.style.setProperty("--ratio", pg.width + " / " + pg.height);
      sheet.appendChild(blank);
      pages.appendChild(sheet);
      formState.sheets[pg.page] = { node: sheet, pg: pg };
      if (editable) sheet.addEventListener("click", function (event) {
        if (event.target !== sheet && event.target.tagName !== "CANVAS" && !event.target.classList.contains("blank")) return;
        var r = sheet.getBoundingClientRect();
        var size = SIZES[formState.brush.kind];
        var x = ((event.clientX - r.left) / r.width) * pg.width - size[0] / 2;
        var y = (1 - (event.clientY - r.top) / r.height) * pg.height - size[1] / 2;
        add({ page: pg.page, x: Math.max(0, Math.round(x)), y: Math.max(0, Math.round(y)), w: size[0], h: size[1] });
      });
    });
    if (editable) {
      var foot = el("div", "foot");
      var said = el("span", "soft", "");
      save = el("button", "", "Save places");
      save.type = "button";
      save.disabled = true;
      save.addEventListener("click", function () {
        save.disabled = true;
        said.textContent = "Saving…";
        var args = { proposalId: formState.f.proposalId, places: formState.places };
        var call = window.openai && typeof window.openai.callTool === "function"
          ? window.openai.callTool("set_places", args)
          : request("tools/call", { name: "set_places", arguments: args }).then(function (reply) { return reply.result; });
        Promise.resolve(call).then(function (res) {
          var data = res && res.structuredContent;
          if (res && res.isError) { said.textContent = (res.content && res.content[0] && res.content[0].text) || "That didn't save."; save.disabled = false; return; }
          if (data && data.preview) draw(data.preview);
          else said.textContent = "Saved.";
        }, function () { said.textContent = "That didn't save. Try again."; save.disabled = false; });
      });
      foot.appendChild(said);
      foot.appendChild(save);
      box.appendChild(foot);
    }
    function add(at) {
      formState.places.push({ signer: formState.brush.signer, kind: formState.brush.kind, page: at.page, x: at.x, y: at.y, w: at.w, h: at.h });
      changed();
    }
    function changed() { if (save) save.disabled = false; boxes(); }
    function color(id) {
      var i = formState.f.signers.findIndex(function (s) { return s.id === id; });
      return COLORS[(i < 0 ? 0 : i) % COLORS.length];
    }
    function nameOf(id) {
      var s = formState.f.signers.find(function (one) { return one.id === id; });
      return s ? s.name.split(" ")[0] : id;
    }
    function covered(spot) {
      return formState.places.some(function (p) { return p.page === spot.page && p.x < spot.x + spot.w && spot.x < p.x + p.w && p.y < spot.y + spot.h && spot.y < p.y + p.h; });
    }
    function put(sheet, pg, b, cls, text) {
      var node = el("div", "box " + cls, text);
      node.style.left = (b.x / pg.width) * 100 + "%";
      node.style.bottom = (b.y / pg.height) * 100 + "%";
      node.style.width = (b.w / pg.width) * 100 + "%";
      node.style.height = Math.max((b.h / pg.height) * 100, 1.2) + "%";
      sheet.appendChild(node);
      return node;
    }
    function boxes() {
      Object.keys(formState.sheets).forEach(function (n) {
        var s = formState.sheets[n];
        Array.prototype.slice.call(s.node.querySelectorAll(".box")).forEach(function (node) { node.remove(); });
      });
      formState.f.spots.forEach(function (spot, i) {
        var s = formState.sheets[spot.page];
        if (!s || covered(spot)) return;
        var node = put(s.node, s.pg, spot, "spot", (i + 1) + " " + KINDS[spot.kind]);
        node.title = spot.label + (spot.field ? " (form field " + spot.field + ")" : "");
        if (editable) node.addEventListener("click", function (event) {
          event.stopPropagation();
          formState.places.push({ signer: formState.brush.signer, kind: spot.kind, page: spot.page, x: spot.x, y: spot.y, w: spot.w, h: spot.h });
          changed();
        });
      });
      formState.places.forEach(function (p, i) {
        var s = formState.sheets[p.page];
        if (!s) return;
        var node = put(s.node, s.pg, p, "", nameOf(p.signer) + " " + KINDS[p.kind]);
        var c = color(p.signer);
        node.style.borderColor = c;
        node.style.background = c + "33";
        if (editable) node.addEventListener("click", function (event) {
          event.stopPropagation();
          formState.places.splice(i, 1);
          changed();
        });
      });
      size();
    }
    boxes();
    // The pages themselves, drawn by pdf.js from the same install. The boxes already show without them.
    (async function () {
      var lib = await import(f.pdfjs);
      globalThis.pdfjsWorker = await import(f.worker);
      var doc = await lib.getDocument({ url: f.pdfUrl, isEvalSupported: false }).promise;
      for (var n = 1; n <= doc.numPages; n++) {
        var s = formState.sheets[n];
        if (!s) continue;
        var page = await doc.getPage(n);
        var width = s.node.clientWidth || 600;
        var view = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * Math.min(window.devicePixelRatio || 1, 2) });
        var canvas = document.createElement("canvas");
        canvas.width = Math.floor(view.width);
        canvas.height = Math.floor(view.height);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
        var blank = s.node.querySelector(".blank");
        if (blank) blank.replaceWith(canvas);
        size();
      }
    })().catch(function () {
      box.insertBefore(el("p", "soft hint", "The pages couldn't be drawn here, so only the boxes show. The review page shows the form itself."), pages);
    });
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
