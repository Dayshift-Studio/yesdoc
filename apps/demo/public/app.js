// The business side's small touches: copy buttons, the upload drop zone,
// local times, line-item toggles, and the phone menu. Everything works without it.

for (const button of document.querySelectorAll("[data-copy-button]")) {
  const source = button.parentElement?.querySelector("[data-copy-text]");
  if (!source) continue;
  const label = button.textContent;
  const accessible = button.getAttribute("aria-label");
  const fallback = source.hidden;
  let reset = 0;
  button.addEventListener("click", async () => {
    const text = "value" in source ? source.value : source.textContent;
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(text.trim());
      if (fallback) source.hidden = true;
      button.textContent = "Copied";
      button.classList.add("copied");
    } catch {
      // No clipboard here: select it so it can be copied by hand.
      if ("select" in source) {
        if (fallback) source.hidden = false;
        source.focus({ preventScroll: true });
        source.select();
        if (fallback) source.scrollIntoView({ block: "nearest" });
      } else getSelection()?.selectAllChildren(source);
      button.textContent = "Selected";
    }
    if (accessible) button.removeAttribute("aria-label");
    reset = setTimeout(() => {
      button.textContent = label;
      if (accessible) button.setAttribute("aria-label", accessible);
      button.classList.remove("copied");
    }, 1800);
  });
}

const setup = document.querySelector("details#your-ai");
if (setup) {
  const revealSetup = () => {
    if (location.hash !== "#your-ai") return;
    setup.open = true;
    setup.querySelector("summary").focus({ preventScroll: true });
    setup.scrollIntoView({ block: "nearest" });
  };
  revealSetup();
  window.addEventListener("hashchange", revealSetup);
}

// Keep the first message on the page until its draft is ready. Browser
// history can restore the page with its submit button still disabled.
const firstPrompt = document.querySelector("form.start-prompt");
if (firstPrompt) {
  const field = firstPrompt.querySelector("textarea");
  const button = firstPrompt.querySelector("button");
  const label = button.textContent;
  firstPrompt.addEventListener("submit", event => {
    if (!field.value.trim() || button.disabled) {
      event.preventDefault();
      field.focus();
      return;
    }
    button.disabled = true;
    button.textContent = "Drafting…";
  });
  window.addEventListener("pageshow", () => {
    button.disabled = false;
    button.textContent = label;
  });
}

// A readonly link selects itself whole when clicked.
for (const input of document.querySelectorAll("input.copy[readonly]")) input.addEventListener("focus", () => input.select());

// Moments in the viewer's own local time (UTC stays in title and for no-JS).
for (const time of document.querySelectorAll("time[data-local]")) {
  const date = new Date(time.getAttribute("datetime"));
  if (Number.isNaN(date.getTime())) continue;
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  time.textContent = date.toLocaleString(undefined, { month: "short", day: "numeric", ...year, hour: "numeric", minute: "2-digit" });
  time.title = date.toISOString();
}

const zone = document.querySelector(".dropzone");
const file = zone?.querySelector("input[type=file]");
const chosen = document.querySelector("[data-file]");
if (zone && file) {
  for (const type of ["dragenter", "dragover"]) zone.addEventListener(type, () => zone.classList.add("over"));
  for (const type of ["dragleave", "drop"]) zone.addEventListener(type, () => zone.classList.remove("over"));
  file.addEventListener("change", () => {
    if (!chosen) return;
    const list = [...(file.files ?? [])];
    chosen.hidden = list.length === 0;
    if (!list.length) {
      chosen.textContent = "";
    } else if (list.length === 1) {
      chosen.textContent = `${list[0].name} · ${Math.max(1, Math.round(list[0].size / 1024))} KB`;
    } else {
      const totalKb = Math.max(1, Math.round(list.reduce((sum, f) => sum + f.size, 0) / 1024));
      chosen.textContent = `${list.length} PDFs selected (${list.map((f) => f.name).join(", ")}) · ${totalKb} KB total`;
    }
  });
}

// Proposal form: show Group and Starts on only when the line kind uses them.
for (const row of document.querySelectorAll("[data-line-row]")) {
  const kind = row.querySelector("[data-line-kind]");
  const group = row.querySelector("[data-line-group]");
  const on = row.querySelector("[data-line-on]");
  if (!kind) continue;
  const sync = () => {
    const v = kind.value;
    if (group) group.hidden = v !== "choice";
    if (on) on.hidden = v === "fixed";
  };
  kind.addEventListener("change", sync);
  sync();
}

const menu = document.querySelector(".app-menu");
if (menu) {
  const closeOutside = (event) => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  };
  document.addEventListener("click", closeOutside);
  document.addEventListener("focusin", closeOutside);
  for (const link of menu.querySelectorAll("a")) link.addEventListener("click", () => (menu.open = false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  });
}

// Guard POST forms against accidental double-submits; restore on Back navigation.
for (const form of document.querySelectorAll('form[method="post"]:not([data-live])')) {
  form.addEventListener("submit", (event) => {
    if (event.defaultPrevented) return;
    const submitter = event.submitter instanceof HTMLButtonElement ? event.submitter : form.querySelector("button:not([type=button])");
    if (!submitter || submitter.disabled || form.hasAttribute("data-brand-tune")) return;
    // Allow form data for named submit buttons to serialize before disabling.
    if (submitter.name) {
      const mirror = document.createElement("input");
      mirror.type = "hidden";
      mirror.name = submitter.name;
      mirror.value = submitter.value;
      mirror.dataset.submitMirror = "1";
      form.append(mirror);
    }
    submitter.dataset.wasLabel = submitter.textContent;
    submitter.disabled = true;
    submitter.setAttribute("aria-busy", "true");
  });
}
window.addEventListener("pageshow", () => {
  for (const button of document.querySelectorAll("button[data-was-label]")) {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.textContent = button.dataset.wasLabel;
  }
  for (const mirror of document.querySelectorAll("input[data-submit-mirror]")) mirror.remove();
});

// Waiting for the code: opening the email's link in another tab of this
// browser signs this one in too, so the person carries on where they were.
const waiting = document.querySelector("form[data-wait-for-link]");
if (waiting) {
  const then = waiting.getAttribute("data-wait-for-link") || "/business";
  const started = Date.now();
  let timer = 0;
  let checking = false;
  let leaving = false;
  // A successful code submission can set the cookie while its destination
  // is still loading. A link check must not start a second navigation.
  const stop = () => {
    leaving = true;
    clearTimeout(timer);
  };
  waiting.addEventListener("submit", (event) => {
    if (!event.defaultPrevented) stop();
  });
  const check = async () => {
    clearTimeout(timer);
    if (leaving || checking || Date.now() - started > 15 * 60_000) return;
    checking = true;
    try {
      const response = await fetch("/business/signin/check", { cache: "no-store", credentials: "same-origin" });
      if (response.ok && (await response.json()).signedIn && !leaving) {
        stop();
        return location.assign(then);
      }
    } catch {
      // Offline for a moment: try again shortly.
    } finally {
      checking = false;
    }
    if (!leaving) timer = setTimeout(check, document.hidden ? 6000 : 2500);
  };
  timer = setTimeout(check, 2500);
  // Coming back to this tab after clicking the link: look at once.
  document.addEventListener("visibilitychange", () => !document.hidden && check());
  window.addEventListener("focus", check);
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      leaving = false;
      check();
    }
  });
}

// The emailed code. However it arrives (typed, pasted on its own or with the
// email's words around it, or filled in by the phone from Mail), the box keeps
// the six digits, and the sign-in carries on by itself once it has them.
for (const box of document.querySelectorAll("input[data-code]")) {
  let sent = false;
  const tidy = () => {
    const code = box.value.trim()
      .replace(/^Your YesDoc sign-in code is | is your YesDoc code$/g, "")
      .replace(/[\s\u200b\u2060]/g, "")
      .replace(/^(\d{3})-(\d{3})$/, "$1$2");
    const complete = /^\d{6}$/.test(code);
    box.classList.toggle("complete", complete);
    if (!complete) return;
    if (box.value !== code) box.value = code;
    if (box.hasAttribute("data-code-submit") && !sent) {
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
