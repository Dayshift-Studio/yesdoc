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
  const NEXT = ["Next: Sam asks for a change", "Next: Sam signs", "Next: three weeks later", "Next: Sam signs the change", "Next: Sam pays", "Start again"];
  const STATUS = ["not signed yet", "not signed yet", "signed Dec 2", "signed Dec 2, a change is waiting", "signed Dec 2, changed Dec 20", "signed Dec 2, changed Dec 20, paid Jan 9"];
  const hint = demo.querySelector("[data-hint]");
  const HINT = hint.textContent;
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
    // Where the document has its own sign button, that is the way forward.
    const signs = stage === 1 || stage === 3;
    next.hidden = signs;
    hint.textContent = signs ? "Your turn: sign as Sam in the document." : HINT;
    draw(true);
    // On a phone the rail scrolls sideways: keep the current step in view.
    steps[stage].scrollIntoView({ block: "nearest", inline: "center" });
  }

  const ack = demo.querySelector('[name="demo-ack"]');
  const left = demo.querySelector("[data-left]");
  const count = () => (left.textContent = ack.checked ? "Nothing left to answer." : "1 thing left to answer.");
  ack.addEventListener("change", count);

  demo.addEventListener("click", (event) => {
    const button = event.target.closest("[data-go], [data-next]");
    if (!button) return;
    // As on a real document, the reader answers everything before signing.
    if (button.classList.contains("doc-button") && button.dataset.go !== "1" && stage < 2 && !ack.checked) {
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

  // The PDFs the document keeps, shown as an example page instead of a download.
  const sheet = demo.querySelector("[data-sheet]");
  const paper = demo.querySelector("[data-paper]");
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function rows(withDrone) {
    const values = sums();
    const list = [["Professional photography", show(values.photo)]];
    if (demo.querySelector('[name="demo-package"]:checked')?.value === "premium") list.push(["Premium package with video and a floor plan", "$1,200.00"]);
    else list.push(["Standard listing package", "$0.00"]);
    if (demo.querySelector('[name="demo-staging"]').checked) list.push([`Staging, ${rooms.value} rooms`, show(values.staging)]);
    if (withDrone) list.push(["Drone footage of the lot", "$250.00"]);
    const cents = list.reduce((sum, [, amount]) => sum + Math.round(Number(amount.replace(/[$,]/g, "")) * 100), 0);
    const tax = Math.round(cents * 0.05);
    return { list, subtotal: show(cents), tax: show(tax), total: show(cents + tax) };
  }
  function table(data, last) {
    const box = el("div", "", "paper-rows");
    for (const [what, amount] of [...data.list, ["Subtotal", data.subtotal], ["GST (5%)", data.tax], ...last]) {
      const row = el("p");
      row.append(el("span", what), el("span", amount));
      box.append(row);
    }
    box.lastChild.className = "sum";
    return box;
  }
  const SHEETS = {
    sealed2: () => sealed(false, "Version 2", "Signed by Sam Rivera on Dec 2, 2026"),
    sealed3: () => sealed(true, "Version 3", "Signed Dec 2, 2026. Change signed Dec 20, 2026"),
    invoice() {
      const data = rows(true);
      return [el("p", "Dana Okafor Realty", "paper-from"), el("h3", "Invoice 1"), el("p", "To Sam Rivera, for 12 Elm Street. Issued Jan 4, 2027. Due Jan 15, 2027.", "paper-meta"), table(data, [["Amount due", data.total]])];
    },
    receipt() {
      const data = rows(true);
      const box = el("div", "", "paper-rows");
      for (const [what, amount] of [["Invoice 1", data.total], ["Paid Jan 9, 2027", "−" + data.total], ["Balance", "$0.00"]]) {
        const row = el("p");
        row.append(el("span", what), el("span", amount));
        box.append(row);
      }
      box.lastChild.className = "sum";
      return [el("p", "Dana Okafor Realty", "paper-from"), el("h3", "Receipt"), el("p", "For Sam Rivera, 12 Elm Street. Payment recorded by Dana Okafor Realty.", "paper-meta"), box, el("p", "Paid in full", "stamp")];
    },
  };
  function sealed(withDrone, version, signedLine) {
    const data = rows(withDrone);
    return [
      el("p", "Dana Okafor Realty", "paper-from"),
      el("h3", "Listing proposal: 12 Elm Street"),
      el("p", `For Sam Rivera. ${version}.`, "paper-meta"),
      table(data, [["Total (CAD)", data.total]]),
      el("p", "☑ I understand the marketing costs are due whether or not the house sells.", "paper-ack"),
      el("p", "Sam Rivera", "sig"),
      el("p", signedLine + ", with a one-time code sent to his email.", "paper-meta"),
      el("p", "Sealed. Any change to this file breaks the seal.", "stamp"),
    ];
  }
  demo.addEventListener("click", (event) => {
    const file = event.target.closest("[data-file]");
    if (file) {
      paper.replaceChildren(...SHEETS[file.dataset.file]());
      sheet.showModal();
    } else if (event.target === sheet) sheet.close();
  });

  steps[0].classList.add("now");
  draw(false);
}

// A payment schedule works its dates out from the day the reader gives.
const start = document.querySelector("[data-start]");
start?.addEventListener("input", () => {
  const finish = document.querySelector("[data-finish]");
  const day = start.valueAsDate;
  if (!day) return (finish.textContent = "21 days after the day you give");
  day.setUTCDate(day.getUTCDate() + 21);
  const date = day.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  finish.textContent = `${date}, 21 days after the day you give`;
});

const copy = document.querySelector("[data-copy]");
let copyReset = 0;
copy?.addEventListener("click", async () => {
  clearTimeout(copyReset);
  const text = document.querySelector("[data-prompt]").textContent;
  try {
    await navigator.clipboard.writeText(text);
    copy.textContent = "Copied";
  } catch {
    // No clipboard here: select the words so they can be copied by hand.
    getSelection().selectAllChildren(document.querySelector("[data-prompt]"));
    copy.textContent = "Selected: now copy";
  }
  copyReset = setTimeout(() => (copy.textContent = "Copy the prompt"), 2500);
});

// The hero's agreement is the chat's own card in a frame. This page plays the
// chat: it answers the card's requests and passes its tool calls to the
// server, which works them out for a sample booking and keeps nothing.
const tour = document.querySelector("[data-tour]");
if (tour) {
  const fallback = document.querySelector("[data-tour-fallback]");
  let signingAnswers = {};
  let engaged = false;
  const toCard = (message) => tour.contentWindow?.postMessage({ jsonrpc: "2.0", ...message }, location.origin);
  const post = async (path, body) => {
    const reply = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {});
    if (!reply.ok) throw new Error("The sample agreement could not be loaded.");
    return reply.json();
  };
  window.addEventListener("message", async (event) => {
    if (event.source !== tour.contentWindow || event.origin !== location.origin) return;
    const message = event.data;
    if (!message || message.jsonrpc !== "2.0") return;
    const { id, method, params = {} } = message;
    if (method === "ui/initialize") return toCard({ id, result: { protocolVersion: "2026-01-26", hostInfo: { name: "yesdoc front page", version: "1" }, hostCapabilities: {}, hostContext: { theme: "light" } } });
    if (method === "ui/notifications/initialized") {
      try {
        const result = await post("/tour/start");
        tour.hidden = false;
        fallback.hidden = true;
        toCard({ method: "ui/notifications/tool-result", params: result });
      } catch {
        tour.hidden = true;
        fallback.hidden = false;
      }
      return;
    }
    if (method === "ui/notifications/size-changed") {
      const height = Math.round(Number(params.height));
      if (!(height > 0)) return;
      const before = Number(tour.height) || 0;
      tour.height = String(Math.min(height + 2, 6000));
      // Once the visitor is using the card, keep what just opened at its foot in view, gently.
      const box = tour.getBoundingClientRect();
      const over = box.bottom - window.innerHeight + 24;
      if (engaged && height + 2 > before && box.top < window.innerHeight && over > 0) {
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollBy({ top: Math.min(over, height + 2 - before), behavior: still ? "auto" : "smooth" });
      }
      return;
    }
    if (method === "tools/call") {
      engaged = true;
      const args = { ...(params.arguments || {}) };
      if (params.name === "card_start_signing") signingAnswers = args.answers || {};
      if (params.name === "card_sign") args.answers = signingAnswers;
      try {
        toCard({ id, result: await post("/tour/call", { name: params.name, arguments: args }) });
      } catch {
        toCard({ id, error: { code: -32603, message: "The sample agreement could not be reached. Try again." } });
      }
      return;
    }
    if (method === "ui/open-link") {
      const url = String(params.url || "");
      if (url.startsWith("/tour/pdf?")) showPdf(url);
      else if (url.startsWith("/")) window.open(url, "_blank", "noopener");
    }
    if (id !== undefined) toCard({ id, result: {} });
  });
  // The sample's signed PDF, over the page.
  function showPdf(url) {
    let pop = document.querySelector("dialog.pdf-pop");
    if (!pop) {
      pop = document.createElement("dialog");
      pop.className = "pdf-pop";
      pop.setAttribute("aria-label", "The signed PDF");
      const bar = document.createElement("div");
      bar.className = "pdf-bar";
      const say = document.createElement("p");
      say.textContent = "The signed PDF, drawn from the page you just signed.";
      const open = document.createElement("a");
      open.target = "_blank";
      open.rel = "noopener";
      open.textContent = "Open in a new tab";
      const close = document.createElement("button");
      close.type = "button";
      close.textContent = "Close";
      close.addEventListener("click", () => pop.close());
      bar.append(say, open, close);
      const frame = document.createElement("iframe");
      frame.title = "The signed PDF";
      pop.append(bar, frame);
      pop.addEventListener("click", (event) => { if (event.target === pop) pop.close(); });
      document.body.append(pop);
    }
    pop.querySelector("a").href = url;
    pop.querySelector("iframe").src = url;
    pop.showModal();
  }
  // Loaded only now, so the card's first request finds this page listening, and
  // only once the first screen has loaded (or the visitor nears it first): it
  // sits below the story, whose pictures should have the bandwidth to themselves.
  const load = () => { if (!tour.src) tour.src = tour.dataset.src; };
  if (document.readyState === "complete") load();
  else window.addEventListener("load", load, { once: true });
  const near = tour.closest(".tour") || tour.parentElement;
  if ("IntersectionObserver" in window && near) {
    const watch = new IntersectionObserver((seen) => {
      if (!seen.some((one) => one.isIntersecting)) return;
      watch.disconnect();
      load();
    }, { rootMargin: "400px 0px" });
    watch.observe(near);
  }
}
