// Use the server's preview for every amount and date. Leave the reader's
// controls in place so a response cannot interrupt someone typing.
const form = document.querySelector("form[data-live]");
if (form) {
  const manual = form.querySelector("[data-update]")?.closest("p");
  const error = form.querySelector("[data-update-error]");
  if (manual) manual.hidden = true;
  let latest = 0;

  async function refresh() {
    const mine = ++latest;
    const body = new URLSearchParams(new FormData(form));
    let next;
    try {
      const response = await fetch(form.action, { method: "POST", body, headers: { Accept: "text/html" } });
      if (mine !== latest) return;
      if (response.status === 410) return location.replace(form.action);
      if (!response.ok) throw new Error();
      next = new DOMParser().parseFromString(await response.text(), "text/html");
    } catch {
      if (mine !== latest) return;
      if (error) error.hidden = false;
      if (manual) manual.hidden = false;
      return;
    }
    if (mine !== latest) return;
    if (error) error.hidden = true;
    if (manual) manual.hidden = true;

    // Never transfer answers to changed terms or leave an old signing
    // button on a document that was paused, frozen or signed elsewhere.
    const freshForm = next.querySelector("form[data-live]");
    if (!freshForm || freshForm.elements.rev.value !== form.elements.rev.value || freshForm.dataset.review !== form.dataset.review)
      return location.replace(form.action);
    // Full validation notices need the page. Submit only the preview form,
    // never the separate Continue to sign action.
    if (next.querySelector(".notice.error:not([hidden]), .problem") || document.querySelector(".problem")) return form.submit();

    for (const box of form.querySelectorAll(".when[id]")) {
      const fresh = next.getElementById(box.id);
      if (!fresh) return form.submit();
      if (box.hidden !== fresh.hidden) {
        // Restoring a question also restores the answer used for this
        // preview. An old, hidden input must not disagree with the terms.
        box.replaceWith(fresh.cloneNode(true));
      }
    }
    for (const output of form.querySelectorAll("[data-live-output]")) {
      const fresh = next.getElementById(output.id);
      if (!fresh) return form.submit();
      const changed = output.textContent !== fresh.textContent;
      output.className = fresh.className;
      output.replaceChildren(...fresh.childNodes);
      if (changed && (output.id === "totals" || output.id === "next-total" || output.id === "change-total")) {
        output.classList.remove("flash");
        void output.offsetWidth;
        output.classList.add("flash");
      }
    }
    for (const ask of form.querySelectorAll(".ask[id]"))
      ask.classList.toggle("open", Boolean(next.getElementById(ask.id)?.classList.contains("open")));
  }

  // What the reader picked and typed stays with this tab, so a reload never
  // puts the price and the answers back to how they started. It is kept out of
  // the address, which people share. It comes back only over the same starting
  // page: a new revision, or answers settled elsewhere, start clean.
  const spot = `yesdoc:picks:${location.pathname}`;
  const mine = (input) => input.name && input.type !== "hidden" && !input.name.startsWith("q.") && !/^(submit|button)$/.test(input.type);
  const inputs = () => [...form.elements].filter((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && mine(el));
  const ticks = (input) => input.type === "checkbox" || input.type === "radio";
  const startedAs = JSON.stringify([
    form.elements.rev.value, form.dataset.review, form.elements.as?.value ?? "",
    ...inputs().map((input) => [input.name, input.value && ticks(input) ? `${input.value}:${input.defaultChecked}` : input.defaultValue]),
  ]);
  function keep() {
    const now = inputs().map((input) => [input.name, ticks(input) ? input.value : null, ticks(input) ? input.checked : input.value]);
    try { sessionStorage.setItem(spot, JSON.stringify({ startedAs, now })); } catch { /* Storage is off: the page still works. */ }
  }
  function restore() {
    let kept;
    try { kept = JSON.parse(sessionStorage.getItem(spot)); } catch { return; }
    if (kept?.startedAs !== startedAs || !Array.isArray(kept.now)) return;
    let moved = false;
    for (const input of inputs()) {
      const was = kept.now.find(([name, value]) => name === input.name && (value === null || value === input.value));
      if (!was) continue;
      const key = ticks(input) ? "checked" : "value";
      input[key] = was[2];
      // Some browsers put the inputs back themselves, but never the total.
      if (input[key] !== input[ticks(input) ? "defaultChecked" : "defaultValue"]) moved = true;
    }
    if (moved) refresh();
  }
  form.addEventListener("input", keep);
  form.addEventListener("change", keep);

  let timer = 0;

  form.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "number") return;
    clearTimeout(timer);
    if (input.value === "" || !input.checkValidity()) return;
    timer = setTimeout(refresh, 250);
  });

  form.addEventListener("change", (event) => {
    clearTimeout(timer);
    const input = event.target;
    if (input instanceof HTMLInputElement && (input.type === "number" || input.type === "date") && input.value !== "" && !input.checkValidity()) return input.reportValidity();
    refresh();
  });

  // When a required field is missed, keep it centered in view above the sticky bottom dock.
  let scrolled = false;
  form.addEventListener("invalid", (event) => {
    if (scrolled) return;
    scrolled = true;
    requestAnimationFrame(() => (scrolled = false));
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const ask = target.closest(".ask, .item") ?? target;
    ask.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    ask.classList.remove("nudge");
    void ask.offsetWidth;
    ask.classList.add("nudge");
  }, true);

  // Prevent accidental double-submits when continuing to sign.
  form.addEventListener("submit", (event) => {
    // A late preview response must not take over the next page.
    ++latest;
    clearTimeout(timer);
    const submitter = event.submitter;
    if (!(submitter instanceof HTMLButtonElement) || submitter.formMethod !== "post") return;
    if (submitter.disabled) return event.preventDefault();
    const label = submitter.textContent;
    submitter.dataset.label = label;
    submitter.disabled = true;
    submitter.textContent = "Continuing…";
  });
  window.addEventListener("pageshow", () => {
    for (const button of form.querySelectorAll("button[data-label]")) {
      button.disabled = false;
      button.textContent = button.dataset.label;
    }
  });
  restore();
}
