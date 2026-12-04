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
      text.value = starter.textContent;
      form.requestSubmit();
    });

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
    inFlight = true;
    const mine = ++seq;
    try {
      const response = await fetch(sketchAt, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words }) });
      const sketch = response.ok ? await response.json() : null;
      // The newest reading counts while the person keeps typing on from those
      // words (waiting for them to stop would freeze the page mid-sentence),
      // but not once they've deleted back past it, nor once the message is sent.
      if (sketching && mine === seq && sketch && text.value.trim().startsWith(words)) toFrame({ type: "yesdoc:sketch", sketch });
    } catch {
      // A missed reading: the next pause reads again.
    } finally {
      inFlight = false;
      if (wantedWords !== null) {
        const next = wantedWords;
        wantedWords = null;
        if (sketching && next !== asked) {
          asked = next;
          readWords(next);
        }
      }
    }
  }
  if (sketchAt) {
    addEventListener("message", (event) => {
      if (event.origin === location.origin && event.data?.type === "yesdoc:dismiss" && typeof event.data.key === "string") dismissed.add(event.data.key);
    });
    // The first reading wakes the decision model up, so the first real one is quick.
    text.addEventListener("focus", () => sketching && !asked && fetch(sketchAt, { method: "POST", body: new URLSearchParams({ text: "an agreement" }) }).catch(() => {}), { once: true });
    text.addEventListener("input", () => {
      if (!sketching) return;
      clearTimeout(pause);
      const words = text.value.trim();
      if (!words) {
        asked = "";
        seq++;
        return toFrame({ type: "yesdoc:sketch", sketch: null });
      }
      const read = () => {
        if (words === asked) return;
        asked = words;
        readWords(words);
      };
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
      const response = await fetch(form.action, { method: "POST", headers: { Accept: "application/json" }, body: new URLSearchParams({ text: words, ...(sketched ? { sketch: "1", dismissed: [...dismissed].join(",") } : {}) }) });
      const answer = await response.json().catch(() => ({ error: "Something went wrong. Try again." }));
      thinking.remove();
      if (answer.error) said("theirs failed", answer.error);
      else said("theirs", answer.reply);
      if (typeof answer.title === "string" && answer.title) {
        box.querySelector("#title").textContent = answer.title;
        document.title = `${answer.title} (draft) · yesdoc`;
      }
      const state = box.querySelector("#state");
      const propose = box.querySelector("#propose");
      if (state && typeof answer.ready === "boolean") {
        state.textContent = answer.ready ? "Ready to propose" : `${answer.left} ${answer.left === 1 ? "thing" : "things"} to settle`;
        state.classList.toggle("ready", answer.ready);
        if (propose) propose.disabled = !answer.ready;
      }
    } catch {
      thinking.remove();
      said("theirs failed", "Couldn't reach YesDoc. Check your connection and try again.");
    } finally {
      button.disabled = false;
      text.focus();
    }
  });
}
