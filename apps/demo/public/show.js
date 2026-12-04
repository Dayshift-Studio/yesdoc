// A screen waiting for an agent to put a draft on it. It asks every second
// or so; when an agent points it at a draft (or moves it to another), the
// live draft takes the whole screen and redraws itself as the agent edits.

const box = document.querySelector("[data-screen]");
if (box) {
  const wait = box.querySelector(".screen-wait");
  const live = box.querySelector(".screen-live");
  const frame = box.querySelector("#screen-frame");
  const open = box.querySelector("#screen-open");
  let shown = box.dataset.draft || "";
  let gap = 1000;
  const look = async () => {
    try {
      const response = await fetch(`/show/${box.dataset.screen}.json`, { headers: { accept: "application/json" }, cache: "no-store" });
      if (response.status === 404) return; // Gone: the page says so on reload.
      const now = await response.json();
      if (now.draftId && now.draftId !== shown) {
        shown = now.draftId;
        const go = () => {
          frame.src = `/live/${shown}?framed=1`;
          open.href = `/live/${shown}`;
          wait.hidden = true;
          live.hidden = false;
        };
        if (document.startViewTransition) document.startViewTransition(go);
        else go();
      }
      gap = now.draftId ? 4000 : 1000;
    } catch {
      gap = Math.min(gap * 2, 8000);
    }
    setTimeout(look, document.hidden ? 4000 : gap);
  };
  setTimeout(look, gap);
}
