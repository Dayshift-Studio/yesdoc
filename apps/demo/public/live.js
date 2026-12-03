// The live page: when an answer changes, ask the server for the page with those
// answers and swap in its numbers and what is left to answer. The server works out every total; nothing
// is added up here. Without this script the "Update the total" button does
// the same with a page load.

const form = document.querySelector("form[data-live]");
if (form) {
  form.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
  let latest = 0;

  async function refresh() {
    const mine = ++latest;
    const query = new URLSearchParams(new FormData(form));
    const response = await fetch(`${form.action}?${query}`, { headers: { Accept: "text/html" } });
    if (mine !== latest || !response.ok) return;
    const next = new DOMParser().parseFromString(await response.text(), "text/html");
    const reload = () => location.assign(`${form.action}?${query}`);
    // Keep the inputs the reader is using; only the numbers and what is left change.
    for (const selector of ["#totals", "#todo"]) {
      const from = next.querySelector(selector);
      const to = document.querySelector(selector);
      if (Boolean(from) !== Boolean(to)) return reload();
      if (from && to) to.replaceChildren(...from.childNodes);
    }
    // A schedule's amounts and dates follow the answers.
    for (const schedule of form.querySelectorAll(".schedule[id]")) {
      const fresh = next.getElementById(schedule.id);
      if (fresh) schedule.replaceChildren(...fresh.cloneNode(true).childNodes);
    }
    const amounts = form.querySelectorAll(".amount");
    const fresh = next.querySelectorAll("form[data-live] .amount");
    if (amounts.length !== fresh.length) return reload();
    amounts.forEach((amount, i) => amount.replaceWith(fresh[i]));
    // A part shown only while something is picked appears or goes, and asks nothing while it is gone.
    for (const box of form.querySelectorAll(".when[id]")) {
      const off = next.getElementById(box.id)?.hasAttribute("hidden") ?? true;
      box.toggleAttribute("hidden", off);
      box.querySelector("fieldset.when-box")?.toggleAttribute("disabled", off);
    }
    // The mark on a question goes once it is answered.
    for (const ask of form.querySelectorAll(".ask[id]"))
      ask.classList.toggle("open", Boolean(next.getElementById(ask.id)?.classList.contains("open")));
    // A revision or a refused answer shows as a notice on the fresh page.
    if (
      next.querySelector(".notice.error, .problem") ||
      document.querySelector(".problem") ||
      next.querySelector('input[name="rev"]')?.value !== form.elements.rev.value
    )
      reload();
  }

  form.addEventListener("change", (event) => {
    const input = event.target;
    if (input instanceof HTMLInputElement && (input.type === "number" || input.type === "date") && input.value !== "" && !input.checkValidity()) return input.reportValidity();
    refresh().catch(() => {});
  });
}
