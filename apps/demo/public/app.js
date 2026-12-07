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

// The emailed code. However it arrives (typed, pasted on its own or with the
// email's words around it, or filled in by the phone from Mail), the box keeps
// the six digits, and the sign-in carries on by itself once it has them.
for (const box of document.querySelectorAll("input[data-code]")) {
  let sent = false;
  const tidy = () => {
    const digits = box.value.replace(/\D/g, "");
    // A pasted email holds other numbers too: take the first six-digit run.
    const found = /(?:^|\D)(\d{3})[\s-]?(\d{3})(?!\d)/.exec(box.value);
    const code = digits.length === 6 ? digits : found ? found[1] + found[2] : digits.slice(0, 6);
    if (box.value !== code) box.value = code;
    if (code.length === 6 && box.hasAttribute("data-code-submit") && !sent) {
      sent = true;
      box.form?.requestSubmit();
    }
  };
  box.addEventListener("input", tidy);
  box.addEventListener("paste", () => setTimeout(tidy, 0));
  box.form?.addEventListener("submit", () => (sent = true));
  window.addEventListener("pageshow", () => (sent = false));
  if (box.value) tidy();
}

// Waiting for the code: opening the email's link in another tab of this
// browser signs this one in too, so the person carries on where they were.
const waiting = document.querySelector("form[data-wait-for-link]");
if (waiting) {
  const then = waiting.getAttribute("data-wait-for-link") || "/business";
  const started = Date.now();
  let timer = 0;
  const check = async () => {
    clearTimeout(timer);
    if (Date.now() - started > 15 * 60_000) return;
    try {
      const response = await fetch("/business/signin/check", { cache: "no-store", credentials: "same-origin" });
      if (response.ok && (await response.json()).signedIn) return location.assign(then);
    } catch {
      // Offline for a moment: try again shortly.
    }
    timer = setTimeout(check, document.hidden ? 6000 : 2500);
  };
  timer = setTimeout(check, 2500);
  // Coming back to this tab after clicking the link: look at once.
  document.addEventListener("visibilitychange", () => !document.hidden && check());
  window.addEventListener("focus", check);
}
