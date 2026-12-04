// A screen waiting for an agent to put a draft on it. It asks every second
// or so; when an agent points it at a draft (or moves it to another), the
// live draft takes the whole screen and redraws itself as the agent edits.
//
// It can also listen. The person is on a call with their agent; with "Listen
// to the call" on, this computer's microphone hears the call, and what it
// hears is read the way typing is read in YesDoc's own chat: a decision
// model picks which standard parts the words ask for, code lays them out,
// and the parts the draft doesn't have yet are sketched under it while the
// person is still mid-sentence. The agent's edits are what the draft keeps;
// the sketch is only what's coming. Nothing heard is stored.

const box = document.querySelector("[data-screen]");
if (box) {
  const wait = box.querySelector(".screen-wait");
  const live = box.querySelector(".screen-live");
  const frame = box.querySelector("#screen-frame");
  const open = box.querySelector("#screen-open");
  let shown = box.dataset.draft || "";
  let gap = 1000;
  const look = async () => {
    try {
      const response = await fetch(`/show/${box.dataset.screen}.json`, { headers: { accept: "application/json" }, cache: "no-store" });
      if (response.status === 404) return; // Gone: the page says so on reload.
      const now = await response.json();
      if (now.draftId && now.draftId !== shown) {
        shown = now.draftId;
        const go = () => {
          frame.src = `/live/${shown}?framed=1`;
          open.href = `/live/${shown}`;
          wait.hidden = true;
          live.hidden = false;
        };
        if (document.startViewTransition) document.startViewTransition(go);
        else go();
      }
      gap = now.draftId ? 4000 : 1000;
    } catch {
      gap = Math.min(gap * 2, 8000);
    }
    setTimeout(look, document.hidden ? 4000 : gap);
  };
  setTimeout(look, gap);

  listen();

  function listen() {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const button = box.querySelector("#screen-listen");
    const caption = box.querySelector("#screen-heard");
    if (!Recognition || !button || !caption) return;
    button.hidden = false;
    const label = button.querySelector(".screen-listen-label");
    const words = caption.querySelector(".screen-heard-words");
    const toFrame = (message) => frame.contentWindow?.postMessage(message, location.origin);

    let on = false;
    let ear;
    let heard = ""; // What it has heard for sure, this call.
    let now = ""; // What it is still hearing.
    let asked = "";
    let inFlight = false;
    let again = false;
    let lastAt = 0;
    let soon;

    const said = () => `${heard} ${now}`.replace(/\s+/g, " ").trim();
    const show = () => {
      words.replaceChildren();
      // The last couple of lines, newest at the end: what was just said is what matters.
      const room = Math.max(0, 130 - now.length);
      const sure = heard.slice(-room);
      words.append(document.createTextNode(sure.length < heard.length ? `…${sure.replace(/^\S*\s/, "")} ` : `${sure} `));
      const still = document.createElement("span");
      still.className = "now";
      still.textContent = now;
      words.append(still);
      caption.hidden = !on || !said();
    };

    async function read(force) {
      const text = said().slice(-1500);
      if (!text || (!force && text === asked)) return;
      if (inFlight) return void (again = true);
      // One reading at a time, no more than one a second: it keeps up with talking without running ahead of it.
      const wait = 1000 - (Date.now() - lastAt);
      if (wait > 0) {
        clearTimeout(soon);
        soon = setTimeout(() => read(force), wait);
        return;
      }
      inFlight = true;
      asked = text;
      lastAt = Date.now();
      try {
        const response = await fetch(`/show/${box.dataset.screen}/heard`, { method: "POST", headers: { accept: "application/json" }, body: new URLSearchParams({ text }) });
        if (response.status === 429) return stop("This screen has listened for a long while. Open a fresh one to keep going.");
        const sketch = response.ok ? await response.json() : null;
        if (on && sketch) toFrame({ type: "yesdoc:sketch", sketch: { ...sketch, banner: "Heard on the call" } });
      } catch {
        // Missed: the next words read again.
      } finally {
        inFlight = false;
        if (again && on) {
          again = false;
          read(false);
        }
      }
    }

    function start() {
      ear = new Recognition();
      ear.lang = navigator.language || "en-US";
      ear.continuous = true;
      ear.interimResults = true;
      ear.onresult = (event) => {
        now = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const one = event.results[i];
          if (one.isFinal) heard = `${heard} ${one[0].transcript}`.trim();
          else now += one[0].transcript;
        }
        show();
        read(false);
      };
      ear.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") stop("The browser won't let this page use the microphone.");
      };
      // Browsers stop listening after a quiet spell: carry on while it's switched on.
      ear.onend = () => {
        if (!on) return;
        if (now) heard = `${heard} ${now}`.trim();
        now = "";
        try {
          ear.start();
        } catch {
          setTimeout(() => on && start(), 400);
        }
      };
      ear.start();
    }

    function stop(why) {
      on = false;
      ear?.abort?.();
      button.setAttribute("aria-pressed", "false");
      label.textContent = why ? "Listen again" : "Listen to the call";
      button.title = why || "";
      caption.hidden = true;
      toFrame({ type: "yesdoc:sketch", sketch: null });
    }

    button.addEventListener("click", () => {
      if (on) return stop();
      on = true;
      button.setAttribute("aria-pressed", "true");
      label.textContent = "Listening";
      button.title = "";
      start();
      show();
      // Wake the reader up, so the first real reading is quick.
      if (heard) read(true);
    });

    // The agent edited the draft: ask again what's still to come.
    addEventListener("message", (event) => {
      if (event.origin === location.origin && event.data?.type === "yesdoc:redrawn" && on) read(true);
    });
  }
}
