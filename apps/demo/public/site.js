// Copy the example prompt and run the in-chat example on /ai.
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
