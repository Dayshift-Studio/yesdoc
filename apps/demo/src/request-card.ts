// Compiled into the existing agreement iframe. Writes always pass through
// the host, which can display its own permission prompt or decline the call.
export const REQUEST_STYLE = `
.request-card .letter { margin-bottom: 0; }
.request-card .comparison { display:grid; grid-template-columns:minmax(0,1fr) auto minmax(0,1fr); align-items:center; gap:14px; border-bottom:1px solid var(--color-border-secondary); padding:16px 0; }
.request-card .comparison span { color:var(--muted); font-size:13px; }
.request-card .comparison b { display:block; font-size:17px; line-height:1.3; letter-spacing:-.025em; margin-top:4px; }
.request-card .comparison div:last-child b { color:light-dark(#126349,#9be3b9); }
.request-card .comparison.wording { grid-template-columns:minmax(0,1fr); }
.request-card .comparison.wording > span { display:none; }
.request-card .comparison.wording b { font-size:15px; font-weight:500; line-height:1.45; white-space:pre-wrap; letter-spacing:normal; }
.request-card .body { padding:16px 0; white-space:pre-wrap; font-size:15px; line-height:1.45; }
.request-card .soft { margin:0 0 12px; line-height:1.45; font-size:13px; }
.request-card .go { margin:0; }
.request-card button { min-height:42px; border-radius:24px; padding:9px 18px; }
.request-card button:not(.plain) { background:#ffe360; color:#191a1e; }
.request-card button:disabled { opacity:.6; cursor:default; }
.request-card .confirmed { color:light-dark(#126349,#9be3b9); font-weight:630; margin:16px 0 0; }
.request-card .reply { background:var(--color-background-tertiary); padding:12px; margin:10px 0; border-radius:12px; white-space:pre-wrap; }
.request-card .issue { color:light-dark(#972911,#ffc8b5); margin:12px 0; }
@media(max-width:380px) {
  .request-card .comparison { gap:8px; }
  .request-card .comparison b { font-size:15px; }
  .request-card button { flex:auto; padding-inline:12px; }
}
`;

export const REQUEST_SCRIPT = String.raw`
  var activeRequest = null, reviewedRequest = null;
  function stopRequest() {
    if (activeRequest) activeRequest.stop();
    activeRequest = null;
  }
  function showRequest(data) {
    var send = data.send;
    if (!send || !send.requestId || !send.link || !send.text) return unavailable();
    if (retiredLinks.has(publicLink(send.link)) || reviewedRequest === send.requestId || (activeRequest && activeRequest.key === send.requestId)) return;
    stopRequest();
    stopReader();
    view = null;
    var state = { key:send.requestId, link:send.link, stop:stop };
    activeRequest = state;
    var timer, observer, visible = false, checks = 0, busy = false, done = false;
    var number, message = send.text;
    var host = window.openai;
    var saved = host && host.widgetState;
    var originalLabel;
    var status = el("p", "soft");
    status.setAttribute("role","status");
    var controls = el("div","go");
    var note = el("p","body");
    var head = letter({from:"To " + data.from, title:"Change request"}, "Draft", false, null, data.title);
    var badge = head.querySelector(".letter-state");
    root.className = "recipient request-card review-actions";
    root.replaceChildren(head);
    if (data.pair) {
      var compare = el("div","comparison");
      if ([data.pair.before,data.pair.after].some(function (s) { return s.length > 40 || s.includes("\n"); }))
        compare.classList.add("wording");
      function side(label, text) {
        var node = el("div");
        node.append(el("span","",label), el("b","",text));
        return node;
      }
      var old = side("Current",data.pair.before);
      originalLabel = old.firstChild;
      compare.append(old,el("span","","→"),side("Requested",data.pair.after));
      root.append(compare);
    } else if (data.changes.length || data.current) {
      var change = el("div","revision");
      if (data.current) {
        originalLabel = el("strong","","Current");
        change.append(originalLabel,el("p","",data.current));
      }
      data.changes.forEach(function (text) { change.append(el("p","",text)); });
      root.append(change);
    }
    var feedback = el("div");
    root.append(note,feedback,status,controls);
    function button(label, action, primary) {
      var b = el("button",primary ? "" : "plain",label);
      b.type = "button";
      b.onclick = action;
      controls.append(b);
      return b;
    }
    function review() {
      note.textContent = message;
      status.className = "soft";
      status.textContent = "Anyone with the agreement link can read this request and the reply.";
      controls.replaceChildren();
      button("Edit message", edit);
      button("Approve & send", approve, true);
    }
    function edit() {
      var input = el("textarea");
      input.setAttribute("aria-label","Message to " + data.from);
      input.rows = 3;
      input.maxLength = 2000;
      input.value = message;
      note.replaceChildren(input);
      controls.replaceChildren();
      button("Cancel", review);
      var next = button("Review request", function () { message = input.value.trim(); review(); }, true);
      input.oninput = function () { next.disabled = !input.value.trim(); };
      input.focus();
    }
    function approve() {
      if (busy || number || activeRequest !== state) return;
      busy = true;
      controls.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
      progressLabel(controls.querySelector("button:not(.plain)"),"Sending…");
      viaHost("ask_sender", Object.assign({}, send, {text:message})).then(function (result) {
        if (activeRequest !== state) return;
        var receipt = result && result.structuredContent;
        if (withdrawn(receipt)) return;
        if (!receipt || !receipt.sent || !Number.isInteger(receipt.ask) || result.isError) {
          if (!result || !result.isError) throw Error();
          busy = false;
          review();
          feedback.replaceChildren(el("p","issue",wordsOf(result)));
          button("Open agreement",function () { openUrl(send.link); });
          return;
        }
        busy = false;
        number = receipt.ask;
        waiting(receipt.senderEmailed === false);
        if (host && host.setWidgetState) {
          Promise.resolve().then(function () {
            return host.setWidgetState({requestKey:state.key,ask:number,message:message});
          }).catch(function () {});
        }
      }).catch(function () {
        if (activeRequest !== state) return;
        busy = false;
        status.textContent = "Couldn’t confirm delivery. Retry the same request or check the agreement.";
        controls.replaceChildren();
        button("Open agreement",function () { openUrl(send.link); });
        button("Retry send",approve,true);
      });
    }
    function stop() {
      clearTimeout(timer);
      if (observer) observer.disconnect();
      document.removeEventListener("visibilitychange", schedule);
    }
    function schedule() {
      clearTimeout(timer);
      if (done || busy || !visible || document.hidden || checks >= 5 || activeRequest !== state) return;
      timer = setTimeout(function () { check(true); }, [15000,30000,60000,90000,120000][checks]);
    }
    function waiting(untold) {
      badge.textContent = "Sent";
      feedback.replaceChildren(el("p","confirmed",untold ? "✓ On the agreement" : "✓ Sent to " + data.from));
      status.textContent = untold ? "Couldn’t confirm an email to " + data.from + ". Let them know directly." : "Waiting for a reply.";
      controls.replaceChildren();
      button("Check for updates",function () { check(false); });
      if (typeof IntersectionObserver === "function") {
        observer = new IntersectionObserver(function (entries) {
          visible = entries[0].isIntersecting;
          schedule();
        });
        observer.observe(root);
        document.addEventListener("visibilitychange",schedule);
      }
    }
    async function check(auto) {
      if (busy || done || activeRequest !== state || (auto && (!visible || document.hidden))) return;
      clearTimeout(timer);
      busy = true;
      if (auto) checks++;
      else status.textContent = "Checking for updates…";
      controls.firstChild.disabled = true;
      try {
        var result = await viaHost("read_agreement",{link:send.link});
        if (activeRequest !== state) return;
        var body = result.structuredContent;
        if (withdrawn(body)) return;
        var latest = body.view;
        var ask = (body.yourPersonAsked || []).find(function (a) { return a.number === number; });
        if (result.isError || !latest.review || !ask || latest.review.revision < send.baseRevision) throw Error();
        var updated = latest.review.revision > send.baseRevision;
        var reply = ask.answer && ask.answer.replied;
        if (!updated && !latest.closed && ask.answer === "waiting") {
          if (!auto) status.textContent = "Still waiting for a reply.";
          return;
        }
        if (updated && originalLabel) originalLabel.textContent = "Original";
        done = updated || latest.closed;
        if (done) stop();
        // A text reply can precede the actual revision. Keep the remaining
        // checks, without rebuilding unchanged controls under the reader.
        else if (auto && badge.textContent === "Answered") return;
        badge.textContent = latest.closedState || (latest.closed ? "Signed" : updated ? "Revision " + latest.review.revision : "Answered");
        if (latest.closedState) feedback.replaceChildren();
        else feedback.replaceChildren(el("p","confirmed", latest.closed ? "Agreement signed" : updated ?
          data.from + " updated the agreement." : "Reply from " + data.from));
        if (reply) feedback.append(el("p","reply",reply));
        status.textContent = latest.closedState ? latest.closed : latest.closed ? "Your copy is ready." : updated ?
          (ask.answer === "waiting" ? "Your request is still open." : "Review the latest terms before signing.") : "The agreement is unchanged.";
        controls.replaceChildren();
        if (!done) button("Check for updates",function () { check(false); });
        button(updated ? "Review revision " + latest.review.revision : "View agreement",function () {
          reviewedRequest = state.key;
          stopRequest();
          root.className = "";
          keep(result._meta);
          draw(latest);
        },true);
      } catch (_) {
        if (activeRequest !== state) return;
        // A denied read must never trigger a loop of host permission prompts.
        checks = 5;
        status.textContent = "Couldn’t check for updates. Try again or open the agreement.";
        controls.replaceChildren();
        button("Check for updates",function () { check(false); });
        button("Open agreement",function () { openUrl(send.link); });
      } finally {
        busy = false;
        if (activeRequest === state && !done) { controls.firstChild.disabled = false; schedule(); }
      }
    }
    if (saved && saved.requestKey === state.key && Number.isInteger(saved.ask) && typeof saved.message === "string") {
      number = saved.ask;
      message = saved.message;
      note.textContent = message;
      waiting();
    } else review();
  }
`;
