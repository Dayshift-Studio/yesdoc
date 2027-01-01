// Shared letterhead for standalone checks, saved drafts and review snapshots.
// Inline artwork keeps the default identity available in an offline iframe.
export const LETTER_ART = `<svg class="letter-art" aria-hidden="true" viewBox="0 0 62 72" fill="none"><g transform="rotate(8 31 36)"><rect x="11" y="6" width="44" height="59" rx="5" fill="#FADE64" stroke="#E5C652"/></g><g transform="rotate(-6 30 36)"><rect x="6" y="7" width="44" height="59" rx="5" fill="#f8f8f5" stroke="#bbbcb5" stroke-width=".8"/><svg x="12" y="11" width="13" height="13" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#17181C"/>
  <path fill="#FFE254" d="M8.9 25.52C6.45 24.44 6.57 21.84 9.29 20.98L51.85 7.87C54.58 7.04 55.86 8.43 55.31 11.08L46.54 52.11C46 54.61 44.02 55.06 42.13 53.61L28.8 43.68L20.48 49.88L26.12 35.01L45.88 16.12Q46.55 15.29 45.45 15.93L21.98 32.01Z"/>
  <path fill="#FFBD24" d="M26.12 35.01L46.2 15.79L28.8 43.68L20.48 49.88Z"/>
</svg><path d="M29 17h13M13 34h13m9 0h8M13 40h10m14 0h6M13 47h30" stroke="#bcbdb9" stroke-width="1.6" stroke-linecap="round"/><path d="M29 54h15" stroke="#ffde46" stroke-width="5" stroke-linecap="round"/><path d="M31 54h11" stroke="#32312d" stroke-width="1.6" stroke-linecap="round"/></g></svg>`;
export const CARD_ART = `
<template id="letter-art">${LETTER_ART}</template>`;

export const CARD_STYLE = `
body:has(> #root:is(.document,.studio)) { background:transparent; }
#root:is(.document,.studio) {
  --surface:light-dark(#fff,#242529); --text:light-dark(#191a1e,#faf9f5);
  --muted:light-dark(#646568,#bdbec4); --rule:light-dark(#e5e3dc,#404146);
  --color-text-primary:var(--text); --color-text-secondary:var(--muted);
  --color-background-primary:var(--surface); --color-border-secondary:var(--rule);
  --color-background-tertiary:light-dark(#f3f2ed,#36373c);
  color:var(--text); background:var(--surface); border-radius:16px;
}
#root.document, #root.studio.compact { padding:0; box-shadow:inset 0 0 0 1px var(--rule); }
#root.document { display:flex; flex-direction:column; overflow:hidden; }
button.working { position:relative; }
button.working > [aria-hidden] { visibility:hidden; }
button.working > [role=status] { position:absolute; inset:0; display:grid; place-items:center; }
.letter {
  position:relative; isolation:isolate; overflow:hidden; flex:none;
  background:var(--cover,transparent);
  padding:15px 20px; color:var(--print,var(--text,inherit));
}
.letter:not(.custom) { padding-left:90px; }
.letter-art { position:absolute; top:50%; left:18px; transform:translateY(-50%); width:55px; }
.letter:not(.custom) :is(.letter-id,p) { color:var(--muted); opacity:1; }
.letter:not(.custom) .letter-state { color:var(--text); }
.letter-row,.letter-id,.card-actions,.card-amount { display:flex; align-items:center; gap:8px; }
.letter-row,.card-actions { justify-content:space-between; }
.letter-id { min-width:0; font-size:13px; font-weight:650; letter-spacing:-.015em; }
.letter-id img { display:block; height:23px; width:23px; flex:none; border-radius:6px; }
.letter-id img { object-fit:contain; border-radius:0; }
.letter-id img.wide { width:auto; max-width:100%; object-position:left; }
.letter-id img[hidden] { display:none; }
.letter-state { background:color-mix(in srgb,currentColor 7%,transparent); font-size:12px; font-weight:600; padding:3px 10px; border-radius:99px; }
.letter:not(.custom) .letter-state { background:var(--color-background-tertiary); }
.letter h1 { margin:11px 0 2px; font-family:var(--face,var(--font-sans,system-ui,sans-serif)); font-size:clamp(21px,4vw,27px); line-height:1.15; letter-spacing:-.04em; }
.letter p { margin:0; font-size:13px; opacity:.82; }
.letter.short { padding-block:11px; height:96px; }
.letter.short h1 { margin:5px 0 1px; font-size:clamp(18px,3.6vw,23px); }
.letter.short :is(h1,p,.letter-id span,.letter-state) { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.letter.short .letter-state { flex:none; max-width:64%; }
.card-actions { min-height:60px; flex-wrap:wrap; padding:9px 20px; flex:none; }
#root.studio.compact .actions { margin:0; justify-content:space-between; }
.card-actions .card-amount { align-items:baseline; flex-wrap:wrap; gap:1px 7px; line-height:1.2; }
.card-amount small { color:var(--muted); font-size:12px; font-weight:500; }
.card-amount strong { font-size:19px; font-weight:680; letter-spacing:-.03em; font-variant-numeric:tabular-nums; }
.card-amount small:last-child { font-size:11px; }
.card-actions button, .studio .actions :is(.primary,.save) { border-radius:28px; min-height:40px; font-size:13px; padding:8px 16px; }
.card-actions button { margin-left:auto; background:#ffe360; color:#1b1a12; }
.card-actions button:hover { filter:brightness(.89); }
.document :focus-visible { outline:2px solid light-dark(#2459ae,#8abaff); outline-offset:2px; }
.document #review,.studio.compact .card-actions .primary { background:#ffe360; color:#1b1a12; }
.document #review:hover,.studio.compact .card-actions .primary:hover { background:#ffda35; filter:none; }
.document .sheet-body { padding:0 20px; }
.document .sheet-body > :first-child { margin-top:14px; }
.document .sheet-body > :last-child { margin-bottom:15px; }
.document .card-actions { border-top:1px solid var(--rule); }
.document .sheet-body:not([hidden]) { border-top:1px solid var(--rule); }
.document .sheet-body .lines:first-child { margin-top:5px; }
.document .lines td:first-child { font-weight:600; }
.document .lines .detail { font-weight:400; }
.document .lines .try-line { display:flex; align-items:baseline; min-height:44px; padding-block:11px; gap:9px; width:100%; cursor:pointer; }
.try-line input { flex:none; align-self:flex-start; margin:2px 0 0; width:17px; height:17px; accent-color:light-dark(#22231e,#ffe360); cursor:pointer; }
.document .lines td:has(.try-line) { padding-block:0; }
.try-line .tag { white-space:nowrap; }
.try-line + .detail { margin:-8px 0 10px 26px; }
.try-line input:focus-visible { outline:2px solid currentColor; outline-offset:3px; }
.try-line:has(input:not(:checked)), .document .lines tr:has(.try-line input:not(:checked)) td:last-child { color:var(--muted); }
.document .lines .extra td:last-child { color:var(--muted); font-weight:450; }
.document .lines .extra .tag { color:var(--muted); }
#root.studio.compact .card-actions { border-top:1px solid var(--rule); }
.studio .letter h1 .revised { color:inherit; }
.studio .letter:has(.editor) { padding-left:16px; }
.studio .letter:has(.editor) .letter-art { display:none; }
.document .card-actions .disclose { display:flex; gap:10px; align-items:center; }
.document .disclose::after { content:""; width:6px; height:6px; border:solid currentColor; border-width:0 1.7px 1.7px 0; transform:translateY(-2px) rotate(45deg); }
.document .disclose[aria-expanded=true]::after { transform:translateY(2px) rotate(225deg); }
.document .card-actions .disclose:not(:last-child) { background:transparent; color:inherit; margin-left:0; padding-inline:4px; }
.document .disclose:not(:last-child):hover { text-decoration:underline; }
.document .summary-note { padding:10px 20px 0; font-size:13px; }
.document .summary-note:empty { display:none; }
.document .lines td { padding-block:10px; }
.document .lines .tag { font-size:11px; padding:2px 8px; }
.document .totals { font-size:13px; color:var(--muted); }
.document .total { border-color:var(--rule); color:var(--text); }
.document .total > span:last-child { font-size:21px; }
.document .notice,.document .changes,.studio .notice { background:var(--color-background-tertiary); border:0; }
.document .error { padding:16px 20px; margin:0; }
.send-panel { border-top:1px solid var(--rule); padding:11px 20px; font-size:14px; }
.send-row { display:flex; justify-content:space-between; gap:4px 16px; flex-wrap:wrap; padding:3px 0; }
.send-row span { color:var(--muted); }
.send-row b { font-weight:560; }
.send-said { margin:4px 0 0; }
.send-said:empty { display:none; }
.document .card-actions .disclose-off { background:transparent; color:inherit; margin-left:0; padding-inline:4px; }
.document .card-actions .card-amount + .disclose-off { margin-left:auto; }
.document .card-actions .disclose-off + button { margin-left:0; }
.studio.compact :is(.issue,.feedback):not(:empty) { padding:8px 18px; }
#root.studio:not(.compact) .letter { margin-inline:calc(-1 * clamp(14px,4vw,22px)); }
.studio .letter h1 .touch:enabled:hover { color:inherit; background:none; box-shadow:none; text-decoration:underline; }
.studio .letter h1 .touch svg { color:inherit; }
@media(max-width:480px) {
  .letter,.card-actions,.document .sheet-body,.document .summary-note { padding-inline:13px; }
  .letter:not(.custom) { padding-left:60px; }
  .letter-art { width:38px; left:12px; }
  .letter-id { gap:6px; font-size:12px; }
  .letter-state { font-size:11px; padding-inline:8px; }
  .card-actions .card-amount { display:grid; grid-template-columns:auto auto; column-gap:4px; }
  .card-amount small:first-child { grid-column:1/-1; }
  .card-amount strong { font-size:16px; }
  .card-actions button,.studio .card-actions button { padding-inline:12px; }
  .card-actions:has(#review,.receipt-action) .card-amount { width:100%; display:flex; }
  .card-actions:has(#review,.receipt-action) strong { margin-left:auto; }
  .document .card-actions .card-amount + .disclose-off { margin-left:0; }
  .send-panel { padding-inline:13px; }
  .document .lines .tag { display:table; margin:4px 0 0; }
}
`;

export const LETTER_SCRIPT = String.raw`
  // Keep the original button footprint, even when the actions wrap in a narrow chat.
  function progressLabel(button, text) {
    var label = button.textContent;
    var hidden = el("span", "", label);
    hidden.setAttribute("aria-hidden", "true");
    var working = el("span", "", text);
    working.setAttribute("role", "status");
    button.classList.add("working");
    button.replaceChildren(hidden, working);
    return function () { button.classList.remove("working"); button.textContent = label; };
  }
  function letter(p, caption, short, title, detail) {
    var look = p.look;
    var head = el("header", "letter" + (short ? " short" : "") + (look ? " custom" : ""));
    var row = el("div", "letter-row");
    var id = el("div", "letter-id");
    var name = el("span", "", p.from || "YesDoc");
    if (look) {
      head.style.setProperty("--cover", look.band || look.paper);
      head.style.setProperty("--print", look.onBand || look.ink);
      head.style.setProperty("--face", look.title);
      if (look.logo) {
        var logo = el("img", look.logoWide ? "wide" : "");
        logo.alt = look.logoWide ? name.textContent : "";
        logo.referrerPolicy = "no-referrer";
        logo.hidden = true;
        logo.onload = function () { logo.hidden = false; name.hidden = !!look.logoWide; };
        logo.src = look.logo;
        id.appendChild(logo);
      }
    } else {
      head.appendChild(document.getElementById("letter-art").content.cloneNode(true));
    }
    id.appendChild(name);
    row.append(id, el("span", "letter-state", caption));
    head.append(row, title || el("h1", "", p.title));
    var subtitle = detail || (short && p.recipient ? "For " + p.recipient : p.sub);
    if (subtitle) head.appendChild(el("p", "", subtitle));
    return head;
  }
`;

export const CARD_SCRIPT = LETTER_SCRIPT + String.raw`
  // Display the server's exact label and amount, including partial and variable totals.
  function cardAmount(p, actions) {
    var total = Array.isArray(p.totals) && p.totals.find(function (r) { return r.total; });
    if (!total) return;
    var amount = el("div", "card-amount");
    amount.append(el("small", "", total.label), el("strong", "", total.value));
    if (p.currency) amount.appendChild(el("small", "", p.currency));
    actions.prepend(amount);
  }

  // The person's own press sends. What it confirms, and the pass for it, came
  // beside the drawn result, where the assistant can't see them.
  var sending = null;
  function sendDesk(p, ui) {
    var s = sending, stage = "", busy = false, sent = null, checked = false, unavailable = false;
    var panel = el("section", "send-panel");
    panel.setAttribute("aria-label", "Send");
    var status = el("p", "send-said");
    status.setAttribute("role", "status");
    function unconfirmed() {
      return sent.deliveryFailed || (sent.mailed === false && !sent.signedSoFar);
    }
    var route = s.to.slice().sort(function (a, b) { return (a.step || 1) - (b.step || 1); });
    var ordered = route.some(function (one) { return one.step > 1; });
    function names() {
      var all = route.map(function (one) { return one.name; });
      return all.length < 3 ? all.join(" and ") : all[0] + " and " + (all.length - 1) + " others";
    }
    function row(label, value) {
      var line = el("div", "send-row");
      line.append(el("span", "", label), el("b", "", value));
      return line;
    }
    function press(label, cls, fn) {
      var b = el("button", cls, label);
      b.type = "button";
      b.onclick = function () { if (!busy) fn(); };
      return b;
    }
    // Only a hint that a send was tried. After a reload the card asks what became of it.
    function remember() {
      if (!window.openai || typeof window.openai.setWidgetState !== "function") return;
      try { Promise.resolve(window.openai.setWidgetState({ sentProposal: s.proposalId })).catch(function () {}); } catch (_) {}
    }
    function tell(id) {
      if (capabilities.updateModelContext) request("ui/update-model-context", { content: [{ type: "text", text:
        "The person sent YesDoc proposal " + s.proposalId + " themselves, from the card. It is now agreement " + id + ". Do not send it again. Use get_document for where it stands." }] }).catch(function () {});
    }
    async function ask(send, review) {
      if (busy) return;
      busy = true;
      ui.lock(true);
      // Put progress in the existing button. A temporary line under the
      // recipients moves the very control the sender just pressed.
      var finish = ui.progress(send ? "Sending…" : "Checking…", stage === "sent");
      if (send) remember();
      var args = { proposalId: s.proposalId };
      if (send) Object.assign(args, { pass: s.pass, confirmed: true, to: s.to.map(function (one) { return one.email; }),
        cc: s.cc, senderEmail: s.senderEmail || "", totalCents: s.totalCents });
      var reply = await request("tools/call", { name: send ? "card_send_form" : "card_form_status", arguments: args }).catch(function () { return null; });
      if (!panel.isConnected) return;
      busy = false;
      if (finish) finish();
      ui.lock(false);
      var out = reply && !reply.error && reply.result, data = out && (out.structuredContent || out);
      var current = data && !out.isError && data.proposalId === s.proposalId;
      unavailable = false;
      if (current && data.sent === true && typeof data.documentId === "string" && data.documentId) {
        sent = data;
        stage = "sent";
        if (send) tell(data.documentId);
      } else if (sent) {
        // A failed refresh must never turn a receipt back into a send button.
        unavailable = true;
      } else if (!send && current && data.sent === false && data.status === "waiting") {
        checked = true;
        stage = review ? "review" : "";
      } else if (!send && current && data.status === "dismissed") stage = "replaced";
      else if (send && out && out.isError && data && (data.sent === false || data.code === "review_required" || data.code === "outdated")) stage = data.reviewUrl ? "confirm" : "refused";
      else stage = "unsure";
      ui.paint();
      if (stage === "review") openUp(false, function () { if (stage === "review") { stage = ""; ui.fold(); } });
    }
    return {
      stage: function () { return stage; },
      summary: function () {
        if (!sent) return;
        if (sent.revision > 1) return "Version " + sent.revision + " · Original proposal";
        if (sent.stage === "Awaiting signature" && sent.waiting && sent.waiting.length)
          return "Waiting for " + sent.waiting.join(", ");
        if (ordered && !sent.stage && !sent.alreadySent && sent.mailed === true)
          return "Waiting for " + route.filter(function (one) { return one.step === 1; }).map(function (one) { return one.name; }).join(", ");
      },
      // Chat history contains a snapshot. Even a brand-new proposal can already
      // have gone out elsewhere. Recheck on a press if it sat open in this tab.
      check: function () { return ask(false); },
      start: function () { return ask(false, true); },
      caption: function () {
        if (stage === "unsure") return "Status unavailable";
        if (stage === "replaced") return "Replaced";
        if (stage === "refused" || stage === "confirm") return "Review required";
        if (!sent) return checked ? "For review" : "Checking…";
        if (sent.stage && sent.stage !== "Awaiting signature") return sent.stage;
        if (unconfirmed()) return "Check delivery";
        return sent.signedSoFar > 0 && sent.signers > sent.signedSoFar ? sent.signedSoFar + " of " + sent.signers + " signed" : "Sent";
      },
      node: panel,
      paint: function (actions) {
        panel.replaceChildren();
        status.textContent = "";
        panel.hidden = !stage;
        if (!stage) return false;
        if (stage === "review") {
          route.forEach(function (one) { panel.append(row(ordered ? "Step " + one.step + " · " + one.name : one.name, one.email)); });
          if (s.cc.length) panel.append(row("Signed copy", s.cc.join(", ")));
          if (s.senderEmail) panel.append(row("Replies to", s.senderEmail));
          else if (s.accountCopy) panel.append(row("Signed copy to", "Your YesDoc email"));
          panel.append(status);
          actions.append(press("Back", "disclose-off", function () { stage = ""; ui.fold(); }), press(ordered ? "Send in order" : "Send to " + names(), "", function () { ask(true); }));
          return true;
        }
        panel.append(status);
        if (stage === "sent") {
          if (unavailable) status.textContent = "Couldn’t refresh. Showing the last known status.";
          else if (unconfirmed() && (!sent.stage || sent.stage === "Awaiting signature"))
            status.textContent = "An invitation may not have arrived. Check delivery in YesDoc.";
          else panel.hidden = true;
          // Retain the original quote only while it still describes the
          // invitation. A later signature or revision can change the amount.
          if (!sent.stage || (sent.stage === "Awaiting signature" && sent.revision === 1 && !sent.frozen)) cardAmount(p, actions);
          actions.append(press("Refresh", "disclose-off", function () { ask(false); }));
          if (sent.page || sent.link) actions.append(press("Open the agreement", "receipt-action", function () { openUrl(sent.page || sent.link); }));
          return true;
        }
        status.textContent = stage === "unsure" ? "Check whether this was sent before trying again."
          : stage === "confirm" ? "Confirm your email in YesDoc to send."
          : stage === "replaced" ? "Use the latest proposal in this chat."
          : "This review is out of date. Ask for the latest proposal.";
        if (stage === "unsure") actions.append(press("Open in YesDoc", "disclose-off", function () { openUrl(p.reviewUrl); }),
          press("Check status", "", function () { ask(false); }));
        if (stage === "confirm") actions.append(press("Open YesDoc", "", function () { openUrl(p.reviewUrl); }));
        return true;
      },
    };
  }

  // Only this unsaved preview changes. The host may omit widget metadata,
  // in which case the same snapshot is still a readable, static quote.
  function previewChoices(p, options) {
    if (!options || !p.optionsId || options.id !== p.optionsId || p.draft || p.reviewUrl || p.liveUrl) return;
    var inputs = [], payments = [], totals = [];
    var selected = options.initial;
    // Don't mutate the host's result. Keep the preview total when folded.
    p.totals = p.totals.map(function (row) {
      return Object.assign({}, row, row.total ? { label: "Preview total" } : {});
    });
    function choose() {
      var match = options.variants.find(function (variant) {
        return inputs.every(function (input, i) { return variant.selected[i] === input.checked; });
      });
      if (!match) {
        inputs.forEach(function (input, i) { input.checked = selected[i]; });
        return;
      }
      selected = match.selected;
      totals.forEach(function (cell, i) {
        p.totals[i].value = cell.textContent = match.totals[i];
      });
      payments.forEach(function (cell, i) { cell.textContent = match.amounts[i]; });
      size();
    }
    return {
      totals: totals,
      payment: function (index, cell) {
        if (options.payments.includes(index)) payments.push(cell);
      },
      choice: function (cell, item, part, row) {
        var i = options.controls.findIndex(function (c) { return part === c.part && row === c.row; });
        if (i < 0) return false;
        var group = options.controls[i].group;
        var label = el("label", "try-line"), input = el("input");
        input.type = group ? "radio" : "checkbox";
        if (group) input.name = "try-" + group;
        input.checked = selected[i];
        input.onchange = choose;
        inputs[i] = input;
        var name = el("span", "", item.text);
        if (!group) name.appendChild(el("span", "tag", "Optional"));
        label.append(input, name);
        cell.replaceChildren(label);
        return true;
      },
    };
  }

  var snapshot, hasOptions;
  function documentCard(p, meta) {
    var key = contentKey(p);
    p = Object.assign({}, p);
    var trial = previewChoices(p, meta && meta["yesdoc/options"]);
    var given = meta && meta["yesdoc/send"];
    var fresh = given && p.reviewUrl && p.reviewUrl.endsWith("/" + given.proposalId) &&
      Array.isArray(given.to) && Array.isArray(given.cc) && given.pass && (!sending || sending.proposalId !== given.proposalId);
    if (snapshot === key && !fresh && (!trial || hasOptions) && root.querySelector(".reader")) return;
    hasOptions = Boolean(trial);
    if (fresh) sending = given;
    else if (snapshot !== key) sending = null;
    root.removeAttribute("aria-busy");
    snapshot = key;
    var desk = null;
    // This is the snapshot in the conversation. The live draft may already
    // have advanced, so describe its contents without claiming delivery.
    var caption = p.reviewUrl ? "For review" : p.liveUrl ? (p.omitted || (p.needs && p.needs.length) ? "Incomplete draft" : "Draft") : "Preview";
    var body = el("section", "sheet-body");
    body.id = "document-details";
    body.setAttribute("aria-label", "Document details");

    var note = el("div", "summary-note");
    if (p.status) note.appendChild(el("p", "", p.status));
    drawNeeds(p, note);
    if (p.changes && p.changes.length) {
      var changes = el("div", "changes");
      changes.append(el("strong", "", "What would change"), list(p.changes));
      body.appendChild(changes);
    }
    drawBody(p, body, null, trial);
    if (p.footer) body.appendChild(el("p", "soft", p.footer));
    var actions = el("div", "card-actions");
    var toggle = el("button", "disclose");
    toggle.type = "button";
    toggle.setAttribute("aria-controls", body.id);
    actions.appendChild(toggle);
    if (p.liveUrl) actions.appendChild(openDraft(p));
    if (sending && p.reviewUrl && p.reviewUrl.endsWith("/" + sending.proposalId)) desk = sendDesk(p, {
      paint: function () { paint(); size(); },
      fold: function () { expanded = noted; paint(); size(); },
      lock: function (on) {
        actions.inert = on;
        root.setAttribute("aria-busy", String(on));
      },
      progress: function (label, refreshing) {
        var button = actions.querySelector(refreshing ? ".disclose-off" : "button:last-child");
        if (button) return progressLabel(button, refreshing ? "Wait…" : label);
      },
    });
    else addReview(p, actions);
    var idle = Array.from(actions.childNodes);
    var sendButton = desk && el("button", "", "Review and send");
    if (desk) {
      sendButton.type = "button";
      sendButton.id = "review";
      sendButton.onclick = desk.start;
      idle.push(sendButton);
    }
    // Keep any warnings and proposed changes visible on the first read.
    var noted = Boolean(p.status || p.omitted || (p.needs && p.needs.length) || (p.changes && p.changes.length));
    var expanded = noted;
    var head;
    function paint() {
      actions.replaceChildren.apply(actions, idle);
      var stage = desk ? desk.stage() : "";
      if (stage === "review") expanded = true;
      if (stage && stage !== "review") expanded = false;
      note.hidden = !!stage && stage !== "review";
      var next = letter(p, desk && desk.caption() || caption, !expanded, null, desk && desk.summary());
      if (head) head.replaceWith(next);
      head = next;
      body.hidden = !expanded;
      var amount = actions.querySelector(".card-amount");
      if (amount) amount.remove();
      if (!expanded) cardAmount(p, actions);
      toggle.setAttribute("aria-expanded", String(expanded));
      toggle.textContent = expanded ? "Collapse" : trial ? "Try options" : "View details";
      if (stage) {
        actions.replaceChildren();
        desk.paint(actions);
      } else if (desk) desk.paint(actions);
    }
    toggle.onclick = function () {
      expanded = !expanded;
      paint();
      if (expanded) openUp(false, function () { expanded = false; paint(); }).then(size);
      else size();
    };
    paint();
    root.className = "document";
    var reader = el("div", "reader");
    reader.append(head, note, body);
    if (desk) reader.append(desk.node);
    root.replaceChildren(reader, actions);
    if (desk) checkOnMount(desk.check);
    size();
  }
`;
