// A draft's live page: it redraws when the assistant edits the draft, and
// when the person tries a choice. The server draws every version; nothing is
// worked out here. What changed in the last edit comes marked from the
// server, and is lit up and brought into view.
//
// Inside YesDoc's own chat, before the first message is sent, the chat page
// hands this page a sketch of what the person is typing (see build.js): the
// sections the agreement will have, drawn as a preview. Each section has a
// home in a fixed order, settles once the reading holds, and leaves only when
// the reading has dropped away for a moment, so it doesn't flicker as words
// arrive. When the draft is written, each section turns into the real part
// in place.

const at = () => document.querySelector("[data-draft]");
const start = at();
const still = matchMedia("(prefers-reduced-motion: reduce)");
if (start) {
  const id = start.dataset.draft;
  let rev = Number(start.dataset.rev);
  let busy = false;
  let wanted = false;
  document.documentElement.classList.add("drafting");

  const picks = () => {
    const form = document.querySelector("form[data-live]");
    return form ? new URLSearchParams(new FormData(form)) : new URLSearchParams();
  };

  /** A name for the page's smooth move from one version to the next: a part, or the sketch section it grew from, keeps it. */
  const homes = (root) => {
    for (const el of root.querySelectorAll("[data-part], [data-key]")) {
      const key = (el.dataset.part ?? el.dataset.key).toLowerCase().replace(/[^a-z0-9-]/g, "-");
      el.style.viewTransitionName = `part-${key}`;
    }
  };

  async function redraw(edited) {
    if (busy) return void (wanted = true);
    busy = true;
    try {
      const query = picks();
      // Inside YesDoc's own chat the page is drawn without its chrome; keep it that way.
      if (new URLSearchParams(location.search).get("framed") === "1") query.set("framed", "1");
      const response = await fetch(`/live/${id}?${query}`, { headers: { Accept: "text/html" }, cache: "no-store" });
      if (!response.ok) return;
      const next = new DOMParser().parseFromString(await response.text(), "text/html");
      const paper = next.querySelector("article.paper");
      const here = document.querySelector("article.paper");
      if (!paper || !here) return location.reload();
      // Keep the field being typed in, if it is still there.
      const focused = document.activeElement && document.activeElement.name;
      const swap = () => {
        here.replaceWith(paper);
        if (edited) homes(paper);
      };
      // An edit moves each part to its new place and fades in what is new, rather than jumping.
      if (edited && document.startViewTransition && !still.matches) {
        homes(here);
        await document.startViewTransition(swap).finished.catch(() => {});
      } else swap();
      for (const el of paper.querySelectorAll("[data-part]")) el.style.viewTransitionName = "";
      sketch.reset();
      rev = Number(at()?.dataset.rev ?? rev);
      if (focused) paper.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
      paper.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
      if (edited) {
        const first = paper.querySelector("em.changed");
        first?.closest("li, fieldset, .ask, .schedule, .part-text, h2, p")?.scrollIntoView({ block: "center", behavior: "smooth" });
      } else paper.querySelectorAll("em.changed").forEach((mark) => mark.classList.add("seen"));
    } finally {
      busy = false;
      if (wanted) {
        wanted = false;
        redraw(false);
      }
    }
  }

  async function tick() {
    try {
      const response = await fetch(`/live/${id}/rev`, { cache: "no-store" });
      if (response.ok) {
        const now = (await response.json()).rev;
        if (now !== rev) await redraw(true);
      }
    } catch {
      // Offline for a moment: try again on the next tick.
    }
    setTimeout(tick, document.hidden ? 5000 : sketch.waiting ? 350 : 900);
  }
  setTimeout(tick, 900);

  document.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
  // The person tries a choice: keep it for the assistant, then redraw with it.
  document.addEventListener("change", (event) => {
    const form = event.target instanceof Element && event.target.closest("form[data-live]");
    if (!form) return;
    fetch(`/live/${id}/tried`, { method: "POST", body: picks() }).catch(() => {});
    redraw(false);
  });
  document.addEventListener("submit", (event) => {
    if (event.target instanceof Element && event.target.matches("form[data-live]")) {
      event.preventDefault();
      redraw(false);
    }
  });

  const sketch = sketcher();
  addEventListener("message", (event) => {
    if (event.origin !== location.origin || !event.data || typeof event.data !== "object") return;
    if (event.data.type === "yesdoc:sketch") sketch.show(event.data.sketch);
    if (event.data.type === "yesdoc:handoff") sketch.handoff();
  });
}

/** The preview drawn while the person types. Sections in a fixed order; a small state machine per section stops flicker. */
function sketcher() {
  const ORDER = ["offers", "extras", "pay", "cancel", "rights"];
  // Shown from SHOW, settled once at SETTLE for SETTLE_MS, gone once below RETIRE (or not read at all) for RETIRE_MS.
  const SHOW = 0.8;
  const SETTLE = 0.9;
  const RETIRE = 0.45;
  const SETTLE_MS = 400;
  const RETIRE_MS = 600;
  const kept = new Map();
  // Sections the person waved away: they stay away while this preview lasts.
  const gone = new Set();
  let root;
  let timer;
  let last = null;
  const api = { waiting: false, show, handoff, reset };

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const money = (cents) => (cents ? new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(cents / 100) : "");
  /** Changes words in place with a soft tint, never a jump. */
  const put = (node, text) => {
    if (node.textContent === text) return;
    node.textContent = text;
    node.classList.remove("sk-new");
    void node.offsetWidth;
    node.classList.add("sk-new");
  };
  const bars = (...widths) => {
    const box = el("div", "sk-bars");
    for (const w of widths) {
      const bar = el("i");
      bar.style.width = `${w}%`;
      box.append(bar);
    }
    return box;
  };

  function mount() {
    if (root?.isConnected) return root;
    const slot = document.querySelector("[data-sketch]");
    if (!slot) return undefined;
    root = slot;
    root.replaceChildren();
    const head = el("header", "sk-top");
    const banner = el("p", "sk-banner");
    banner.append(el("span", "sk-pulse"), el("span", "sk-banner-text", "Preview from your brief"), el("span", "sk-kind"));
    const title = el("h1", "sk-title");
    const who = el("p", "sk-who");
    head.append(banner, title, who);
    root.append(head, el("div", "sk-sections"));
    return root;
  }

  function body(key, part, data) {
    // Built once per section, then only its words and numbers are changed.
    if (!part.body) {
      part.body = el("div", `sk-body sk-${key}`);
      part.inner.append(part.body);
    }
    const box = part.body;
    if (key === "offers" || key === "extras") {
      const offers = data.offers ?? [];
      const have = new Map([...box.children].map((card) => [card.dataset.offer, card]));
      offers.forEach((offer, i) => {
        let card = have.get(offer.id);
        if (!card) {
          card = el("div", "sk-offer sk-enter");
          card.dataset.offer = offer.id;
          card.append(el("span", "sk-name"), el("span", "sk-price"), key === "extras" ? bars(46) : bars(78, 56, 64));
          box.insertBefore(card, box.children[i] ?? null);
          requestAnimationFrame(() => card.classList.remove("sk-enter"));
        }
        have.delete(offer.id);
        put(card.querySelector(".sk-name"), offer.text);
        const price = card.querySelector(".sk-price");
        put(price, money(offer.cents) || "Price to set");
        price.classList.toggle("open", !offer.cents);
      });
      for (const card of have.values()) {
        card.classList.add("sk-leave");
        setTimeout(() => card.remove(), 260);
      }
      box.classList.toggle("one", offers.length === 1);
    } else if (key === "pay") {
      const steps = data.steps ?? [];
      const sig = steps.map((s) => s.id).join();
      if (box.dataset.sig !== sig) {
        box.dataset.sig = sig;
        box.replaceChildren(...steps.map((step) => {
          const row = el("div", "sk-step");
          row.dataset.step = step.id;
          row.append(el("span", "sk-dot"), el("span", "sk-step-text"), el("span", "sk-share"));
          return row;
        }));
      }
      for (const step of steps) {
        const row = box.querySelector(`[data-step="${CSS.escape(step.id)}"]`);
        put(row.querySelector(".sk-step-text"), step.text);
        const share = row.querySelector(".sk-share");
        put(share, step.rest ? "The rest" : step.percent ? `${step.percent}%` : "Share to set");
        share.classList.toggle("open", !step.rest && !step.percent);
      }
    } else if (key === "cancel") {
      if (!box.firstChild) box.append(el("p", "sk-line"), bars(92, 70));
      put(box.firstChild, data.days ? `Notice to cancel: ${data.days} days` : "Notice to cancel: to set");
      box.firstChild.classList.toggle("open", !data.days);
    } else if (key === "rights") {
      if (!box.firstChild) box.append(bars(88, 74, 52));
    }
  }

  function place(part, key) {
    const list = root.querySelector(".sk-sections");
    const after = ORDER.slice(ORDER.indexOf(key) + 1);
    const next = [...list.children].find((node) => after.includes(node.dataset.key));
    list.insertBefore(part.node, next ?? null);
  }

  function enter(key, data) {
    const node = el("section", "sk");
    node.dataset.key = key;
    node.dataset.state = "preview";
    const inner = el("div", "sk-in");
    const head = el("header", "sk-head");
    const no = el("button", "sk-x");
    no.type = "button";
    no.setAttribute("aria-label", `Leave out ${data.title}`);
    no.title = "Not this";
    no.textContent = "×";
    no.addEventListener("click", () => {
      gone.add(key);
      parent.postMessage({ type: "yesdoc:dismiss", key }, location.origin);
      leave(key, true);
    });
    head.append(el("h2", "sk-h"), el("span", "sk-src"), no);
    inner.append(head);
    node.append(inner);
    const part = { node, inner, state: "preview", since: performance.now(), low: 0 };
    kept.set(key, part);
    place(part, key);
    if (!still.matches) {
      node.classList.add("sk-enter");
      requestAnimationFrame(() => requestAnimationFrame(() => node.classList.remove("sk-enter")));
    }
    return part;
  }

  function leave(key, now) {
    const part = kept.get(key);
    if (!part) return;
    kept.delete(key);
    part.node.dataset.state = "leaving";
    part.node.classList.add("sk-leave");
    setTimeout(() => part.node.remove(), still.matches || now ? 0 : 320);
  }

  function step() {
    // Runs on each reading and on a short timer, so settling and leaving happen on time even without new words.
    const t = performance.now();
    const read = new Map((last?.sections ?? []).map((one) => [one.key, one]));
    for (const key of ORDER) {
      const data = read.get(key);
      const p = data?.p ?? 0;
      let part = kept.get(key);
      if (!part) {
        if (p >= SHOW && data && !gone.has(key)) part = enter(key, data);
        else continue;
      }
      if (data) {
        put(part.node.querySelector(".sk-h"), data.title);
        put(part.node.querySelector(".sk-src"), data.from ? `“${data.from}”` : "");
        body(key, part, data);
      }
      if (p < RETIRE) {
        part.low ||= t;
        if (t - part.low >= RETIRE_MS) leave(key);
        continue;
      }
      part.low = 0;
      if (p >= SETTLE) {
        part.high ||= t;
        if (part.state !== "settled" && t - part.high >= SETTLE_MS) {
          part.state = "settled";
          part.node.dataset.state = "settled";
        }
      } else part.high = 0;
    }
    const any = kept.size > 0;
    root.hidden = !any;
    document.querySelector(".draft-empty")?.toggleAttribute("hidden", any);
    clearTimeout(timer);
    if (any) timer = setTimeout(step, 150);
  }

  function show(next) {
    if (!mount()) return;
    last = next;
    if (!next || !next.sections) {
      for (const key of [...kept.keys()]) leave(key);
      root.hidden = true;
      document.querySelector(".draft-empty")?.removeAttribute("hidden");
      return;
    }
    root.hidden = false;
    put(root.querySelector(".sk-title"), next.sections.length ? next.title : "");
    put(root.querySelector(".sk-who"), next.to ? `for ${next.to}` : "");
    put(root.querySelector(".sk-kind"), next.sections.length && next.label !== "Agreement" ? next.label : "");
    step();
  }

  function handoff() {
    // Enter was pressed: what is shown is what is written into the draft. Look sure of it, and check for the draft sooner.
    if (!root) return;
    api.waiting = true;
    clearTimeout(timer);
    root.classList.add("sk-sealing");
    for (const [key, part] of kept) {
      if (part.state !== "settled") part.node.dataset.state = "settled";
      part.node.dataset.key = key;
    }
  }

  function reset() {
    api.waiting = false;
    kept.clear();
    clearTimeout(timer);
    root = undefined;
  }

  return api;
}
