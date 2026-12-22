// A question waits for the person's own agent. Its answer replaces the initial excerpt in the private review.
const waiting = new Map([...document.querySelectorAll("[data-agent-wait]")].map((el) => [el.dataset.agentWait, el]));
const json = location.pathname.replace(/\/$/, "") + "/agent.json";
let delay = 8000;
async function look() {
  try {
    const got = await (await fetch(json, { cache: "no-store" })).json();
    for (const ask of got.asks ?? []) {
      const el = waiting.get(ask.id);
      if (!el || !ask.answer) continue;
      el.parentElement.querySelector(".quick")?.remove();
      const said = el.querySelector("[data-when-answered]");
      if (said) said.textContent = said.dataset.whenAnswered;
      el.lastElementChild.textContent = ask.answer;
      el.classList.remove("waiting");
      el.classList.add("arrived");
      el.removeAttribute("data-agent-wait");
      waiting.delete(ask.id);
    }
  } catch {}
  if (waiting.size) setTimeout(look, (delay = Math.min(delay * 1.3, 60000)));
}
if (waiting.size) setTimeout(look, delay);
