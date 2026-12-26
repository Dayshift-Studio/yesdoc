// The sender can try the client's choices on a draft. AgreementView supplies
// the same allowed answers, amounts, visibility and dates as the live page.
// This renderer can only request another calculation. It never receives a
// signing pass, saves client answers or substitutes for a client's consent.

export const DRAFT_TRIAL_STYLE = String.raw`
.trial { --trial-ink: light-dark(#304ab8, #b5c4ff); --trial-border: var(--color-border-secondary, light-dark(#dedfe4, #444)); }
.trial .section-label { margin: 15px 0 3px; }
.trial .totals { margin: 10px 0 16px; }
.trial .totals div > span:last-child { text-align: right; }
.trial :is(p, .ask) { margin-top: 12px; }
.trial-line { padding: 9px 0; border-bottom: 1px solid var(--trial-border); }
.trial-row { display: flex; justify-content: space-between; gap: 8px 12px; align-items: baseline; flex-wrap: wrap; }
.trial-row > :first-child { flex: 1 1 45%; min-width: 0; }
.trial-amount { max-width: 100%; margin-inline-start: auto; text-align: right; font-variant-numeric: tabular-nums; font-weight: 550; }
.trial-line ul { margin: 2px 0 0; padding-left: 18px; }
.trial-detail { display: block; margin-top: 2px; font-size: 12px; }
.trial label { cursor: pointer; }
.trial-pick { display: flex; align-items: flex-start; gap: 9px; padding: 10px 0; }
.trial-pick .trial-row { flex: 1; min-width: 0; }
.trial-line > .trial-pick { margin: -6px 0; }
.trial input { font: inherit; accent-color: var(--trial-ink); }
.trial input:focus-visible { outline: 2px solid var(--trial-ink); outline-offset: 3px; }
.trial-pick input { width: 18px; height: 18px; margin: 2px 0 0; flex: none; cursor: pointer; }
.trial-pick:has(:checked) { color: var(--trial-ink); font-weight: 550; }
.trial-question { min-width: 0; border: 0; padding: 0; margin: 15px 0; }
.trial-question legend { font-weight: 600; padding: 0; }
.trial-field { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; margin-top: 6px; }
.trial-field input { border: 1px solid var(--color-border-primary, light-dark(#a8abb3, #73757c)); border-radius: 8px; color: inherit; background: transparent; min-width: 0; width: 100%; min-height: 40px; font-size: 16px; padding: 6px 9px; }
.trial-field .trial-qty { width: 80px; max-width: 100%; }
.trial-field input[aria-invalid=true] { border-color: var(--color-text-danger, light-dark(#a32f1e, #ffafa8)); }
.trial-error { color: var(--color-text-danger, light-dark(#a32f1e, #ffafa8)); font-size: 13px; }
.trial-error:empty { display: none; }
`;

export const DRAFT_TRIAL_SCRIPT = String.raw`
  function drawDraftTrial(into, view, tryAnswers, currency) {
    var body = el("div", "trial");
    into.appendChild(body);
    function answer(kind, id, value, control) {
      var next = Object.assign({}, view.answers);
      var group = Object.assign(Object.create(null), next[kind]);
      if (value === undefined) delete group[id];
      else group[id] = value;
      next[kind] = group;
      tryAnswers(next, control.dataset.trialFocus);
    }
    function input(kind, id, type, key) {
      var control = el("input");
      control.type = type;
      control.name = kind + "." + id;
      control.dataset.trialFocus = key;
      control.autocomplete = "off";
      return control;
    }
    function pick(kind, id, value, checked, label, key) {
      var wrap = el("label", "trial-pick");
      var box = input(kind, id, kind === "on" ? "checkbox" : "radio", key);
      box.checked = checked;
      box.addEventListener("change", function () {
        answer(kind, id, kind === "on" ? box.checked : value, box);
      });
      wrap.appendChild(box);
      wrap.appendChild(label);
      return wrap;
    }
    function field(part, key) {
      var qty = part.qty;
      var args = qty || part;
      var kind = qty ? "qty" : "field";
      var wrap = el("div", "trial-field");
      var box = input(kind, part.id, qty ? "number" : part.type, key);
      box.setAttribute("aria-label", qty ? "Quantity for " + part.text : part.ask);
      if (args.value !== undefined) box.value = args.value;
      if (args.min !== undefined) box.min = args.min;
      if (args.max !== undefined) box.max = args.max;
      if (box.type === "text") box.maxLength = args.maxLength || 2000;
      if (box.type === "number" && args.min >= 0) box.inputMode = "numeric";
      box.enterKeyHint = "done";
      wrap.appendChild(box);
      if (qty) {
        box.className = "trial-qty";
        box.required = true;
        var range = qty.min + " to " + qty.max;
        wrap.appendChild(el("span", "soft", (qty.unit ? qty.unit + " · " : "") + range));
      }
      var error = el("span", "trial-error");
      error.id = key + "-error";
      error.setAttribute("role", "alert");
      box.setAttribute("aria-describedby", error.id);
      wrap.appendChild(error);
      function valid() {
        if (!box.validity.valid) {
          box.setAttribute("aria-invalid", "true");
          error.textContent = qty ? "Enter a whole number from " + range + ". The total hasn’t changed." : box.validationMessage;
          return false;
        }
        box.removeAttribute("aria-invalid");
        error.textContent = "";
        return true;
      }
      box.addEventListener("input", valid);
      box.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.isComposing) {
          event.preventDefault();
          if (valid()) box.blur();
        }
      });
      box.addEventListener("change", function () {
        if (!valid()) return;
        var raw = box.value.trim();
        var value = raw === "" ? undefined : box.type === "number" ? box.valueAsNumber : raw;
        if (value !== args.value) answer(kind, part.id, value, box);
      });
      return wrap;
    }
    function row(text, amount, soft) {
      var result = el("span", "trial-row");
      result.appendChild(el("span", "", text));
      if (amount) result.appendChild(el("span", "trial-amount" + (soft ? " soft" : ""), amount));
      return result;
    }
    function line(item, key) {
      var result = el("div", "trial-line");
      var label = row(item.text, item.amount, !item.on);
      if (item.pick === "tick") result.appendChild(pick("on", item.id, null, item.on, label, key));
      else if (item.pick === "one") result.appendChild(pick("group", item.group, item.id, item.on, label, key));
      else result.appendChild(label);
      if (item.detail) result.appendChild(el("span", "trial-detail soft", item.detail));
      if (item.features) {
        var list = el("ul", "trial-detail soft");
        item.features.forEach(function (point) { list.appendChild(el("li", "", point)); });
        result.appendChild(list);
      }
      if (item.qty) result.appendChild(field(item, key + "-qty"));
      return result;
    }
    function question(part, key) {
      var wrap = el("fieldset", "trial-question");
      wrap.appendChild(el("legend", "", part.ask + (part.kind === "field" && !part.required ? " (optional)" : "")));
      if (part.kind === "field") wrap.appendChild(field(part, key));
      else part.options.forEach(function (option, i) {
        wrap.appendChild(pick("choice", part.id, option.id, part.picked === option.id, el("span", "", option.text), key + "-" + i));
      });
      return wrap;
    }
    function totals() {
      if (!view.totals) return;
      var box = el("div", "totals");
      box.setAttribute("aria-live", "polite");
      view.totals.forEach(function (item) {
        if (view.totals.length === 2 && item.label === "Subtotal") return;
        var line = el("div", item.total ? "total" : "");
        var label = el("span", "", item.label);
        if (item.total && currency) label.appendChild(el("span", "soft", currency));
        line.appendChild(label);
        line.appendChild(el("span", "", item.value));
        box.appendChild(line);
      });
      body.appendChild(box);
    }
    (view.problems || []).forEach(function (problem) { body.appendChild(el("p", "trial-error", problem)); });
    var lastLines;
    view.parts.forEach(function (part) { if (!part.hidden && part.kind === "lines") lastLines = part; });
    view.parts.forEach(function (part, n) {
      if (part.hidden) return;
      // Focus keys never contain sender-supplied identifiers or labels.
      var key = "trial-" + n;
      if (part.kind === "heading") body.appendChild(el("h2", "", part.text));
      else if (part.kind === "text") body.appendChild(el("p", "", part.text));
      else if (part.kind === "notice") body.appendChild(el("p", "notice", part.text));
      else if (part.kind === "lines") {
        if (part.title) body.appendChild(el("h2", "section-label", part.title));
        part.items.forEach(function (item, i) { body.appendChild(line(item, key + "-" + i)); });
        if (part === lastLines) totals();
      } else if (part.kind === "schedule") {
        body.appendChild(el("h2", "section-label", part.title));
        part.steps.forEach(function (step) {
          var entry = el("div", "trial-line");
          entry.appendChild(row(step.text, step.amount));
          if (step.due) entry.appendChild(el("span", "trial-detail soft", step.due));
          body.appendChild(entry);
        });
      } else if (part.kind === "ack") {
        var ack = el("div", "ask", part.text);
        ack.appendChild(el("span", "trial-detail soft", "Your client ticks this before signing."));
        body.appendChild(ack);
      } else if (part.kind === "field" || part.kind === "choice") body.appendChild(question(part, key));
    });
    if (!lastLines) totals();
  }
`;
