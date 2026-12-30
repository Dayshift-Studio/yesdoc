// The connect page: copy buttons, and moving on by itself once the AI connects.
for (const button of document.querySelectorAll("[data-copy]")) {
  let reset = 0;
  button.addEventListener("click", async () => {
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = "Copied";
      button.classList.add("copied");
      reset = setTimeout(() => {
        button.textContent = "Copy";
        button.classList.remove("copied");
      }, 1800);
    } catch {
      button.previousElementSibling?.select();
    }
  });
}
for (const input of document.querySelectorAll(".copy-row input[readonly]")) input.addEventListener("focus", () => input.select());
const wait = document.querySelector("[data-connect-wait]");
if (wait) {
  const look = async () => {
    try {
      const response = await fetch("/connect/status.json", { cache: "no-store", signal: AbortSignal.timeout(10000) });
      if (response.ok && (await response.json()).connected === true) return location.reload();
    } catch {}
    setTimeout(look, 4000);
  };
  setTimeout(look, 4000);
}
