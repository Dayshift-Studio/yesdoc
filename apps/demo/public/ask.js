// Private questions about a clause. One small panel opens where the reader
// asks, with that clause already chosen. It sits outside the signing form, so
// asking never moves a choice, an answer or the total.
(() => {
  const panel = document.getElementById("ask-panel");
  // The icons only show when they work.
  if (!panel?.showPopover) return;
  const paper = panel.closest(".paper");
  paper.classList.add("can-ask");

  const form = panel.querySelector("form");
  const field = form.querySelector("textarea");
  const about = panel.querySelector("[data-ask-about]");
  const threads = panel.querySelector("[data-ask-threads]");
  const problem = panel.querySelector("[data-ask-problem]");
  const send = form.querySelector("button");
  const buttons = [...paper.querySelectorAll("[data-ask]")];
  const drafts = new Map();
  let opener;
  let closed = { opener: undefined, at: 0 };

  // Level each icon with its clause's first line: on a branded sheet the space above a part is inside its box.
  function level() {
    const moves = buttons.map((button) => {
      const box = button.parentElement;
      const first = box.querySelector(".when-box > *") ?? box.firstElementChild;
      if (!first || first === button || !button.dataset.ask) return 0;
      return Math.max(0, Math.round(first.getBoundingClientRect().top - box.getBoundingClientRect().top));
    });
    for (const [i, button] of buttons.entries()) button.style.marginTop = moves[i] ? `${moves[i]}px` : "";
  }
  new ResizeObserver(level).observe(paper);
  level();

  const shown = () => [...(threads?.children ?? [])].filter((one) => !one.hidden);
  const waits = () => Boolean(threads?.querySelector("[data-waiting]"));

  /** Only the questions about the open clause. The whole agreement lists them all. */
  function sift() {
    const at = opener?.dataset.ask ?? "";
    for (const one of threads?.children ?? []) {
      one.hidden = Boolean(at) && one.dataset.about !== at;
      const label = one.querySelector("[data-thread-about]");
      if (label) label.hidden = Boolean(at);
    }
  }

  // Beside the clause when there is room, else just under it, so its words stay readable. A phone gets a sheet along the bottom (style.css).
  function place() {
    panel.style.cssText = "";
    if (!opener || matchMedia("(max-width: 40rem)").matches) return lift();
    const icon = opener.getBoundingClientRect();
    const clause = opener.closest(".clause");
    const next = clause?.nextElementSibling;
    const end = (next?.classList.contains("follows") ? next : clause)?.getBoundingClientRect().bottom ?? icon.bottom;
    const room = document.documentElement.clientWidth;
    const wide = panel.offsetWidth;
    const beside = icon.right + 10 + wide + 12 <= room;
    const header = !clause;
    const left = beside && !header ? icon.right + 10 : Math.max(12, Math.min(header ? icon.left : icon.right - wide, room - wide - 12));
    let top = beside && !header ? icon.top - 8 : (header ? icon.bottom : Math.min(end, icon.bottom + innerHeight * .4)) + 8;
    // Never below the fold, where nobody would see it open.
    top = Math.max(12, Math.min(top, innerHeight - panel.offsetHeight - 12));
    panel.style.left = `${left + scrollX}px`;
    panel.style.top = `${top + scrollY}px`;
  }
  // Keep the phone's sheet above the keyboard.
  function lift() {
    const seen = window.visualViewport;
    if (!seen || !matchMedia("(max-width: 40rem)").matches) return;
    panel.style.bottom = `${Math.max(0, innerHeight - seen.height - seen.offsetTop)}px`;
    panel.style.maxHeight = `${Math.round(seen.height * .85)}px`;
  }

  function open(button) {
    opener = button;
    about.textContent = button.dataset.clause;
    if (form.elements.about) form.elements.about.value = button.dataset.ask;
    field.value = drafts.get(button.dataset.ask) ?? "";
    if (problem) problem.hidden = true;
    sift();
    link();
    panel.showPopover();
    place();
    // With something to read, the keyboard would only cover it.
    if (!shown().length) field.focus({ preventScroll: true });
    else panel.querySelector("[data-ask-close]").focus({ preventScroll: true });
  }

  paper.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-ask]");
    if (!button) return;
    // Pressing outside closes the panel first. Pressing its own icon again should leave it closed.
    if (closed.opener === button && Date.now() - closed.at < 400) return;
    open(button);
  });
  panel.querySelector("[data-ask-close]").addEventListener("click", () => panel.hidePopover());
  panel.addEventListener("toggle", (event) => {
    if (event.newState !== "closed") return;
    closed = { opener, at: Date.now() };
    if (document.activeElement === document.body || panel.contains(document.activeElement)) opener?.focus({ preventScroll: true });
  });
  field.addEventListener("input", () => {
    drafts.set(opener.dataset.ask, field.value);
    link();
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && send) form.requestSubmit(send);
  });
  addEventListener("resize", () => panel.matches(":popover-open") && place());
  window.visualViewport?.addEventListener("resize", () => panel.matches(":popover-open") && lift());

  // No AI connected: the question goes with the reader into their own chat, and nowhere else.
  function link() {
    const links = form.querySelectorAll("[data-ask-open]");
    if (!links.length || !opener) return;
    const clause = opener.dataset.clause.replace(/["“”]/g, "'");
    const question = field.value.trim() || "What does this mean for me?";
    const say = `${form.dataset.askLink}\n\nAbout the part “${clause}”: ${question}`;
    for (const one of links) one.href = one.dataset.askOpen + encodeURIComponent(say);
  }
  if (!threads) {
    form.addEventListener("submit", (event) => event.preventDefault());
    return;
  }

  /** Redraws the questions and each icon from what the server holds. */
  function show(got) {
    threads.innerHTML = got.threads;
    sift();
    for (const button of buttons) {
      const at = button.dataset.ask;
      const here = got.asks.filter((ask) => ask.at === at);
      if (at) button.dataset.state = !here.length ? "" : here.some((ask) => !ask.answered) ? "waiting" : "answered";
      const count = button.querySelector("[data-ask-count]");
      if (count) {
        count.textContent = got.asks.length;
        count.hidden = !got.asks.length;
      }
    }
    if (panel.matches(":popover-open")) place();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (send.disabled) return;
    const at = opener.dataset.ask;
    const body = new URLSearchParams(new FormData(form));
    body.set("to", "agent:");
    const label = send.textContent;
    send.disabled = true;
    send.textContent = "Saving…";
    problem.hidden = true;
    try {
      const response = await fetch(form.action, { method: "POST", headers: { Accept: "application/json" }, body });
      const got = await response.json();
      if (!response.ok) throw new Error(got.problem);
      drafts.delete(at);
      if (opener.dataset.ask === at) field.value = "";
      show(got);
      wait();
    } catch (error) {
      // A failed fetch has the browser's own words, which mean nothing to a reader.
      const known = error instanceof Error && !(error instanceof TypeError) && !(error instanceof SyntaxError) && error.message;
      problem.textContent = known || "Your question wasn’t saved. Try again.";
      problem.hidden = false;
      place();
    }
    send.disabled = false;
    send.textContent = label;
  });

  // An answer comes when the reader's AI next checks YesDoc. Look now and then, and at once when they come back from asking it to.
  let delay = 8000;
  let timer = 0;
  let last = "";
  async function look() {
    try {
      const response = await fetch(location.pathname.replace(/\/$/, "") + "/agent.json", { cache: "no-store" });
      const got = response.ok ? await response.json() : undefined;
      const now = got && JSON.stringify(got.asks);
      if (got && now !== last && !send.disabled) {
        last = now;
        show(got);
      }
    } catch { /* The next look may reach it. */ }
    delay = Math.min(delay * 1.3, 60000);
    schedule();
  }
  function schedule() {
    clearTimeout(timer);
    if (waits()) timer = setTimeout(look, delay);
  }
  function wait() {
    delay = 8000;
    schedule();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || !waits()) return;
    delay = 8000;
    clearTimeout(timer);
    look();
  });
  wait();

  // A link to one question opens it.
  const linked = /^#q-[\w-]+$/.test(location.hash) && threads.querySelector(location.hash);
  if (linked) open(buttons.find((button) => button.dataset.ask === linked.dataset.about) ?? buttons.find((button) => !button.dataset.ask));
})();
