// Track a new authorization for the selected host only.
for (const button of document.querySelectorAll("[data-copy]")) {
  let reset = 0;
  button.addEventListener("click", async () => {
    clearTimeout(reset);
    const field = button.previousElementSibling;
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = "Copied";
      button.classList.add("copied");
    } catch {
      // A browser can deny clipboard access. Leave the full text selected
      // and ready for a manual copy without claiming it was copied.
      field.focus();
      field.select();
      button.textContent = "Selected";
    }
    reset = setTimeout(() => {
      button.textContent = "Copy";
      button.classList.remove("copied");
    }, 1800);
  });
}
for (const field of document.querySelectorAll(".copy-row textarea")) field.addEventListener("focus", () => field.select());
const setup = document.querySelector("[data-setup]");
if (setup) {
  const wait = setup.querySelector("[data-connect-wait]");
  const retry = setup.querySelector("[data-retry]");
  const known = new Set(setup.dataset.known.split(","));
  let timer, generation = 0;
  const watch = () => {
    clearTimeout(timer);
    const turn = ++generation;
    const panel = setup.querySelector("[data-provider][open]");
    const provider = panel?.dataset.provider;
    retry.hidden = true;
    wait.textContent = "";
    if (!provider) return;
    panel.querySelector(".connect-steps").append(wait.parentElement);
    const until = Date.now() + 120000;
    wait.textContent = "Waiting for a new connection…";
    async function check() {
      try {
        const res = await fetch("/connect/status.json", { cache: "no-store", signal: AbortSignal.timeout(10000) });
        if (!res.ok) throw Error();
        const result = await res.json();
        if (turn !== generation) return;
        if (result.reference !== setup.dataset.reference) {
          location.reload();
          return;
        }
        const added = result.connections.find(g => !known.has(g.id) && (provider === "other" || g.mark === provider));
        if (added) {
          // Compare to the grants present on arrival. Reopening this panel
          // should recheck the same grant, including whether it was revoked.
          wait.textContent = added.name + " authorized. Return to your chat and select YesDoc.";
          return;
        }
        if (Date.now() < until) {
          timer = setTimeout(check, 4000);
          return;
        }
        wait.textContent = "No new connection yet. If you already have YesDoc, continue in your chat.";
      } catch {
        if (turn !== generation) return;
        wait.textContent = "We couldn’t check your connection.";
      }
      retry.hidden = false;
    }
    timer = setTimeout(check, 2000);
  };
  setup.querySelectorAll("[data-provider]").forEach(panel => panel.addEventListener("toggle", watch));
  retry.addEventListener("click", watch);
}
