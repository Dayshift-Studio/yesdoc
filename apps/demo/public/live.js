// The live page: when a pick changes, ask the server for the page with those
// picks and swap in its numbers. The server works out every total; nothing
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
    for (const selector of ["#totals", ".items"]) {
      const from = next.querySelector(selector);
      const to = document.querySelector(selector);
      if (!from || !to) return location.assign(`${form.action}?${query}`);
      if (selector === "#totals") to.replaceChildren(...from.childNodes);
      else {
        // Keep the inputs the reader is using; only the amounts change.
        const amounts = to.querySelectorAll(".amount");
        const fresh = from.querySelectorAll(".amount");
        if (amounts.length !== fresh.length) return location.assign(`${form.action}?${query}`);
        amounts.forEach((amount, i) => amount.replaceWith(fresh[i]));
      }
    }
    // A revision or a refused pick shows as a notice on the fresh page.
    if (next.querySelector(".notice.error") || next.querySelector('input[name="rev"]')?.value !== form.elements.rev.value)
      location.assign(`${form.action}?${query}`);
  }

  form.addEventListener("change", (event) => {
    const input = event.target;
    if (input instanceof HTMLInputElement && input.type === "number" && !input.checkValidity()) return input.reportValidity();
    refresh().catch(() => {});
  });
}
