// Use the server's preview for every amount and date. Leave the reader's
// controls in place so a response cannot interrupt someone typing.
const form = document.querySelector("form[data-live]");
if (form) {
  const manual = form.querySelector("[data-update]")?.closest("p");
  const error = form.querySelector("[data-update-error]");
  if (manual) manual.hidden = true;
  let latest = 0;

  // A quantity that can't be used gives no price. Say so beside it, and take
  // the old amounts away, so they are never read as the price of what was typed.
  function badQuantities() {
    let bad = false;
    for (const input of form.querySelectorAll('input[type="number"][name^="qty."]')) {
      const wrong = input.willValidate && !input.checkValidity();
      let says = input.closest(".detail")?.querySelector(".qty-wrong");
      if (wrong && !says) {
        says = document.createElement("span");
        says.className = "qty-wrong";
        says.id = `wrong-${input.name}`;
        says.setAttribute("role", "alert");
        says.textContent = `Enter a whole number from ${input.min} to ${input.max}.`;
        input.closest(".detail")?.append(says);
        input.setAttribute("aria-describedby", says.id);
      }
      if (!wrong) {
        says?.remove();
        input.removeAttribute("aria-describedby");
      }
      if (wrong) input.setAttribute("aria-invalid", "true");
      else input.removeAttribute("aria-invalid");
      if (wrong) {
        bad = true;
        const amount = document.getElementById(`amount-${input.name.slice(4)}`);
        if (amount) amount.textContent = "—";
      }
    }
    if (bad)
      for (const sum of form.querySelectorAll("#totals dd, #next-total strong, #change-total div:last-child dd, .schedule[data-live-output] .amount")) sum.textContent = "—";
    return bad;
  }

  async function refresh() {
    const mine = ++latest;
    if (badQuantities()) return;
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
  // A request that comes back with an error is shown at its own address, so
  // the agreement's address names the spot.
  const spot = `yesdoc:picks:${new URL(form.action).pathname}`;
  const mine = (input) => input.name && input.type !== "hidden" && !input.name.startsWith("q.") && !/^(submit|button)$/.test(input.type);
  const inputs = () => [...form.elements].filter((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && mine(el));
  const ticks = (input) => input.type === "checkbox" || input.type === "radio";
  // Waiting on a request, or opening the link as a named signer, changes
  // nothing about the terms, so neither is part of the starting page.
  const startedAs = JSON.stringify([
    form.elements.rev.value, form.dataset.review.split("-")[0],
    ...inputs().map((input) => [input.name, input.value && ticks(input) ? `${input.value}:${input.defaultChecked}` : input.defaultValue]),
  ]);
  const notice = form.querySelector("[data-kept]");
  const rev = form.elements.rev.value;
  /** Choices made on an earlier revision, until the reader takes them back or moves on. */
  let earlier;
  function keep() {
    const now = inputs().map((input) => [input.name, ticks(input) ? input.value : null, ticks(input) ? input.checked : input.value]);
    try { sessionStorage.setItem(spot, JSON.stringify({ startedAs, rev, now, ...(earlier ? { earlier } : {}) })); } catch { /* Storage is off: the page still works. */ }
  }
  const keptFor = (input, rows) => rows.find(([name, value]) => name === input.name && (value === null || value === input.value));
  function put(rows, only = () => true) {
    let moved = false;
    for (const input of inputs()) {
      const was = only(input) && keptFor(input, rows);
      if (!was) continue;
      const key = ticks(input) ? "checked" : "value";
      input[key] = was[2];
      // Some browsers put the inputs back themselves, but never the total.
      if (input[key] !== input[ticks(input) ? "defaultChecked" : "defaultValue"]) moved = true;
    }
    if (moved) refresh();
  }
  // A new revision starts clean, and says what that undid. Statements are
  // about the terms as they stood, so those are always ticked again.
  const carries = (input) => !input.name.startsWith("ack.");
  const nameOf = (input) => {
    const said = /^(on|qty)\./.test(input.name) ? input.closest(".card-pick, .item")?.querySelector(".text")
      : input.name.startsWith("field.") ? input.closest("label")?.querySelector("span") : input.closest("fieldset")?.querySelector("legend");
    return said?.firstChild?.textContent.replace(/[:?]?\s*(pick one)?\s*$/, "").trim();
  };
  function offerEarlier() {
    const lost = earlier ? inputs().filter((input) => {
      const was = carries(input) && keptFor(input, earlier);
      return was && was[2] !== (ticks(input) ? input.checked : input.value) && !(input.type === "radio" && !was[2]);
    }) : [];
    const names = [...new Set(lost.map(nameOf).filter(Boolean))];
    if (!notice || !names.length) {
      earlier = undefined;
      return;
    }
    notice.querySelector("[data-kept-list]").textContent = names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
    notice.hidden = false;
    notice.querySelector("button").addEventListener("click", () => {
      const rows = earlier;
      earlier = undefined;
      notice.hidden = true;
      put(rows, carries);
      refresh();
      keep();
    }, { once: true });
  }
  function restore() {
    let kept;
    try { kept = JSON.parse(sessionStorage.getItem(spot)); } catch { return; }
    if (!Array.isArray(kept?.now)) return;
    if (kept.startedAs === startedAs) {
      earlier = kept.earlier;
      put(kept.now);
    } else if (kept.rev !== undefined && kept.rev !== rev) earlier = kept.earlier ?? kept.now;
    if (earlier) {
      offerEarlier();
      if (earlier) keep();
    }
  }
  form.addEventListener("input", keep);
  form.addEventListener("change", keep);

  let timer = 0;

  form.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "number") return;
    clearTimeout(timer);
    if (input.name.startsWith("qty.") && badQuantities()) return void ++latest;
    if (input.value === "" || !input.checkValidity()) return;
    timer = setTimeout(refresh, 250);
  });

  form.addEventListener("change", (event) => {
    clearTimeout(timer);
    const input = event.target;
    // A line that is left out needs no quantity: an unusable one goes back to where it started.
    if (input instanceof HTMLInputElement && input.name.startsWith("on.") && !input.checked) {
      const qty = form.elements[`qty.${input.name.slice(3)}`];
      if (qty instanceof HTMLInputElement && !qty.checkValidity()) {
        qty.value = qty.defaultValue;
        keep();
      }
    }
    if (input instanceof HTMLInputElement && (input.type === "number" || input.type === "date") && !input.name.startsWith("qty.") && input.value !== "" && !input.checkValidity()) return input.reportValidity();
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
