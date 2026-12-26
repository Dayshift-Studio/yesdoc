// In-chat sender controls. Injected into the same isolated resource as the
// read-only preview, with no direct network access or signing credentials.
export const DRAFT_STYLE = String.raw`
.studio {
  --line: var(--color-border-secondary, light-dark(#e2e3e8, #424247));
  --wash: var(--color-background-secondary, light-dark(#f4f5f7, #2b2b2d));
  --ink: var(--color-text-primary, light-dark(#191b20, #f5f5f5));
  --quiet: var(--color-text-secondary, light-dark(#616674, #b4b4ba));
  --accent: light-dark(#24409d, #b5c4ff);
  --changed: light-dark(#edf3ff, #242f49);
  --positive: light-dark(#11633e, #92dfb9);
}
.studio :is(button, input, textarea, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.studio button { min-height: 38px; font-size: 13px; }
.studio button:disabled:not(.touch) { cursor: default; opacity: .6; }
.studio[aria-busy=true] { cursor: progress; }
.studio .head { border: 0; margin: 0; padding: 0; }
/* Keep the controls clear of the edge, including halfway through a long draft. */
#root.studio:not(.compact) {
  --inset: clamp(14px, 4vw, 22px);
  padding-block: 0;
  overflow-anchor: none;
}
#root.studio:not(.compact) > .actions:not(:empty) {
  position: sticky; bottom: 0; z-index: 2; padding-bottom: calc(14px + var(--safe-bottom, 0px)) !important;
  margin-inline: calc(-1 * var(--inset));
  border-top: 1px solid var(--line); padding: 14px var(--inset);
  background: var(--surface);
  border-bottom-left-radius: inherit;
  border-bottom-right-radius: inherit;
}
#root.studio:not(.compact) > .actions:empty { margin-top: 16px; }
.studio .fold { position: sticky; top: 0; z-index: 1; background: var(--color-background-primary, light-dark(#fff, #1c1c1c)); display: flex; align-items: center; justify-content: space-between; gap: 10px; color: var(--quiet); font-size: 12px; }
.studio .fold .plain { color: var(--accent); padding: 0 4px; }
.studio .tabs { display: flex; border-bottom: 1px solid var(--line); gap: 20px; margin: 10px 0 12px; }
.studio .tabs button, .studio .plain { background: transparent; color: var(--quiet); padding: 5px 0; border-radius: 0; }
.studio .tabs [aria-pressed=true] { color: var(--ink); box-shadow: 0 2px 0 var(--ink); }
.studio .tabs .plain { margin-left: auto; }
.studio .stage.unsaved::before { background: var(--accent); }
.studio .lines td.editable { width: 100%; padding: 0; text-align: left; font-weight: 400; }
.studio .touch { display: flex; align-items: center; gap: 8px; padding: 6px 0; text-align: left; width: 100%; color: inherit; font: inherit; background: transparent; border-radius: 5px; }
.studio .touch:disabled { cursor: default; }
.studio .touch:enabled:hover, .studio .plain:enabled:hover { color: var(--accent); }
.studio .touch:enabled:hover { background: var(--wash); box-shadow: 0 0 0 4px var(--wash); }
.studio .touch > span:first-child { flex: 1; min-width: 0; white-space: pre-wrap; }
.studio .touch .amount { font-weight: 550; max-width: 42%; text-align: right; font-variant-numeric: tabular-nums; }
.studio .touch svg { flex: none; color: var(--quiet); width: 14px; height: 14px; }
.studio .touch:enabled:hover svg { color: inherit; }
.studio h1 .touch { padding: 0; min-height: 30px; }
.studio .touch .detail { font-size: 12px; line-height: 1.35; }
.studio .touch.edited, .studio .revised { color: var(--accent); }
.studio del { color: var(--quiet); font-size: 12px; font-weight: 400; margin: 0 5px 0 0; display: inline-block; }
.studio .touch del { display: block; margin: 0; }
.studio .revised, .studio .total > span:last-child { text-align: right; }
.studio .revised > :last-child { display: inline-block; }
.studio .lines .price-detail { display: block; font-size: 12px; color: var(--quiet); margin-top: 2px; }
.studio .editor { background: var(--wash); color: var(--ink); font-size: 14px; line-height: 1.5; font-weight: 400; letter-spacing: normal; margin: 8px 0; border-radius: 12px; padding: 12px; }
.studio .editor label { display: block; min-width: 0; color: var(--quiet); font-size: 12px; font-weight: 550; }
.studio .editor .pair { display: grid; grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr); gap: 10px; margin-top: 8px; }
.studio .editor :is(input,textarea) { display: block; width: 100%; padding: 8px 9px; font: inherit; font-size: 16px; font-weight: 400; min-height: 40px; background: var(--color-background-primary, light-dark(#fff,#1c1c1c)); color: var(--ink); border: 1px solid var(--line); border-radius: 7px; margin: 3px 0 0; }
.studio .editor textarea { resize: vertical; }
.studio .editor .hint { margin-top: 6px; }
.studio .hint { font-size: 13px; }
.studio .actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px 14px; margin-top: 12px; flex-wrap: wrap; }
.studio .actions button { min-height: 40px; }
.studio .secondary { background: transparent; color: var(--quiet); font-weight: 550; padding-inline: 4px; }
.studio .actions #live { margin-right: auto; }
.studio .changes { border: 0; padding: 0; margin: 10px 0; font-size: 13px; }
.studio .changes summary { color: var(--quiet); }
.studio .changes[open] { background: var(--wash); border-radius: 8px; padding: 8px 10px; }
.studio .issue { color: var(--color-text-danger, light-dark(#992817,#ffb2a6)); font-size: 13px; margin: 10px 0 0; }
.studio .feedback { margin: 8px 0; font-size: 13px; color: var(--positive); }
.studio :is(.feedback,.issue):empty { display: none; }
.studio .explain { color: var(--quiet); font-size: 13px; margin-bottom: 10px; }
.studio .primary { background: light-dark(#191b20,#f3f3ef); color: light-dark(white,#161618); }
.studio .primary:hover { background: light-dark(#303545,#dedee3); }
.studio .actions .save { color: #181814; background: #ffe460; }
.studio .actions .save:hover { background: #ffda35; }
@media(max-width: 350px) {
  .studio .tabs { gap: 14px; }
  .studio .actions { gap: 6px 10px; }
  .studio .actions button { padding-inline: 9px; }
  .studio .actions .secondary { padding-inline: 0; }
  .studio .touch { gap: 6px; }
}
`;

export const DRAFT_SCRIPT = String.raw`
  function canEdit(p) {
    var d = p && p.draft;
    return Boolean(d && !p.form && !p.reviewUrl && !p.writing && typeof p.liveUrl === "string" &&
      typeof d.id === "string" && d.id && Number.isSafeInteger(d.rev) && d.rev > 0 && Array.isArray(p.blocks));
  }

  // A staged preview is never a receipt. Keep the last acknowledged snapshot
  // separate until the connector confirms a write to that exact revision.
  function draftStudio(initial) {
    var collapsed = true;
    var saved = initial, current = initial, moves = [], trial = null;
    var editing = null, busy = false, stale = false, frozen = false;
    var issue, status, actions, content, notice = "";
    function button(text, cls, onClick) {
      var b = el("button", cls, text);
      b.type = "button";
      b.addEventListener("click", onClick);
      return b;
    }
    function pencil() {
      var ns = "http://www.w3.org/2000/svg";
      var svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      path.setAttribute("d", "M4 16.5 16.8 3.7a2.5 2.5 0 0 1 3.5 3.5L7.5 20 3 21z M14 6.5 17.5 10");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-width", "1.8");
      svg.appendChild(path);
      return svg;
    }
    function delta(into, old, next) {
      if (old === next) return;
      into.classList.add("revised");
      into.replaceChildren(el("del", "", old), el("span", "", next));
    }
    function staged(id) { return moves.some(function (m) { return m.id === id; }); }
    function editKey(id) { return id === undefined ? "title" : "part-" + id; }
    function place(into, entry, before, id, line) {
      if (editing && editing.id === id) {
        into.appendChild(editor(entry, before, id));
        return;
      }
      var touch = button("", "touch" + (staged(id) ? " edited" : ""), function () {
        editing = { id: id };
        paint();
        var focus = root.querySelector("[name=price]") || root.querySelector(".editor :is(input,textarea)");
        focus.focus({ preventScroll: true });
        if (line) focus.select();
      });
      touch.dataset.editKey = editKey(id);
      var label = (id === undefined ? "Edit title, " : "Edit ") + entry.text;
      touch.disabled = !!editing;
      var text = el("span", "", entry.text);
      if (before && entry.text !== before.text) delta(text, before.text, entry.text);
      touch.appendChild(text);
      if (line) {
        var detail = [entry.detail].concat(entry.tags || []).filter(Boolean).join(" · ");
        if (detail) text.append(" ", el("span", "price-detail", detail));
        label = [label, detail, entry.amount].filter(Boolean).join(", ");
        var amount = el("span", "amount", entry.amount);
        if (before) delta(amount, before.amount, entry.amount);
        touch.append(" ", amount);
      }
      touch.setAttribute("aria-label", label);
      if (before) {
        var prior = [];
        if (before.text !== entry.text) prior.push(before.text);
        if (line && before.amount !== entry.amount) prior.push(before.amount);
        if (prior.length) touch.setAttribute("aria-description", "Previously " + prior.join(", "));
      }
      touch.appendChild(pencil());
      into.appendChild(touch);
      return touch;
    }
    function wording(into, entry, before) {
      var block = el(entry.kind === "heading" ? "h2" : "div", entry.kind === "notice" ? "notice" : "");
      place(block, entry, before, entry.editId);
      into.appendChild(block);
    }
    function line(into, entry, before) {
      place(into, entry, before, entry.edit.id, true);
    }
    // Convert decimal digits directly, including credits. Never round a third
    // digit, treat a blank as zero, or accept a partial/exponential number.
    function cents(text) {
      var digits = /^(-?)(?:(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{0,2}))?|\.(\d{1,2}))$/.exec(text.trim());
      if (!digits) return;
      var whole = (digits[2] || "0").replace(/,/g, "");
      var fraction = (digits[3] || digits[4] || "").padEnd(2, "0");
      var amount = Number(digits[1] + whole + fraction);
      if (Number.isSafeInteger(amount)) return amount;
    }
    function editor(entry, before, id) {
      var form = el("div", "editor");
      form.setAttribute("role", "group");
      var item = entry.edit, title = id === undefined, price, qty;
      var warn = el("p", "issue");
      warn.setAttribute("role", "alert");
      function field(into, name, label, value, multiline) {
        var holder = el("label", "", label);
        var input = el(multiline ? "textarea" : "input");
        input.name = name;
        input.value = value;
        if (multiline) input.rows = Math.min(7, Math.max(3, Math.ceil(value.length / 36)));
        holder.appendChild(input);
        into.appendChild(holder);
        return input;
      }
      var words = field(form, "words", title ? "Title" : item ? "Description" : "Wording", entry.text, !title && !item);
      var range = item && item.qtyRange;
      if (item) {
        var pair = el("div", "pair");
        qty = field(pair, "qty", (range ? "Starting qty" : "Quantity") + (item.unit ? " (" + item.unit + ")" : ""), item.qty);
        qty.inputMode = "numeric";
        var absolute = Math.abs(item.unitCents);
        price = field(pair, "price", "Unit price" + (current.currency ? " (" + current.currency + ")" : ""),
          (item.unitCents < 0 ? "-" : "") + Math.floor(absolute / 100) + "." + String(absolute % 100).padStart(2, "0"));
        price.inputMode = "decimal";
        form.appendChild(pair);
        if (range) form.appendChild(el("p", "hint soft", "Your client can choose " + range.min + " to " + range.max + "."));
      }
      function finish() {
        editing = null;
        paint();
        var edited = Array.from(root.querySelectorAll("[data-edit-key]")).find(function (node) { return node.dataset.editKey === editKey(id); });
        if (edited) edited.focus({ preventScroll: true });
      }
      var bar = el("div", "actions");
      var apply = el("button", "primary", "Apply");
      apply.type = "button";
      bar.append(button("Cancel", "secondary", finish), apply);
      form.append(warn, bar);
      form.addEventListener("keydown", function (e) {
        if (e.key === "Escape" && !busy && !e.isComposing) { e.preventDefault(); finish(); }
        if (e.key === "Enter" && !e.isComposing && e.target.tagName === "INPUT") { e.preventDefault(); apply.click(); }
      });
      function invalid(input, text) {
        warn.textContent = text;
        input.focus({ preventScroll: true });
        input.setAttribute("aria-invalid", "true");
        size();
      }
      form.addEventListener("input", function (e) { warn.textContent = ""; e.target.removeAttribute("aria-invalid"); });
      apply.addEventListener("click", async function () {
        if (busy || stale) return;
        var fields = {}, text = words.value === entry.text ? entry.text : words.value.trim();
        if (!text.trim()) return invalid(words, "Enter " + (title ? "a title." : "the wording to keep."));
        if (text !== before.text) fields[title ? "title" : "text"] = text;
        if (item) {
          var q = Number(qty.value.trim()), amount = cents(price.value);
          if (!/^\d+$/.test(qty.value.trim()) || !Number.isSafeInteger(q)) return invalid(qty, "Enter a whole number.");
          if (range && (q < range.min || q > range.max)) return invalid(qty, "Enter a quantity from " + range.min + " to " + range.max + ".");
          if (amount === undefined) return invalid(price, "Enter a price with up to two decimal places.");
          if (!Number.isSafeInteger(amount * q)) return invalid(price, "The line total is too large.");
          if (q !== before.edit.qty) fields.qty = q;
          if (amount !== before.edit.unitCents) fields.unitCents = amount;
        }
        var next = moves.filter(function (move) { return move.id !== id; });
        if (Object.keys(fields).length) next.push(title ? { op: "set_doc", fields: fields } : { op: "set", id: id, fields: fields });
        var checked = next.length ? await run("preview_draft", { moves: next }, warn) : { preview: saved };
        if (!checked) return;
        moves = next;
        current = checked.preview;
        finish();
      });
      return form;
    }
    function valid(reply, method, args) {
      var p = reply && reply.preview, d = saved.draft;
      if (!p || reply.draftId !== d.id || !Array.isArray(p.blocks)) return false;
      if (method === "propose_document") return reply.rev === d.rev + 1 && reply.sent === false &&
        !!reply.proposalId && /^https?:\/\//.test(reply.reviewUrl) && p.reviewUrl === reply.reviewUrl && !p.draft;
      if (!canEdit(p) || p.draft.id !== d.id || p.draft.rev !== reply.rev) return false;
      if (method === "read_draft") return reply.rev >= d.rev;
      if (method === "preview_draft") {
        if (reply.rev !== d.rev || !reply.trial || !reply.trial.sender || !Array.isArray(reply.trial.parts)) return false;
      } else if (reply.rev !== d.rev + 1 || reply.trial) return false;
      // A matching revision alone is insufficient if a host replays another edit.
      return (args.moves || []).every(function (m) {
        if (m.op === "set_doc") return p.title === m.fields.title;
        return p.blocks.some(function (block) {
          if (block.editId === m.id) return block.text === m.fields.text;
          return block.items && block.items.some(function (item) {
            return item.edit && item.edit.id === m.id && Object.keys(m.fields).every(function (key) {
              return (key === "text" ? item.text : item.edit[key]) === m.fields[key];
            });
          });
        });
      });
    }
    var restoreLabel;
    function lock(value, method) {
      busy = value;
      root.setAttribute("aria-busy", String(value));
      content.inert = value;
      actions.inert = value;
      if (!value) {
        if (restoreLabel) restoreLabel();
        restoreLabel = null;
        return;
      }
      var action, text;
      if (method === "preview_draft") {
        action = content.querySelector(editing ? ".editor button.primary" : ".tabs .client-tab");
        text = editing ? "…" : "Updating…";
      } else if (method === "read_draft") {
        action = actions.querySelector(".reload") || actions.querySelector(".primary");
        text = "Loading…";
      } else {
        action = actions.querySelector(".save, .primary");
        text = method === "edit_draft" ? "Saving…" : "Preparing…";
      }
      if (action) restoreLabel = progressLabel(action, text);
    }
    function conflict() {
      stale = true;
      issue.textContent = "This draft changed elsewhere. Reload the latest version before continuing.";
      if (moves.length || editing) issue.textContent += " Reloading will discard your unsaved edits.";
      actions.replaceChildren(button(moves.length || editing ? "Discard and reload" : "Reload latest", "primary", reload));
      size();
    }
    async function run(method, extras, warn) {
      if (busy || frozen || (stale && method !== "read_draft")) return;
      issue.textContent = "";
      var args = Object.assign({ draftId: saved.draft.id }, extras);
      if (method !== "read_draft") args.rev = saved.draft.rev;
      var saving = method === "edit_draft", preparing = method === "propose_document";
      lock(true, method);
      var reply = await request("tools/call", { name: method, arguments: args }).catch(function () { return null; });
      lock(false);
      var body = reply && !reply.error && reply.result;
      var result = body && (body.structuredContent || body);
      if (result && result.code === "stale_draft") { conflict(); return; }
      // Keep the card-only approval alongside the validated preview. Dropping
      // it here would force senders out of the chat after editing a draft.
      if (body && !body.isError && valid(result, method, args))
        return preparing ? { preview: result.preview, rev: result.rev, meta: body._meta } : result;
      var reason = result && result.problems && result.problems[0];
      var feedback = warn || issue;
      feedback.textContent = reason && typeof reason.problem === "string" ? reason.problem
        : saving ? "Couldn’t confirm the save. Your edits are here. Reload to check the latest draft."
        : preparing ? "Couldn’t confirm the review. Check the draft before trying again."
        : "Couldn’t update the preview. Try again or open the draft in YesDoc.";
      if (collapsed && method === "read_draft") {
        feedback.textContent = "Couldn’t load the latest draft. Try again or open it in YesDoc.";
        if (!actions.querySelector("#live")) actions.appendChild(openDraft(saved));
      }
      if ((saving || preparing) && !actions.querySelector(".reload"))
        actions.appendChild(button("Reload latest", "secondary reload", reload));
      size();
    }
    async function reload() {
      var result = await run("read_draft", {});
      if (!result) return;
      stale = false;
      saved = current = result.preview;
      trial = editing = null;
      moves = [];
      collapsed = false;
      notice = "Latest draft loaded.";
      paint();
    }
    function inform(rev, review) {
      if (!capabilities.updateModelContext) return;
      var text = "YesDoc draft " + saved.draft.id + " is now at revision " + rev +
        (review ? ". Prepared for review." : ". The sender saved edits.") +
        " Nothing sent. Read the current draft before editing or asking for approval.";
      request("ui/update-model-context", { content: [{ type: "text", text: text }] }).catch(function () {});
    }
    async function save() {
      if (!moves.length || trial || editing) return;
      var result = await run("edit_draft", { moves: moves });
      if (!result) return;
      saved = current = result.preview;
      moves = [];
      notice = "Changes saved. Nothing sent.";
      inform(result.rev, false);
      paint();
    }
    async function prepare() {
      if (moves.length || trial || editing || !saved.draft.ready || saved.draft.proposed) return;
      var result = await run("propose_document", {});
      if (!result) return;
      frozen = true;
      inform(result.rev, true);
      draw(result.preview, result.meta);
    }
    async function tryAnswers(answers, focusKey) {
      var extras = { answers: answers };
      if (moves.length) extras.moves = moves;
      var result = await run("preview_draft", extras);
      if (!result) {
        // A checked box must never sit beside a total from a different scenario.
        if (trial) renderTrial();
        return;
      }
      trial = result.trial;
      paint();
      if (focusKey) {
        var focus = Array.from(root.querySelectorAll("[data-trial-focus]")).find(function (node) { return node.dataset.trialFocus === focusKey; });
        if (focus) focus.focus({ preventScroll: true });
      }
    }
    function renderTrial() {
      var sheet = content.querySelector(".client");
      sheet.replaceChildren(el("p", "explain", moves.length
        ? "Includes unsaved edits. Trying options won’t change the draft."
        : "Try your client’s options. Nothing here is saved or sent."));
      drawDraftTrial(sheet, trial, tryAnswers, current.currency);
      if (trial.problems && trial.problems.length) sheet.appendChild(list(trial.problems));
    }
    // Every tool result can live in its own iframe. A card in an older turn
    // only knows its snapshot until the person opens it.
    async function expand() {
      if (busy) return;
      if (!moves.length && !trial) {
        var latest = await run("read_draft", {});
        if (!latest || frozen) return;
        saved = current = latest.preview;
      }
      collapsed = false;
      paint();
      // Editing has room beside the chat, where the conversation stays in view.
      openUp(true, function () { if (!collapsed && !busy && !editing) { collapsed = true; paint(); } });
      root.querySelector(".fold button").focus({ preventScroll: true });
    }
    function collapse() {
      collapsed = true;
      paint();
      actions.querySelector("button").focus({ preventScroll: true });
    }
    function paint() {
      content = el("div");
      actions = el("div", "actions");
      root.className = collapsed ? "studio compact" : "studio";
      if (collapsed) {
        var draft = current.draft;
        var caption = moves.length ? "Unsaved changes" : trial ? "Client preview" : draft.revises ? "Draft change" : "Draft";
        var edits = current.changes || [];
        var detail = edits.length ? edits[0] + (edits.length > 1 ? " (+" + (edits.length - 1) + " more)" : "") : current.recipient ? "For " + current.recipient : current.sub;
        content.appendChild(letter(current, caption + " · Version " + draft.rev, true, null, detail || (draft.ready ? "Ready for review" : "In progress")));
        actions.classList.add("card-actions");
        if (!trial) cardAmount(current, actions);
        var view = button(moves.length || trial ? "Resume" : "View latest draft", "primary", expand);
        view.setAttribute("aria-expanded", "false");
        actions.appendChild(view);
      } else {
        drawEditor();
      }
      issue = el("p", "issue");
      issue.setAttribute("role", "alert");
      status = el("p", "feedback", notice);
      status.setAttribute("role", "status");
      notice = "";
      root.replaceChildren(content, status, issue, actions);
      if (stale) conflict();
      size();
    }
    function drawEditor() {
      var d = current.draft;
      var title = el("h1");
      var holder = !trial && editing && editing.id === undefined ? el("div") : title;
      if (trial) title.textContent = current.title;
      else place(holder, {text: current.title}, {text: saved.title}, undefined);
      if (!editing) {
        var fold = el("div", "fold");
        var close = button("Collapse", "plain", collapse);
        close.setAttribute("aria-expanded", "true");
        fold.append(el("span", "", "Version " + d.rev), close);
        content.appendChild(fold);
      }
      content.appendChild(letter(current, moves.length ? "Unsaved changes" : d.revises ? "Draft change · Not sent" : "Draft · Not sent", false, holder));
      var tabs = el("div", "tabs");
      var editTab = button("Edit draft", "", function () { if (trial) { trial = null; paint(); } });
      var previewTab = button("Client preview", "client-tab", function () { if (!trial) tryAnswers({}); });
      editTab.setAttribute("aria-pressed", String(!trial));
      previewTab.setAttribute("aria-pressed", String(!!trial));
      previewTab.disabled = !!editing || !current.blocks.length;
      tabs.append(editTab, previewTab);
      if (trial) tabs.appendChild(button("Reset", "plain", function () { tryAnswers({}); }));
      content.appendChild(tabs);
      if (d.proposed) content.appendChild(el("p", "explain", "A separate copy was prepared for review. Editing this draft won’t update that copy."));
      drawNeeds(current, content);
      if (trial) {
        content.appendChild(el("div", "client"));
        renderTrial();
        actions.appendChild(button("Back to draft", "primary", function () { trial = null; paint(); }));
      } else {
        drawBody(current, content, { before: saved, wording: wording, line: line, delta: delta });
        if (!editing) {
          if (current.changes && current.changes.length) {
            var details = el("details", "changes");
            details.appendChild(el("summary", "", moves.length ? "What will change" : "Latest edits"));
            details.appendChild(list(current.changes));
            content.appendChild(details);
          }
          if (moves.length) {
            actions.appendChild(button("Discard", "secondary", function () { current = saved; moves = []; paint(); }));
            actions.appendChild(button("Save changes", "save", save));
          } else {
            var link = openDraft(current);
            link.className = "secondary";
            actions.appendChild(link);
            if (d.ready && !d.proposed) actions.appendChild(button("Prepare for review", "primary", prepare));
            else content.appendChild(el("p", "explain", d.proposed ? "Ask in chat to prepare a new copy." : "Add the missing details in chat."));
          }
        }
      }
    }
    // Hosts may replay an old tool output on theme/size changes, or echo
    // an in-flight tool result. Only its originating request may commit it.
    function keep(params) {
      var data = params && params.structuredContent;
      if (busy || frozen || !data || data.trial || params.isError) return true;
      var p = data.preview;
      if (!canEdit(p) || p.draft.id !== saved.draft.id || p.draft.rev <= saved.draft.rev) return true;
      if (moves.length || editing || trial) { conflict(); return true; }
      // Accept a newer revision without remounting an open editor as a compact card.
      if (!collapsed) {
        var offset = document.documentElement.scrollTop;
        saved = current = p;
        stale = false;
        paint();
        document.documentElement.scrollTop = offset;
        return true;
      }
      return false;
    }
    return { paint: paint, keep: keep };
  }
`;
