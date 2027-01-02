// A question in the reader's chat is separate from a public request.
// No local storage, automatic messages or writes to the agreement.
export const CLAUSE_STYLE = `
button.plain.clause-icon { background:none; border:0; box-shadow:none; color:var(--muted); padding:0; min-width:34px; width:34px; height:34px; min-height:34px; border-radius:50%; display:grid; place-items:center; }
button.plain.clause-icon:hover, button.plain.clause-icon[aria-expanded=true] { color:var(--text); background:var(--color-background-tertiary, light-dark(#eeeef0,#37373a)); }
button.plain.clause-icon:focus-visible { outline:2px solid currentColor; }
.main:has(> .clause-icon) { display:flow-root; }
:is(.main,.card) > .clause-icon { float:right; margin:-5px -5px 0 6px; }
.row:has(> .clause-icon) { gap:8px; }
.row:has(> .clause-icon) > :first-child { min-width:0; overflow-wrap:anywhere; }
.row:has(> .clause-icon) > .amount { margin-left:auto; }
.row > .clause-icon { flex:none; margin:-6px -7px -6px -4px; }
.clause-updated { display:table; width:fit-content; font-size:11px; font-weight:650; color:light-dark(#17533d,#abf4d1); background:light-dark(#e2f4ea,#163c30); border-radius:5px; margin:2px 0 4px; padding:1px 6px; }
.row .clause-updated { margin:4px 0 0; }
.clause-post, .clause-editor { text-align:left; font:400 13px/1.45 var(--font-sans,system-ui,sans-serif); margin:8px 0 12px; clear:both; overflow-wrap:anywhere; }
.clause-post { border-left:2px solid var(--rule); padding-left:10px; }
.clause-post summary { font-weight:600; cursor:pointer; }
.clause-post p { margin:6px 0 0; }
.clause-post span { display:block; font-size:12px; color:var(--muted); }
.clause-editor textarea { display:block; width:100%; max-width:none; padding:10px; resize:vertical; font-size:15px; border-radius:10px; }
.clause-editor div { display:flex; align-items:center; justify-content:flex-end; gap:6px; margin-top:6px; flex-wrap:wrap; }
.clause-editor button { padding:8px 13px; min-height:36px; border-radius:22px; }
.clause-editor button.plain { border:0; background:none; }
.clause-editor button:not(.plain) { background:#ffe360; color:#1b1a12; }
.clause-editor [role=status]:not(:empty) { font-size:13px; color:var(--muted); }
`;

export const CLAUSE_SCRIPT = String.raw`
  var questions = new Map();
  function clause(target, item) {
    if (!item.id || !view.review || view.closed || view.sender || demoMode) return;
    var id = item.id, rev = view.review.revision, link = publicLink(view.link);
    var line = target.classList.contains("row"), what = line ? target.firstElementChild : target;
    if ((view.review.updated || []).indexOf(id) >= 0) {
      var badge = el("span", "clause-updated", "Updated");
      // Keep the price level with the first line of the item, even on phones.
      if (line) what.appendChild(badge); else what.prepend(badge);
    }
    var title = String(item.text || item.ask || item.title || "this section").slice(0, 90);
    var bubble = el("button", "plain clause-icon");
    bubble.type = "button";
    bubble.title = "Ask in chat";
    bubble.setAttribute("aria-label", "Ask in chat about " + title);
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
    svg.setAttribute("viewBox", "0 0 20 20"); svg.setAttribute("width", "16"); svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    path.setAttribute("d", "M3 14c-.8-1-1.2-2.4-1.2-4.4 0-4.1 3.6-7.1 8.2-7.1 4.7 0 8.2 3 8.2 7.1s-3.5 7.1-8.2 7.1a10 10 0 0 1-3.3-.5l-4.6 1.4Z");
    path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-linejoin", "round"); path.setAttribute("fill", "none");
    svg.appendChild(path); bubble.appendChild(svg);
    if (line) target.appendChild(bubble); else target.prepend(bubble);
    var extra = el("div", "clause-extra");
    if (line) target.after(extra); else target.appendChild(extra);
    (view.review.comments || []).forEach(function (one) {
      if (one.at !== id) return;
      var waiting = one.reply === undefined;
      var entry = el("details", "clause-post" + (waiting ? " pending" : ""));
      entry.appendChild(el("summary", "", (waiting ? "Waiting for " : "Reply from ") + view.from));
      function message(label, text) {
        var p = el("p");
        p.append(el("span", "", label), document.createTextNode(text));
        entry.appendChild(p);
      }
      message("Shared request", one.question);
      if (!waiting) message(view.from, one.reply);
      extra.appendChild(entry);
    });
    var form = el("div"), input, cancel, submit;
    extra.appendChild(form);
    function redraw(focus) {
      var current = questions.get(id);
      form.replaceChildren();
      form.className = current ? "clause-editor" : "";
      bubble.setAttribute("aria-expanded", String(Boolean(current)));
      if (!current) { if (focus) bubble.focus({ preventScroll:true }); return; }
      input = el("textarea");
      input.rows = 2;
      input.value = current.text;
      input.maxLength = 1000;
      input.placeholder = "What would you like to know?";
      input.setAttribute("aria-label", "Question about " + title);
      var actions = el("div");
      cancel = el("button", "plain", "Cancel");
      submit = el("button", "", "Ask in chat");
      cancel.type = submit.type = "button";
      var status = el("div");
      status.setAttribute("role", "status");
      actions.append(cancel, submit);
      form.append(input, actions, status);
      function sync() {
        cancel.disabled = input.disabled = bubble.disabled = Boolean(current.busy);
        submit.disabled = current.busy || !current.text.trim();
        status.textContent = current.error || "";
      }
      current.sync = sync;
      current.close = function () { questions.delete(id); bubble.disabled = false; redraw(true); size(); };
      input.oninput = function () { current.text = input.value; current.error = ""; sync(); };
      cancel.onclick = current.close;
      input.onkeydown = function (e) { if (e.key === "Escape" && !current.busy) current.close(); };
      submit.onclick = function () {
        if (current.busy || questions.get(id) !== current || !current.text.trim() || !form.isConnected) return;
        current.busy = true; current.error = ""; sync();
        var prompt = current.text.trim() + "\n\n(About " + link + ", revision " + rev + ", part " + JSON.stringify(id) + ". Answer here in chat. Don’t send a request, save a note or change the agreement.)";
        var timeout = setTimeout(failed, 10000);
        function failed() {
          clearTimeout(timeout);
          if (questions.get(id) !== current || current.pending !== timeout) return;
          current.pending = null;
          current.busy = false;
          current.error = "Check the chat. If your question didn’t appear, paste it there.";
          current.sync(); size();
        }
        current.pending = timeout;
        followUp(prompt).then(function () {
          clearTimeout(timeout);
          if (questions.get(id) === current && current.pending === timeout) current.close();
        }, failed);
      };
      sync();
      if (focus) input.focus({ preventScroll:true });
    }
    bubble.onclick = function () {
      if (questions.has(id)) return questions.get(id).close();
      questions.set(id, { text:"" }); redraw(true); size();
    };
    redraw(false);
  }
`;
