// Use the server's preview for every amount and date. Leave the reader's
// controls in place so a response cannot interrupt someone typing.
const form = document.querySelector("form[data-live]");
if (form) {
  const manual = form.querySelector("[data-update]")?.closest("p");
  const error = form.querySelector("[data-update-error]");
  if (manual) manual.hidden = true;
  let latest = 0;
  let request;
  const continueButtons = form.querySelectorAll('button[formmethod="post"]');
  function hold(locked) {
    for (const button of continueButtons) button.disabled = locked;
  }

  async function refresh(affectsTerms = true) {
    const mine = ++latest;
    request?.abort();
    const controller = request = new AbortController();
    const deadline = setTimeout(() => controller.abort(), 15000);
    form.setAttribute("aria-busy", "true");
    if (affectsTerms) hold(true);
    const query = new URLSearchParams(new FormData(form));
    const url = `${form.action}?${query}`;
    let next;
    try {
      const response = await fetch(url, { signal: request.signal, cache: "no-store", headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error();
      next = new DOMParser().parseFromString(await response.text(), "text/html");
      if (!next.querySelector("article.paper")) throw new Error("Missing agreement");
    } catch {
      if (mine !== latest) return;
      hold(true);
      if (error) error.hidden = false;
      if (manual) manual.hidden = false;
      return;
    } finally {
      clearTimeout(deadline);
      if (mine === latest) form.removeAttribute("aria-busy");
    }
    if (mine !== latest) return;
    if (error) error.hidden = true;
    if (manual) manual.hidden = true;

    // Revisions, validation errors and a document signed in another window
    // need the whole new page, with its notices and controls.
    if (
      next.querySelector(".notice.error:not([hidden]), .problem") ||
      document.querySelector(".problem") ||
      next.querySelector('form[data-live] input[name="rev"]')?.value !== form.elements.rev.value
    ) return location.assign(url);

    for (const box of form.querySelectorAll(".when[id]")) {
      const fresh = next.getElementById(box.id);
      if (!fresh) return location.assign(url);
      if (box.hidden !== fresh.hidden) {
        // Restoring a question also restores the answer used for this
        // preview. An old, hidden input must not disagree with the terms.
        box.replaceWith(fresh.cloneNode(true));
      }
    }
    for (const output of form.querySelectorAll("[data-live-output]")) {
      const fresh = next.getElementById(output.id);
      if (!fresh) return location.assign(url);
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
    hold(false);
  }

  let timer = 0;

  form.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "number") return;
    clearTimeout(timer);
    // Discard older results as soon as the value changes, even during
    // the debounce delay. An emptied optional number also changes terms.
    latest++;
    request?.abort();
    form.removeAttribute("aria-busy");
    hold(true);
    if (!input.validity.valid) return;
    timer = setTimeout(refresh, 250);
  });

  form.addEventListener("change", (event) => {
    clearTimeout(timer);
    const input = event.target;
    if (input instanceof HTMLInputElement && (input.type === "number" || input.type === "date") && input.value !== "" && !input.checkValidity()) return input.reportValidity();
    // Text blurs when the signer presses Continue. Disabling that button
    // during the blur would swallow their click.
    refresh(input instanceof HTMLInputElement && ["date", "number", "checkbox", "radio"].includes(input.type));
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
    const submitter = event.submitter;
    if (submitter?.hasAttribute("data-update")) {
      event.preventDefault();
      clearTimeout(timer);
      refresh();
      return;
    }
    if (!(submitter instanceof HTMLButtonElement) || submitter.formMethod !== "post") return;
    if (submitter.disabled) return event.preventDefault();
    latest++;
    request?.abort();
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
}
