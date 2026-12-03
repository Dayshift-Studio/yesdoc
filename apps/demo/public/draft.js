// A draft's live page: it redraws when the assistant edits the draft, and
// when the person tries a choice. The server draws every version; nothing is
// worked out here. What changed in the last edit comes marked from the
// server, and is lit up and brought into view.

const at = () => document.querySelector("[data-draft]");
const start = at();
if (start) {
  const id = start.dataset.draft;
  let rev = Number(start.dataset.rev);
  let busy = false;
  let wanted = false;
  document.documentElement.classList.add("drafting");

  const picks = () => {
    const form = document.querySelector("form[data-live]");
    return form ? new URLSearchParams(new FormData(form)) : new URLSearchParams();
  };

  async function redraw(edited) {
    if (busy) return void (wanted = true);
    busy = true;
    try {
      const query = picks();
      // Inside YesDoc's own chat the page is drawn without its chrome; keep it that way.
      if (new URLSearchParams(location.search).get("framed") === "1") query.set("framed", "1");
      const response = await fetch(`/live/${id}?${query}`, { headers: { Accept: "text/html" }, cache: "no-store" });
      if (!response.ok) return;
      const next = new DOMParser().parseFromString(await response.text(), "text/html");
      const paper = next.querySelector("article.paper");
      const here = document.querySelector("article.paper");
      if (!paper || !here) return location.reload();
      // Keep the field being typed in, if it is still there.
      const focused = document.activeElement && document.activeElement.name;
      here.replaceWith(paper);
      rev = Number(at()?.dataset.rev ?? rev);
      if (focused) paper.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
      paper.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
      if (edited) {
        const first = paper.querySelector("em.changed");
        first?.closest("li, fieldset, .ask, .schedule, .part-text, h2, p")?.scrollIntoView({ block: "center", behavior: "smooth" });
      } else paper.querySelectorAll("em.changed").forEach((mark) => mark.classList.add("seen"));
    } finally {
      busy = false;
      if (wanted) {
        wanted = false;
        redraw(false);
      }
    }
  }

  async function tick() {
    try {
      const response = await fetch(`/live/${id}/rev`, { cache: "no-store" });
      if (response.ok) {
        const now = (await response.json()).rev;
        if (now !== rev) await redraw(true);
      }
    } catch {
      // Offline for a moment: try again on the next tick.
    }
    setTimeout(tick, document.hidden ? 5000 : 900);
  }
  setTimeout(tick, 900);

  document.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
  // The person tries a choice: keep it for the assistant, then redraw with it.
  document.addEventListener("change", (event) => {
    const form = event.target instanceof Element && event.target.closest("form[data-live]");
    if (!form) return;
    fetch(`/live/${id}/tried`, { method: "POST", body: picks() }).catch(() => {});
    redraw(false);
  });
  document.addEventListener("submit", (event) => {
    if (event.target instanceof Element && event.target.matches("form[data-live]")) {
      event.preventDefault();
      redraw(false);
    }
  });
}
