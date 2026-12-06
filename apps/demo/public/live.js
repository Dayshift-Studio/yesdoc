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
    const query = new URLSearchParams(new FormData(form));
    const url = `${form.action}?${query}`;
    let next;
    try {
      const response = await fetch(url, { headers: { Accept: "text/html" } });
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
      output.className = fresh.className;
      output.replaceChildren(...fresh.childNodes);
    }
    for (const ask of form.querySelectorAll(".ask[id]"))
      ask.classList.toggle("open", Boolean(next.getElementById(ask.id)?.classList.contains("open")));
  }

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
}
