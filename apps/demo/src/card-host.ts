// How a card talks to the chat it is drawn in, shared by YesDoc's cards.
//
// Every card is one self-contained page in a sandboxed frame. The chat sizes
// the frame to the card, clips what is too tall and scrolls the conversation
// itself, so a card never scrolls inside. A long one shows its start and offers
// the rest: beside the chat where the host can do that, in place otherwise.
//   https://claude.com/docs/connectors/building/mcp-apps/design-guidelines

/** What a card tells the host it can do. */
export const CARD_CAPABILITIES = `{ availableDisplayModes: ["inline", "fullscreen"] }`;

/** Needs `post`, `request` and `size`, which each card defines. */
export const HOST_SCRIPT = String.raw`
  var host = { mode: "inline", modes: [], changed: null };
  // Hosts can replay the same JSON with the object keys in another order.
  // Keep array order, including the actual order of clauses and signers.
  function contentKey(value) {
    return JSON.stringify(value, function (_, part) {
      if (!part || typeof part !== "object" || Array.isArray(part)) return part;
      var ordered = Object.create(null);
      Object.keys(part).sort().forEach(function (key) { ordered[key] = part[key]; });
      return ordered;
    });
  }
  // The theme, the room left by the host's own controls, and whether the card is beside the chat.
  function context(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    var page = document.documentElement;
    if (ctx.theme === "light" || ctx.theme === "dark") page.style.colorScheme = ctx.theme;
    var vars = ctx.styles && ctx.styles.variables;
    if (vars && typeof vars === "object")
      Object.keys(vars).forEach(function (name) {
        if (/^--[a-z0-9-]+$/.test(name) && typeof vars[name] === "string") page.style.setProperty(name, vars[name]);
      });
    var inset = ctx.safeAreaInsets;
    if (inset && typeof inset === "object")
      ["top", "right", "bottom", "left"].forEach(function (side) {
        if (typeof inset[side] === "number" && inset[side] >= 0) page.style.setProperty("--safe-" + side, Math.min(inset[side], 200) + "px");
      });
    if (Array.isArray(ctx.availableDisplayModes)) host.modes = ctx.availableDisplayModes;
    display(ctx.displayMode);
  }
  // Native chat can choose a different theme from the device, even when
  // there is no MCP host-context message. Leave the current card mounted.
  function nativeTheme(event) {
    var globals = event && event.detail && event.detail.globals;
    var theme = globals ? globals.theme : window.openai && window.openai.theme;
    if (theme) context({ theme: theme });
  }
  nativeTheme();
  window.addEventListener("openai:set_globals", nativeTheme);
  function display(mode) {
    if (typeof mode !== "string") return;
    var was = host.mode;
    host.mode = mode;
    document.documentElement.classList.toggle("beside", mode === "fullscreen");
    if (was !== mode && host.changed) host.changed();
  }
  function beside() { return host.mode === "fullscreen"; }
  /** Whether the chat can open this card beside the conversation. */
  function roomy() {
    return !beside() && (host.modes.indexOf("fullscreen") >= 0 || Boolean(window.openai && typeof window.openai.requestDisplayMode === "function"));
  }
  /** Only from a press. Resolves true once the card is beside the chat. */
  function widen() {
    var asked = window.openai && typeof window.openai.requestDisplayMode === "function"
      ? Promise.resolve().then(function () { return window.openai.requestDisplayMode({ mode: "fullscreen" }); })
      : request("ui/request-display-mode", { mode: "fullscreen" }).then(function (reply) { return reply && reply.result; });
    return asked.then(function (got) {
      if (got && got.mode) display(got.mode);
      return beside();
    }, function () { return false; });
  }
  // Opened up by a press: beside the chat when it is long, in place when it is short.
  // Closing it there folds the card in the conversation again.
  var TALL = 720, LONG = 1100, folds = null;
  function openUp(always, fold) {
    if (!roomy() || !(always || document.body.scrollHeight > TALL)) return Promise.resolve(false);
    return widen().then(function (wide) { if (wide) folds = fold; return wide; });
  }
  host.changed = function () {
    var fold = !beside() && folds;
    folds = null;
    if (fold) fold();
    size();
  };
  function openUrl(url) {
    if (typeof url !== "string" || !/^https?:\/\//.test(url)) return;
    if (window.openai && typeof window.openai.openExternal === "function") window.openai.openExternal({ href: url });
    else request("ui/open-link", { url: url });
  }
  /** Says something in the chat for the person, after telling the assistant which agreement they mean. */
  function sayInChat(text, about) {
    if (window.openai && typeof window.openai.sendFollowUpMessage === "function")
      return Promise.resolve().then(function () { return window.openai.sendFollowUpMessage({ prompt: about ? text + "\n\n(" + about + ")" : text }); });
    var told = about ? request("ui/update-model-context", { content: [{ type: "text", text: about }] }).catch(function () {}) : Promise.resolve();
    return told.then(function () {
      return request("ui/message", { role: "user", content: [{ type: "text", text: text }] });
    }).then(function (reply) {
      if (!reply || reply.error || !reply.result || reply.result.isError) throw new Error("Chat unavailable");
    });
  }
`;

export const HOST_STYLE = `
.wider.wider { display: block; min-height: 44px; margin: 0; padding: 0; border: 0; box-shadow: none; background: none; color: inherit; font-size: 13px; font-weight: 580; text-decoration: underline; text-underline-offset: 3px; }
html.beside, html.beside body { min-height: 100%; }
html.beside body { padding: var(--safe-top, 0px) var(--safe-right, 0px) 0 var(--safe-left, 0px); }
`;
