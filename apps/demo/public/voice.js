// A voice call beside the agreement, in the browser's own speech: it listens
// with the browser's speech recognition and talks with its speech synthesis.
// Everything it says comes from the server: worked out by code from the
// agreement (and, when building, the builder's one question). Where the
// browser can't listen, the caller types instead and still hears it.

const box = document.querySelector("[data-voice]");
const start = box?.querySelector("#voice-start");
if (box && start) {
  const client = box.dataset.voice === "client";
  const url = client ? `/d/${box.dataset.doc}/voice/next` : `/business/voice/${box.dataset.build}/say`;
  const list = box.querySelector("#said");
  const scroll = box.querySelector("#scroll");
  const state = box.querySelector("#voice-state");
  const typed = box.querySelector("#voice-type");
  const typedText = typed.querySelector("input");
  const error = box.querySelector("#voice-error");
  const frame = box.querySelector("#voice-page");
  const signLink = box.querySelector("#voice-sign");
  const label = start.querySelector("span");
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const speech = window.speechSynthesis;

  let on = false;
  let busy = false;
  let call = { answers: {}, skipped: [], at: undefined };
  let hearing;
  let showing;

  // The page beside the call: its own offer of an assistant is this call, so it's tucked away; what's asked comes into view.
  const bring = (event) => {
    const page = frame?.contentDocument;
    if (!page) return;
    const offer = page.querySelector("#assistant.offer");
    if (offer) offer.hidden = true;
    const spot = showing && page.getElementById(showing);
    if (!spot) return;
    page.querySelector(".voice-here")?.classList.remove("voice-here");
    spot.classList.add("voice-here");
    spot.scrollIntoView({ behavior: event ? "instant" : "smooth", block: "center" });
  };
  frame?.addEventListener("load", bring);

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
  const status = (words) => {
    state.textContent = words;
    box.dataset.state = words ? words.toLowerCase().split(/\W/)[0] : "";
  };
  const fail = (words) => {
    error.textContent = words;
    error.hidden = !words;
  };

  // A clear English voice, when the browser has a choice.
  let voice;
  const pickVoice = () => {
    const voices = speech?.getVoices() ?? [];
    voice = voices.find((one) => /en(-|_)(US|CA|GB)/.test(one.lang) && /natural|neural|premium|enhanced|samantha|google/i.test(one.name)) ?? voices.find((one) => /^en/.test(one.lang));
  };
  speech?.addEventListener?.("voiceschanged", pickVoice);
  pickVoice();

  function speak(text) {
    return new Promise((done) => {
      if (!speech || !text) return done();
      const line = new SpeechSynthesisUtterance(text);
      if (voice) line.voice = voice;
      line.rate = 1.04;
      line.onend = line.onerror = () => done();
      speech.speak(line);
    });
  }

  /** One thing the caller says, or "" if they said nothing. */
  function listen() {
    return new Promise((done) => {
      if (!Recognition) return done(null);
      const ear = new Recognition();
      ear.lang = document.documentElement.lang === "en" ? navigator.language || "en-US" : "en-US";
      ear.interimResults = true;
      ear.maxAlternatives = 1;
      let last = "";
      const live = said("mine hearing", "…");
      ear.onresult = (event) => {
        last = Array.from(event.results).map((one) => one[0].transcript).join(" ");
        live.querySelector("p").textContent = last || "…";
        down();
      };
      ear.onerror = (event) => {
        if (event.error === "not-allowed" || event.error === "service-not-allowed") fail("The browser won't let the page use the microphone. You can type your answers instead.");
      };
      ear.onend = () => {
        hearing = undefined;
        if (last.trim()) live.classList.remove("hearing");
        else live.remove();
        done(last.trim());
      };
      hearing = ear;
      ear.start();
    });
  }

  async function ask(body) {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
    const answer = await response.json().catch(() => ({ error: "Something went wrong. Try again." }));
    if (!response.ok || answer.error) throw new Error(answer.error || "Something went wrong. Try again.");
    return answer;
  }

  async function turn(body) {
    busy = true;
    status("Thinking");
    const thinking = said("theirs thinking", "");
    thinking.querySelector("p").innerHTML = '<span class="dots" aria-label="Working"><i></i><i></i><i></i></span>';
    let answer;
    try {
      answer = await ask(body);
    } catch (problem) {
      thinking.remove();
      fail(problem.message);
      busy = false;
      status(on ? "Listening" : "");
      return on ? next() : undefined;
    }
    thinking.remove();
    fail("");
    if (client) {
      call = { answers: answer.answers ?? {}, skipped: answer.skipped ?? [], at: answer.at };
      showing = answer.show;
      if (answer.signUrl && frame && frame.getAttribute("src") !== answer.signUrl) {
        frame.setAttribute("src", answer.signUrl);
        signLink?.setAttribute("href", answer.signUrl);
      } else bring();
    } else {
      if (typeof answer.title === "string" && answer.title) box.querySelector("#title").textContent = answer.title;
      const propose = box.querySelector("#propose");
      if (propose) propose.disabled = !answer.ready;
    }
    const lines = [...(answer.say ?? []), ...(answer.ask ? [answer.ask] : [])];
    status("Talking");
    for (const line of lines) {
      said("theirs", line);
      if (on) await speak(line);
    }
    busy = false;
    if (client && answer.done) {
      end();
      status("Read it over, tick and sign on the page.");
      signLink?.classList.add("ready");
      return;
    }
    return on ? next() : undefined;
  }

  async function next() {
    if (!on || busy) return;
    status(Recognition ? "Listening" : "Type your answer");
    const words = await listen();
    if (!on || busy) return;
    if (words === null) return; // No speech recognition: the typed box carries on.
    if (!words) return status("Didn't hear anything. Tap the mic to carry on.") || pause();
    return turn(client ? { ...call, said: words } : { text: words });
  }

  function pause() {
    on = false;
    label.textContent = "Carry on";
    start.classList.remove("on");
  }
  function end() {
    on = false;
    hearing?.abort?.();
    speech?.cancel();
    label.textContent = client ? "Start again" : "Carry on";
    start.classList.remove("on");
  }

  start.addEventListener("click", () => {
    if (on) {
      end();
      status("Paused.");
      return;
    }
    on = true;
    start.classList.add("on");
    label.textContent = "End the call";
    typed.hidden = false;
    box.querySelector("#hello")?.remove();
    // Speech needs a press to start in some browsers: say nothing to unlock it.
    speak("");
    if (busy) return;
    if (!list.children.length || (client && !call.at)) {
      if (client) call = { answers: {}, skipped: [], at: undefined };
      return turn(client ? { answers: {}, skipped: [] } : { hello: true });
    }
    return next();
  });

  typed.addEventListener("submit", (event) => {
    event.preventDefault();
    const words = typedText.value.trim();
    if (!words || busy) return;
    typedText.value = "";
    hearing?.abort?.();
    said("mine", words);
    turn(client ? { ...call, said: words } : { text: words });
  });

  if (!Recognition) {
    typed.hidden = false;
    status("This browser can't listen, so type your answers. It still talks.");
  }
}
