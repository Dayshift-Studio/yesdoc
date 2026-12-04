// The business side's small touches: copy buttons, the upload drop zone, and
// the phone menu closing when you tap elsewhere. Everything works without it.

for (const button of document.querySelectorAll("[data-copy-button]")) {
  const source = button.parentElement?.querySelector("[data-copy-text]");
  if (!source) continue;
  const label = button.textContent;
  button.addEventListener("click", async () => {
    const text = "value" in source ? source.value : source.textContent;
    try {
      await navigator.clipboard.writeText(text.trim());
      button.textContent = "Copied";
    } catch {
      // No clipboard here: select it so it can be copied by hand.
      if ("select" in source) source.select();
      else getSelection()?.selectAllChildren(source);
      button.textContent = "Selected";
    }
    setTimeout(() => (button.textContent = label), 1800);
  });
}

// A readonly link selects itself whole when clicked.
for (const input of document.querySelectorAll("input.copy[readonly]")) input.addEventListener("focus", () => input.select());

const zone = document.querySelector(".dropzone");
const file = zone?.querySelector("input[type=file]");
const chosen = document.querySelector("[data-file]");
if (zone && file) {
  for (const type of ["dragenter", "dragover"]) zone.addEventListener(type, () => zone.classList.add("over"));
  for (const type of ["dragleave", "drop"]) zone.addEventListener(type, () => zone.classList.remove("over"));
  file.addEventListener("change", () => {
    if (!chosen) return;
    const one = file.files?.[0];
    chosen.hidden = !one;
    chosen.textContent = one ? `${one.name} · ${Math.max(1, Math.round(one.size / 1024))} KB` : "";
  });
}

const menu = document.querySelector(".app-menu");
if (menu) {
  document.addEventListener("click", (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  });
}
