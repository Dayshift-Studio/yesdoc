// The front page's working document. The visitor changes the reader's answers
// and steps the agreement through its life: sent, revised, signed, change
// order, invoice, paid. It is a copy for show: nothing is sent anywhere, and
// the sums here stand in for the ones the server does on a real document.

const demo = document.querySelector("[data-demo]");
if (demo) {
  const money = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
  const show = (cents) => money.format(cents / 100).replace("CA", "");
  const steps = [...demo.querySelectorAll(".rail li")];
  const next = demo.querySelector("[data-next]");
  const status = demo.querySelector("[data-status]");
  const answers = [...demo.querySelectorAll(".doc input")];
  const rooms = demo.querySelector('[name="demo-rooms"]');
  const NEXT = ["Next: Dana revises it", "Next: Sam signs", "Next: three weeks later", "Next: Sam signs the change", "Next: Sam pays", "Start again"];
  const STATUS = ["not signed yet", "not signed yet", "signed Dec 2", "signed Dec 2, a change is waiting", "signed Dec 2, changed Dec 20", "signed Dec 2, changed Dec 20, paid Jan 9"];
  let stage = 0;

  function sums() {
    const photo = stage >= 1 ? 40000 : 45000;
    const premium = demo.querySelector('[name="demo-package"]:checked')?.value === "premium";
    const count = Math.min(6, Math.max(1, Math.round(Number(rooms.value)) || 1));
    const staging = count * 30000;
    const staged = demo.querySelector('[name="demo-staging"]').checked;
    const base = photo + (premium ? 120000 : 0) + (staged ? staging : 0);
    const withTax = (subtotal) => subtotal + Math.round(subtotal * 0.05);
    const subtotal = base + (stage >= 4 ? 25000 : 0);
    return { photo, staging, subtotal, tax: Math.round(subtotal * 0.05), total: withTax(subtotal), withDrone: withTax(base + 25000) };
  }

  function draw(flash) {
    const values = sums();
    for (const spot of demo.querySelectorAll("[data-n]")) {
      const text = show(values[spot.dataset.n]);
      if (spot.textContent === text) continue;
      spot.textContent = text;
      if (flash) {
        spot.classList.remove("flash");
        void spot.offsetWidth;
        spot.classList.add("flash");
      }
    }
  }

  function go(to) {
    const forward = to > stage;
    stage = to;
    const locked = stage >= 2;
    demo.dataset.stage = String(stage);
    demo.classList.toggle("locked", locked);
    steps.forEach((step, i) => {
      step.classList.toggle("done", i < stage);
      step.classList.toggle("now", i === stage);
      const button = step.querySelector("button");
      if (i === stage) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
    for (const block of demo.querySelectorAll("[data-stages]")) {
      const on = block.dataset.stages.split(" ").includes(String(stage));
      block.classList.toggle("arrive", on && block.hidden && block.classList.contains("event"));
      block.hidden = !on;
    }
    // Signing takes the acknowledgement with it; starting again gives it back.
    if (locked) ack.checked = true;
    else if (!forward && stage === 0) ack.checked = false;
    count();
    // Fixed, not greyed out: these are the answers that were signed.
    for (const input of answers) {
      input.tabIndex = locked ? -1 : 0;
      input.setAttribute("aria-disabled", String(locked));
      if (input.type === "number") input.readOnly = locked;
    }
    demo.querySelector("[data-what]").textContent = steps[stage].querySelector(".what").textContent;
    status.textContent = STATUS[stage];
    next.textContent = NEXT[stage];
    draw(true);
    // On a phone the rail scrolls sideways: keep the current step in view.
    steps[stage].scrollIntoView({ block: "nearest", inline: "center" });
  }

  const ack = demo.querySelector('[name="demo-ack"]');
  const left = demo.querySelector("[data-left]");
  const notes = demo.querySelector("[data-notes]");
  const count = () => (left.textContent = ack.checked ? "Nothing left to answer." : "1 thing left to answer.");
  ack.addEventListener("change", count);
  notes.addEventListener("click", () => {
    const on = demo.classList.toggle("notes-on");
    notes.setAttribute("aria-pressed", String(on));
    notes.textContent = on ? "Hide the notes from Sam’s assistant" : "Show the notes from Sam’s assistant";
  });
  demo.classList.add("notes-on");

  demo.addEventListener("click", (event) => {
    const button = event.target.closest("[data-go], [data-next]");
    if (!button) return;
    // As on a real document, the reader answers everything before signing.
    if (button.classList.contains("doc-button") && stage < 2 && !ack.checked) {
      const ask = ack.closest(".ask");
      ask.classList.remove("nudge");
      void ask.offsetWidth;
      ask.classList.add("nudge");
      return ack.focus();
    }
    go(button.hasAttribute("data-next") ? (stage + 1) % steps.length : Number(button.dataset.go));
  });
  demo.querySelector(".doc").addEventListener("input", () => draw(true));
  rooms.addEventListener("change", () => {
    rooms.value = String(Math.min(6, Math.max(1, Math.round(Number(rooms.value)) || 1)));
    draw(true);
  });

  steps[0].classList.add("now");
  draw(false);
}

const copy = document.querySelector("[data-copy]");
copy?.addEventListener("click", async () => {
  const text = document.querySelector("[data-prompt]").textContent;
  try {
    await navigator.clipboard.writeText(text);
    copy.textContent = "Copied";
  } catch {
    // No clipboard here: select the words so they can be copied by hand.
    getSelection().selectAllChildren(document.querySelector("[data-prompt]"));
    copy.textContent = "Selected: now copy";
  }
  setTimeout(() => (copy.textContent = "Copy the prompt"), 2500);
});
