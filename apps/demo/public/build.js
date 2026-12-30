// YesDoc's own chat beside a draft: send without leaving the page. The
// agreement beside it redraws by itself (draft.js in its frame) as the
// assistant edits it, mid-answer. Without this script the form posts and the
// page reloads.

const box = document.querySelector("[data-build]");
const form = box?.querySelector("form.composer");
if (box && form) {
  const list = box.querySelector("#said");
  const scroll = box.querySelector("#scroll");
  const text = form.querySelector("textarea");
  const button = form.querySelector("button");
  const down = () => scroll.scrollTo({ top: scroll.scrollHeight, behavior: "smooth" });
  const said = (cls, words) => {
    const item = document.createElement("li");
    item.className = `msg ${cls}`;
    const p = document.createElement("p");
    p.textContent = words;
    item.append(p);
    list.append(item);
    down();
    return item;
  };
  const grow = () => {
    text.style.height = "auto";
    text.style.height = `${Math.min(text.scrollHeight, 180)}px`;
  };
  scroll.scrollTop = scroll.scrollHeight;
  text.addEventListener("input", grow);
  text.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  for (const starter of box.querySelectorAll(".starter"))
    starter.addEventListener("click", () => {
      // One of their usuals: its name goes in, and they say who it's for.
      if (starter.dataset.fill) {
        text.value = starter.dataset.fill;
        text.focus();
        text.setSelectionRange(text.value.length, text.value.length);
        return void text.dispatchEvent(new Event("input"));
      }
      text.value = starter.textContent;
      form.requestSubmit();
    });

  // As they type the first message: if the words name one of their usuals,
  // say the draft will start from it, with a way to start fresh instead.
  const usualAt = box.dataset.usual;
  const hint = box.querySelector("#usual-hint");
  let usualMatched = false;
  let usualRefused = false;
  let usualPause;
  if (usualAt && hint) {
    hint.querySelector("button")?.addEventListener("click", () => {
      usualRefused = true;
      usualMatched = false;
      hint.hidden = true;
      text.focus();
    });
    text.addEventListener("input", () => {
      clearTimeout(usualPause);
      if (usualRefused || box.querySelector("#said li")) return;
      const words = text.value.trim();
      usualPause = setTimeout(async () => {
        try {
          const response = await fetch(usualAt, { method: "POST", signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words }) });
          const found = response.ok ? await response.json() : {};
          if (usualRefused || text.value.trim() !== words) return;
          usualMatched = Boolean(found.usual);
          if (found.usual) {
            hint.querySelector("strong").textContent = found.usual.name;
            hint.querySelector(".usual-count").textContent = found.usual.count === 1 ? "" : `, sent ${found.usual.count} times`;
            toFrame({ type: "yesdoc:sketch", sketch: null });
          }
          hint.hidden = !found.usual;
        } catch {
          // The next word asks again.
        }
      }, 220);
    });
  }

  // Before the first message: a sketch of the agreement from the words so far,
  // drawn on the page beside as the person types. The server reads the words
  // (a decision model answers typed questions about them; code lays out the
  // sections) and keeps nothing. One reading at a time, only the newest words,
  // and an answer to words since deleted is dropped.
  const frame = box.querySelector(".studio-window iframe");
  const sketchAt = box.dataset.sketch;
  const dismissed = new Set();
  let sketching = Boolean(sketchAt) && !box.querySelector("#said li");
  let asked = "";
  let wantedWords = null;
  let inFlight = false;
  let seq = 0;
  let pause;
  const toFrame = (message) => frame?.contentWindow?.postMessage(message, location.origin);
  async function readWords(words) {
    if (inFlight) return void (wantedWords = words);
    if (words === asked) return;
    asked = words;
    inFlight = true;
    const mine = ++seq;
    try {
      const response = await fetch(sketchAt, { method: "POST", signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words }) });
      const sketch = response.ok ? await response.json() : null;
      if (!sketch || !Array.isArray(sketch.sections)) throw new Error("Preview unavailable");
      // The newest reading counts while the person keeps typing on from those
      // words (waiting for them to stop would freeze the page mid-sentence),
      // but not once they've deleted back past it, nor once the message is sent.
      if (sketching && !usualMatched && mine === seq && text.value.trim().startsWith(words)) toFrame({ type: "yesdoc:sketch", sketch });
    } catch {
      // Allow a retry with exactly the same words at the next pause.
      if (mine === seq) asked = "";
    } finally {
      inFlight = false;
      if (wantedWords !== null) {
        const next = wantedWords;
        wantedWords = null;
        if (sketching && text.value.trim().startsWith(next)) readWords(next);
      }
    }
  }
  if (sketchAt) {
    addEventListener("message", (event) => {
      if (event.origin === location.origin && event.data?.type === "yesdoc:dismiss" && typeof event.data.key === "string") dismissed.add(event.data.key);
    });
    // The first reading wakes the decision model up, so the first real one is quick.
    text.addEventListener("focus", () => sketching && !asked && fetch(sketchAt, { method: "POST", signal: AbortSignal.timeout(15000), body: new URLSearchParams({ text: "an agreement" }) }).catch(() => {}), { once: true });
    text.addEventListener("input", () => {
      if (!sketching) return;
      clearTimeout(pause);
      const words = text.value.trim();
      if (!words) {
        asked = "";
        wantedWords = null;
        seq++;
        return toFrame({ type: "yesdoc:sketch", sketch: null });
      }
      const read = () => readWords(words);
      // Read at the end of each word, and at a pause mid-word. Waiting for a
      // pause alone would leave the page still for as long as they keep typing.
      if (/[\s,.;:!?]$/.test(text.value)) read();
      else pause = setTimeout(read, 320);
    });
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const words = text.value.trim();
    if (!words || button.disabled) return;
    box.querySelector("#hello")?.remove();
    box.querySelector(".msg-error")?.remove();
    said("mine", words);
    const sketched = sketching;
    const usualSaid = usualRefused ? { usual: "no" } : {};
    if (hint) hint.hidden = true;
    if (sketching) {
      sketching = false;
      clearTimeout(pause);
      seq++;
      toFrame({ type: "yesdoc:handoff" });
    }
    text.value = "";
    grow();
    button.disabled = true;
    const thinking = said("theirs thinking", "");
    thinking.querySelector("p").innerHTML = '<span class="dots" aria-label="Working"><i></i><i></i><i></i></span>';
    try {
      const response = await fetch(form.action, { method: "POST", signal: AbortSignal.timeout(90000), headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words, ...usualSaid, ...(sketched ? { sketch: "1", dismissed: [...dismissed].join(",") } : {}) }) });
      const answer = await response.json();
      if (!response.ok || answer.error || typeof answer.reply !== "string") {
        thinking.remove();
        said("theirs failed", answer.error || "Check your draft before trying again.");
        if (!text.value) { text.value = words; grow(); }
        return;
      }
      thinking.remove();
      said("theirs", answer.reply);
      if (typeof answer.title === "string" && answer.title) {
        box.querySelector("#title").textContent = answer.title;
        document.title = `${answer.title} (draft) · yesdoc`;
      }
      const state = box.querySelector("#state");
      const propose = box.querySelector("#propose");
      if (state && typeof answer.ready === "boolean") {
        state.textContent = answer.ready ? "Ready to review" : `${answer.left} ${answer.left === 1 ? "thing" : "things"} to settle`;
        state.classList.toggle("ready", answer.ready);
        if (propose) propose.disabled = !answer.ready;
      }
    } catch {
      thinking.remove();
      said("theirs failed", "Couldn’t confirm the update. Check your draft before trying again.");
      if (!text.value) { text.value = words; grow(); }
    } finally {
      button.disabled = false;
      text.focus();
    }
  });
}
