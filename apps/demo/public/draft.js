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
  let edits = 0;
  document.addEventListener("input", event => {
    if (event.target.closest("form[data-live]")) edits++;
  });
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
      const before = edits;
      const query = picks();
      // Inside YesDoc's own chat the page is drawn without its chrome; keep it that way.
      if (new URLSearchParams(location.search).get("framed") === "1") query.set("framed", "1");
      const response = await fetch(`/live/${id}?${query}`, { headers: { Accept: "text/html" }, cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error("Draft unavailable");
      const next = new DOMParser().parseFromString(await response.text(), "text/html");
      const paper = next.querySelector("article.paper");
      const here = document.querySelector("article.paper");
      if (!paper || !here || !paper.querySelector("[data-draft]")) throw new Error("Missing draft");
      // A delayed response must not replace a newer choice or text edit.
      if (before !== edits || wanted) {
        wanted = true;
        return;
      }
      // Keep the field being typed in, if it is still there.
      const focused = document.activeElement && document.activeElement.name;
      const swap = () => {
        if (before !== edits || wanted) {
          wanted = true;
          return;
        }
        here.replaceWith(paper);
        if (edited) homes(paper);
      };
      // An edit moves each part to its new place and fades in what is new, rather than jumping.
      if (edited && document.startViewTransition && !still.matches) {
        homes(here);
        await document.startViewTransition(swap).finished.catch(() => {});
      } else swap();
      if (!paper.isConnected) return;
      for (const el of paper.querySelectorAll("[data-part]")) el.style.viewTransitionName = "";
      sketch.reset();
      rev = Number(at()?.dataset.rev ?? rev);
      // A screen listening to a call asks again what's still to come, now that the draft has moved.
      if (parent !== window) parent.postMessage({ type: "yesdoc:redrawn", rev }, location.origin);
      if (focused) paper.querySelector(`[name="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
      paper.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
      if (edited) {
        const first = paper.querySelector("em.changed");
        first?.closest("li, fieldset, .ask, .schedule, .part-text, h2, p")?.scrollIntoView({ block: "center", behavior: "smooth" });
      } else paper.querySelectorAll("em.changed").forEach((mark) => mark.classList.add("seen"));
    } catch {
      document.querySelector("[data-update-error]")?.removeAttribute("hidden");
      document.querySelector("[data-update]")?.closest("p")?.removeAttribute("hidden");
    } finally {
      busy = false;
      if (wanted) {
        wanted = false;
        redraw(false);
      }
    }
  }

  // Where the server can, it holds each look open until the draft moves, so an edit shows the moment it lands;
  // then the next look starts at once. Otherwise the page looks about once a second.
  async function tick() {
    let waited = false;
    try {
      const response = await fetch(`/live/${id}/rev?since=${rev}`, { cache: "no-store", signal: AbortSignal.timeout(20000) });
      if (response.ok) {
        const got = await response.json();
        const before = rev;
        if (got.rev !== rev) await redraw(true);
        // Straight back only when this page is up to date; a redraw that failed waits a second first.
        waited = Boolean(got.waited) && (got.rev === before || rev !== before);
      }
    } catch {
      // Offline for a moment: try again on the next tick.
    }
    setTimeout(tick, document.hidden ? 5000 : waited ? 0 : sketch.waiting ? 350 : 900);
  }
  setTimeout(tick, 300);

  document.querySelector("[data-update]")?.closest("p")?.setAttribute("hidden", "");
  // Keep at most one write in flight. If the person keeps editing, send
  // just their latest choices after it completes.
  let saving = false;
  let pending;
  const sync = document.createElement("p");
  sync.className = "notice error";
  sync.setAttribute("role", "alert");
  const retry = document.createElement("button");
  retry.type = "button";
  retry.className = "quiet";
  retry.textContent = "Save choices";
  retry.addEventListener("click", remember);
  async function remember() {
    pending = picks();
    if (saving) return;
    saving = true;
    retry.disabled = true;
    try {
      while (pending) {
        const body = pending;
        pending = undefined;
        try {
          const response = await fetch(`/live/${id}/tried`, {
            method: "POST", body, signal: AbortSignal.timeout(15000), redirect: "error",
          });
          if (response.status !== 204) throw new Error();
          sync.remove();
        } catch {
          if (pending) continue;
          sync.replaceChildren("Your assistant may not see these choices yet. Check the draft before saving again. ", retry);
          document.querySelector("article.paper")?.before(sync);
        }
      }
    } finally {
      saving = false;
      retry.disabled = false;
    }
  }

  document.addEventListener("change", (event) => {
    const form = event.target instanceof Element && event.target.closest("form[data-live]");
    if (!form) return;
    remember();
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
  // The families in page order; each reading brings it, and this is where it starts.
  let ORDER = ["price", "extras", "pay", "late", "when", "cancel", "rights", "client", "changes", "risk", "conditions"];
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
  const money = (cents) => {
    if (!Number.isSafeInteger(cents)) return "";
    const abs = Math.abs(cents);
    const decimal = (cents < 0 ? "-" : "") + Math.floor(abs / 100) + "." + String(abs % 100).padStart(2, "0");
    return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: abs % 100 ? 2 : 0 }).format(decimal);
  };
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
    // Built once per block, then only its words and numbers are changed. A different block for the family starts afresh.
    if (!part.body || part.body.dataset.block !== data.block) {
      const fresh = el("div", `sk-body sk-${data.look} sk-f-${key}`);
      fresh.dataset.block = data.block;
      if (part.body) part.body.replaceWith(fresh);
      else part.inner.append(fresh);
      part.body = fresh;
    }
    const box = part.body;
    const open = (node, on) => node.classList.toggle("open", on);
    /** Keeps one child per entry, by key, in order: new ones fade in, gone ones fade out. */
    const rows = (list, keyOf, make) => {
      const have = new Map([...box.children].map((node) => [node.dataset.row, node]));
      list.forEach((one, i) => {
        const id = keyOf(one, i);
        let node = have.get(id);
        if (!node) {
          node = make(one);
          node.dataset.row = id;
          node.classList.add("sk-enter");
          box.insertBefore(node, box.children[i] ?? null);
          requestAnimationFrame(() => node.classList.remove("sk-enter"));
        } else if (box.children[i] !== node) box.insertBefore(node, box.children[i] ?? null);
        have.delete(id);
      });
      for (const node of have.values()) {
        node.classList.add("sk-leave");
        setTimeout(() => node.remove(), 260);
      }
    };
    if (data.look === "offers") {
      const offers = data.offers ?? [];
      rows(offers, (offer) => offer.id, () => {
        const card = el("div", "sk-offer");
        card.append(el("span", "sk-name"), el("span", "sk-price"), key === "extras" || key === "rights" ? bars(46) : bars(78, 56, 64));
        return card;
      });
      offers.forEach((offer) => {
        const card = box.querySelector(`[data-row="${CSS.escape(offer.id)}"]`);
        put(card.querySelector(".sk-name"), offer.text);
        const price = card.querySelector(".sk-price");
        const per = offer.per ? ` / ${offer.per}` : "";
        const amount = money(offer.cents);
        put(price, offer.cents === 0 ? "Included" : amount ? amount + per : "Price to set");
        open(price, offer.cents === undefined);
      });
      box.classList.toggle("one", offers.length === 1);
    } else if (data.look === "steps") {
      const steps = data.steps ?? [];
      rows(steps, (step) => step.id, () => {
        const row = el("div", "sk-step");
        row.append(el("span", "sk-dot"), el("span", "sk-step-text"), el("span", "sk-share"));
        return row;
      });
      for (const step of steps) {
        const row = box.querySelector(`[data-row="${CSS.escape(step.id)}"]`);
        put(row.querySelector(".sk-step-text"), step.text);
        const share = row.querySelector(".sk-share");
        put(share, step.rest ? "The rest" : step.percent ? `${step.percent}%` : key === "pay" ? "Share to set" : "Date to set");
        open(share, !step.rest && !step.percent);
      }
    } else if (data.look === "rows") {
      rows(data.rows ?? [], (row) => row.label, () => {
        const row = el("div", "sk-row");
        row.append(el("span", "sk-label"), el("span", "sk-value"));
        return row;
      });
      for (const row of data.rows ?? []) {
        const node = box.querySelector(`[data-row="${CSS.escape(row.label)}"]`);
        put(node.querySelector(".sk-label"), row.label);
        const value = node.querySelector(".sk-value");
        put(value, row.value ?? "to set");
        open(value, !row.value);
      }
    } else if (data.look === "ladder") {
      // Refunds by notice: a bar per step, filled to its refund, the most notice on the left.
      const rungs = [...(data.rungs ?? [])].sort((a, b) => (b.before ?? 1e9) - (a.before ?? 1e9));
      rows(rungs, (_rung, i) => String(i), () => {
        const col = el("div", "sk-rung");
        const bar = el("span", "sk-rung-bar");
        bar.append(el("i"));
        col.append(el("span", "sk-rung-back"), bar, el("span", "sk-rung-when"));
        return col;
      });
      rungs.forEach((rung, i) => {
        const col = box.querySelector(`[data-row="${i}"]`);
        const known = rung.percent !== undefined;
        put(col.querySelector(".sk-rung-back"), known ? (rung.percent === 0 ? "No refund" : `${rung.percent}% back`) : "Refund to set");
        open(col.querySelector(".sk-rung-back"), !known);
        col.querySelector(".sk-rung-bar i").style.height = `${known ? Math.max(rung.percent, 3) : 40}%`;
        col.classList.toggle("open", !known);
        put(col.querySelector(".sk-rung-when"), rung.before === 0 ? "Later" : rung.before === undefined ? "… days before" : `${rung.before}+ days before`);
      });
    } else if (data.look === "date") {
      if (!box.firstChild) {
        const field = el("div", "sk-date");
        field.append(el("span", "sk-date-box", "The client picks the date"));
        box.append(field);
      }
    } else if (data.look === "ticks") {
      rows(data.items ?? [], (_item, i) => String(i), () => {
        const row = el("div", "sk-tick");
        row.append(el("span", "sk-box"), el("span", "sk-tick-text"));
        return row;
      });
      (data.items ?? []).forEach((item, i) => put(box.querySelector(`[data-row="${i}"] .sk-tick-text`), item));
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
    if (Array.isArray(next.order)) ORDER = next.order;
    put(root.querySelector(".sk-banner-text"), next.banner || "Preview from your brief");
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
