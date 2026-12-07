// The connect page: copy buttons, and moving on by itself once the AI connects.
for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = "Copied";
      setTimeout(() => (button.textContent = "Copy"), 1800);
    } catch {
      button.previousElementSibling?.select();
    }
  });
}
const wait = document.querySelector("[data-connect-wait]");
if (wait) {
  const look = async () => {
    try {
      const got = await (await fetch("/connect/status.json", { cache: "no-store" })).json();
      if (got.connected) return location.reload();
    } catch {}
    setTimeout(look, 4000);
  };
  setTimeout(look, 4000);
}
