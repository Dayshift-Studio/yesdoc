const $ = (s) => document.querySelector(s);
const icon = (name, size = 18) =>
  '<svg width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
  {
    next: "M4 12h16m-7-7 7 7-7 7",
    prev: "M20 12H4m7-7-7 7 7 7",
    close: "M6 6l12 12M6 18 18 6",
    check: "M4 12l5 5L20 6",
    seal: "M12 2 3.5 5.5V11q0 7 8.5 11 8.5-4 8.5-11V5.5ZM8 12l3 3 5-6",
    pen: "m15 5 4 4M3 21l5-1L21 7q2-2 0-4t-4 0L4 16Z",
    pause: "M8 5v14M16 5v14",
    play: "M7 4l12 8-12 8Z",
    again: "M4 4v6h6M4 10a8.5 8.5 0 1 1 .7 6",
    sparkle: "M10 5c.5 6 2 7.5 8 8-6 .5-7.5 2-8 8-.5-6-2-7.5-8-8 6-.5 7.5-2 8-8ZM19 2v6M16 5h6",
    lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3",
    link: "m10 14 4-4m-5-1 4.5-4.5a4.25 4.25 0 0 1 6 6L16 14M8 10l-3.5 3.5a4.25 4.25 0 0 0 6 6L15 15",
  }[name] +
  '"/></svg>';
const cash = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
// All interpolated example strings originate in the bundled fictional fixtures.
// The frame gets no account credentials or real signing or payment tools.
const sample = JSON.parse($("#widget-data").textContent);
function mountCard() {
  const opening = $(".opening"),
    trigger = $("[data-do=preview]"),
    tray = $("#inline"),
    body = $(".widgetBody");
  let index = Number(opening.dataset.first),
    example = sample.cases[index],
    current = example.choices.plus0;
  let frame = body.querySelector("iframe"),
    frameExample = -1;
  let expanded = false,
    loaded = false,
    animation = 0,
    scrollStart = 0,
    autoFollow = true,
    signing = false;
  const listen = (node, event, fn) => node.addEventListener(event, fn, { passive: true });

  const still = matchMedia("(prefers-reduced-motion: reduce)");

  const wide = matchMedia("(min-width:1030px)");
  let phase = "review",
    gate = "standard",
    notesWanted = wide.matches;
  const panel = $(".composer"),
    hints = $(".hintBtn"),
    notes = $(".assistant"),
    slot = $(".cardSlot");
  const money = cash;
  const rotation = $(".rotation"),
    examples = $(".examples");
  const buttons = examples.querySelectorAll("[data-example]");
  const requests = $(".requests").children;
  const gateAsk = $(".gateAsk");
  let rotating = !still.matches && !opening.hasAttribute("data-fixed"),
    timer,
    hovering = false;
  function schedule() {
    clearTimeout(timer);
    rotation.hidden = expanded;
    rotation.setAttribute("aria-label", rotating ? "Pause examples" : "Play examples");
    rotation.innerHTML = icon(rotating ? "pause" : "play", 16);
    if (rotating && !expanded && !document.hidden && !hovering) {
      timer = setTimeout(() => {
        if (panel.getBoundingClientRect().top >= 0 && $("#benefit").getBoundingClientRect().bottom >= innerHeight && !panel.contains(document.activeElement)) selectExample((index + 1) % sample.cases.length);
        schedule();
      }, 8000);
    }
  }
  function selectExample(i) {
    index = i;
    example = sample.cases[i];
    current = example.choices.plus0;
    frameExample = -1;
    stopUpdates();
    signedView = null;
    tourNext.hidden = true;
    tourEnd.hidden = true;
    showOriginal = false;
    phase = "review";
    later = false;
    gate = "standard";
    signing = false;
    notesWanted = wide.matches;
    buttons.forEach((b, k) => {
      b.setAttribute("aria-pressed", String(k === i));
      requests[k].classList.toggle("active", k === i);
    });
    // On a phone the tabs scroll sideways: keep the chosen one in view without moving the page.
    const row = buttons[i].parentElement;
    if (row.scrollWidth > row.clientWidth) row.scrollTo({ left: row.scrollLeft + buttons[i].getBoundingClientRect().left - row.getBoundingClientRect().left - 8, behavior: still.matches ? "instant" : "smooth" });
    notes.querySelector(".privacy span").textContent = "Only you can see this, " + example.signer.split(" ")[0];
    const [heading, reason, advice] = example.note;
    $(".observations").innerHTML = "<strong>" + heading + "</strong><p>" + reason + "</p><p>" + advice + "</p>";
    notes.querySelector("details").open = false;
    notes.querySelector("summary").textContent = "Compare " + example.quotes.length + (example.job === "photographer" ? " full-day" : "") + " quotes";
    notes.querySelector("dl").innerHTML = example.quotes
      .map(([name, detail, price]) => "<dt>" + name + "<span>" + detail + "</span></dt><dd>" + price + "</dd>")
      .join("");
    panel.style.setProperty("--sender", example.stage);
    changeExample();
  }
  const loading = $(".sampleLoad");
  const retry = loading.querySelector("button");
  const samplePdf = loading.querySelector("a");
  let slow, stalled;
  function clearLoading() {
    clearTimeout(slow);
    clearTimeout(stalled);
    loading.hidden = true;
    slot.style.visibility = "";
  }
  function loadCard() {
    clearLoading();
    loaded = false;
    syncNotes();
    // A blocked or unavailable frame may still fire "load". Only a real
    // size message from the current card counts as a successful render.
    slot.style.visibility = "hidden";
    slow = setTimeout(() => {
      loading.querySelector("span").textContent = "Loading sample agreement…";
      loading.hidden = false;
      retry.hidden = samplePdf.hidden = true;
      resize("open");
    }, 200);
    stalled = setTimeout(() => {
      loading.querySelector("span").textContent = "The preview is taking longer than expected.";
      retry.hidden = false;
      samplePdf.hidden = example.slug !== "fence";
      resize("open");
    }, 4500);
    const fresh = frame.cloneNode(false);
    fresh.height = "1";
    fresh.src = "/tour/example";
    frame.replaceWith(fresh);
    frame = fresh;
    frameExample = index;
  }
  listen(retry, "click", () => {
    trigger.focus({ preventScroll: true });
    autoFollow = true;
    loadCard();
  });
  listen(rotation, "click", () => {
    rotating = !rotating;
    rotation.blur();
    if (rotating) {
      hovering = false;
      selectExample((index + 1) % sample.cases.length);
    }
    schedule();
  });
  listen(panel, "pointerenter", (e) => {
    if (e.pointerType === "mouse") {
      hovering = true;
      schedule();
    }
  });
  listen(panel, "pointerleave", () => {
    hovering = false;
    schedule();
  });
  listen(document, "visibilitychange", schedule);
  listen(still, "change", () => {
    if (still.matches) {
      rotating = false;
      schedule();
    }
  });
  buttons.forEach((b, i) =>
    listen(b, "click", () => {
      if (!expanded) {
        if (i !== index) selectExample(i);
        trigger.click();
      } else if (i !== index) restart(i);
      else {
        autoFollow = true;
        resize("open");
      }
    }),
  );
  function syncNotes() {
    const allowed = expanded && loaded && phase === "review" && !signing;
    const show = allowed && notesWanted;
    hints.hidden = !allowed;
    $(".promptFoot .light").hidden = allowed;
    hints.setAttribute("aria-expanded", String(show));
    gateAsk.hidden = example.slug !== "fence" || gate !== "standard";
    panel.style.setProperty("--notes-y", tray.offsetTop + 18 + "px");
    notes.inert = !show;
    slot.inert = !loaded || (show && !wide.matches);
    panel.classList.toggle("withNotes", show);
  }
  listen(hints, "click", () => {
    notesWanted = !notesWanted;
    syncNotes();
    if (notesWanted && !wide.matches) notes.scrollIntoView({ block: "nearest", behavior: still.matches ? "instant" : "smooth" });
  });
  function closeNotes() {
    notesWanted = false;
    syncNotes();
    hints.focus({ preventScroll: true });
  }
  listen($(".assistant button"), "click", closeNotes);
  listen(window, "keydown", (e) => {
    if (e.key === "Escape" && !notes.inert) closeNotes();
  });
  listen(wide, "change", () => {
    notesWanted = wide.matches;
    syncNotes();
  });
  listen(window, "resize", syncNotes);

  // Preserve the signed original and render status changes on its rows.
  // Only the signer’s choices are actionable. Sender events are simulated.
  let delayedUpdate,
    signedView,
    showOriginal = false;
  const tourNext = $(".tourNext");
  const tourEnd = $(".tourEnd");
  const stopUpdates = () => clearTimeout(delayedUpdate);
  // One explicit request. The sender's response is simulated and the client
  // can review it before signing. No choice ever triggers another suggestion.
  function requestGate() {
    if (!loaded || signing || phase !== "review" || gate !== "standard" || example.slug !== "fence") return;
    gate = "requested";
    renderChats();
    if (!wide.matches) closeNotes();
    else syncNotes();
    pushView();
    continueLater();
  }
  listen(gateAsk, "click", requestGate);
  function applyWiderGate() {
    gate = "wide";
    current = example.choices[current.view.answers.group.Scope + "1wide"];
    $(".observations p:last-child").textContent = "The revised 48-inch gate clears your 42-inch mower.";
    syncNotes();
    changeExample();
    if (loaded) pushView();
  }
  function continueLater() {
    stopUpdates();
    if (!expanded || document.hidden) return;
    if (phase === "review" && gate === "requested") {
      delayedUpdate = setTimeout(applyWiderGate, 1450);
      return;
    }
    const next = { signed: "paid", accepted: "complete" }[phase];
    if (next) delayedUpdate = setTimeout(() => advance(next), phase === "signed" ? 1700 : 2100);
  }
  listen(document, "visibilitychange", continueLater);
  function original(name, mark) {
    const { sign, ...view } = current.view;
    return {
      ...view,
      closed: "Original agreement · Signed",
      signedBy: { name, mark, on: "2026-12-11" },
      parts: view.parts.map((part) => {
        if (part.kind === "lines") return { ...part, items: part.items.filter((item) => item.on).map(({ pick, group, ...line }) => line) };
        return part;
      }),
    };
  }
  const chats = $(".chats");
  const steps = $(".storySteps");
  const stageButtons = steps.querySelectorAll("button");
  const senderDoc = $(".sender .chatDocument");
  const recipientDoc = $(".recipient .chatDocument");
  const reviewAction = $(".storyReview");
  const changeAction = $("[data-do=show-change]");
  const gateAction = $(".storyGate");
  let later = false;
  steps.hidden = false;
  listen($(".conversation"), "focusin", () => {
    rotating = false;
    schedule();
  });
  for (const button of stageButtons) {
    listen(button, "click", () => {
      later = button.dataset.stage === "change";
      renderChats();
    });
  }
  function chatSide(side, person, answer, message) {
    const chat = chats.querySelector("." + side);
    chat.querySelector(".chatAvatar").textContent = person[0];
    chat.querySelector("h3").textContent = person + "’s chat";
    if (side === "sender") chat.querySelector(".chatAsk").textContent = message;
    chat.querySelector(".chatAnswer p").textContent = answer;
  }
  function renderChats() {
    const { sender, signer, title, pct, price, change, deadline, slug } = example;
    const from = sender.split(" ")[0], to = signer.split(" ")[0];
    const { amount, deposit, revised, remaining } = current;
    const done = phase === "complete", kept = phase === "declined";
    const locked = phase !== "review" || signing || gate === "requested";
    const wider = gate === "wide";
    const lines = current.view.parts.find(p => p.kind === "lines").items;
    const terms = current.view.parts.find(p => p.kind === "notice").text;
    const row = (label, value) => '<div class="chatRow"><span>' + label + '</span><b>' + value + '</b></div>';
    const heading = (label) => '<div class="chatBrand">YesDoc<span>.</span><small>' + label + '</small></div>';
    for (const button of stageButtons) button.setAttribute("aria-pressed", String(later === (button.dataset.stage === "change")));
    senderDoc.hidden = recipientDoc.hidden = false;
    reviewAction.hidden = later;
    changeAction.hidden = !later;
    changeAction.disabled = signing || gate === "requested";
    changeAction.querySelector("span").textContent = done || kept ? "View agreement" : "View change order";
    gateAction.hidden = later || slug !== "fence" || wider || locked;
    reviewAction.querySelector("span").textContent = phase === "review" ? "Review & sign" : "View signed agreement";
    if (later) {
      chatSide("sender", from, "I’ve kept the " + money(deposit) + " deposit on the agreement. The new price needs both signatures.",
        "Add " + example.extra + " for " + money(price) + ". Keep the deposit we already received.");
      chatSide("recipient", to,
        kept ? "You kept the original terms. The balance is still " + money(amount - deposit) + "." :
          (done ? "You both approved " : "The only addition is ") + example.extra + ". Your deposit still counts.");
      senderDoc.innerHTML = heading("Change order") + '<h4>' + title + '</h4>' +
        row("Signed total", money(amount)) + row(change, "+ " + money(price)) +
        row("Proposed total", money(revised)) + '<p>The original stays on file.</p>';
      recipientDoc.innerHTML = heading(kept ? "Original kept" : done ? "Approved" : "For review") +
        row(kept ? "Signed total" : done ? "New total" : "If approved", money(kept ? amount : revised)) +
        row("Deposit received", "− " + money(deposit)) +
        row("Balance · " + deadline, money(kept ? amount - deposit : remaining));
      return;
    }
    if (wider) {
      chatSide("sender", from, "I updated the gate on Erin’s link. The fence prices and the deposit rate stay the same.",
        "Erin asked for a 48-inch gate. I can do that for $450.");
      chatSide("recipient", to,
        "Dale widened the gate to 48 inches. That gives your mower 6 inches to spare. The gate is now $450, up $100.");
    } else {
      chatSide("sender", from, example.reply, example.request);
      chatSide("recipient", to, example.review);
    }
    senderDoc.innerHTML = heading(wider ? "Revised offer" : "Offer") + '<h4>' + title + '</h4>' +
      lines.map(line => row(line.text, (line.pick === "tick" ? "+ " : "") + line.amount)).join("") +
      '<p>' + terms + '</p>';
    recipientDoc.innerHTML = heading(locked ? "Your selection" : "Try the options") +
      lines.map(line => '<label class="chatRow"><input type="' + (line.pick === "tick" ? "checkbox" : "radio") +
        '" name="' + (line.pick === "tick" ? "storyExtra" : "storyScope") + '" value="' + line.id +
        '"' + (line.on ? " checked" : "") + (locked ? " disabled" : "") + '><span>' + line.text +
        '</span><b>' + (line.pick === "tick" ? "+ " : "") + line.amount + '</b></label>').join("") +
      '<div aria-live="polite" aria-atomic="true">' + row("Total", money(amount)) + row(pct + "% on signing", money(deposit)) +
      row("Balance · " + deadline, money(amount - deposit)) + '</div>';
  }
  // The chat and full signing card use the same precomputed agreement versions.
  function changeExample() {
    const self = $("[data-self]");
    const picks = Object.keys(example.choices).find((key) => example.choices[key] === current);
    if (self) self.href = "/try?example=" + example.slug + "&picks=" + picks;
    if (example.slug === "listing") {
      $(".observations p").textContent = "On a $450,000 sale, Prairie Homes’ 2.5% commission comes to $11,250. Your selection costs " + money(11250 - current.amount) + " less.";
    }
    renderChats();
  }
  listen(recipientDoc, "change", (event) => {
    if (phase !== "review" || signing || gate === "requested" || later) return;
    const scope = recipientDoc.querySelector("input[type=radio]:checked").value;
    const extra = recipientDoc.querySelector("input[type=checkbox]").checked;
    current = example.choices[scope + Number(extra) + (gate === "wide" ? "wide" : "")];
    changeExample();
    recipientDoc.querySelector('input[value="' + event.target.value + '"]').focus({ preventScroll: true });
    if (loaded) pushView();
  });
  listen(gateAction, "click", () => {
    if (signing || phase !== "review" || gate !== "standard") return;
    applyWiderGate();
    reviewAction.focus({ preventScroll: true });
  });
  listen($(".recipient .chatAsk"), "click", () => {
    (later ? changeAction : reviewAction).click();
  });
  listen(reviewAction, "click", () => {
    notesWanted = false;
    syncNotes();
    showPreview();
  });
  listen(changeAction, "click", () => {
    if (gate === "requested" || signing) return;
    // A sample already signed and paid, even when opened before the main preview.
    if (phase === "review") {
      const { name, strokes } = sampleSignature();
      signedView = original(name, strokes);
      advance("proposed", false);
      loadCard();
    } else if (phase === "signed" || phase === "paid") advance("proposed");
    autoFollow = true;
    if (!expanded) {
      trigger.click();
      scrollStart = 0;
    } else if (loaded) resize("follow");
  });

  function currentView() {
    if (!signedView) return {
      ...current.view,
      update: { phase, gate: example.slug === "fence" ? gate : undefined, deadline: example.deadline },
    };
    const { change, sender, deadline, price } = example;
    const dollars = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return {
      ...signedView,
      update: {
        phase,
        original: showOriginal,
        change,
        sender,
        signer: signedView.signedBy.name,
        deadline,
        price: dollars(price),
        revised: dollars(current.revised),
        remaining: dollars(current.remaining),
      },
    };
  }
  function pushView() {
    reply({ method: "ui/notifications/tool-result", params: { structuredContent: { view: currentView() }, _meta: { "yesdoc/pass": "tour" } } });
  }
  function advance(next, refresh = true) {
    stopUpdates();
    phase = next;
    later = phase !== "signed";
    showOriginal = false;
    signing = false;
    syncNotes();
    tourNext.hidden = phase !== "paid";
    tourEnd.hidden = phase !== "complete" && phase !== "declined";
    if (phase === "paid") tourNext.querySelector("button").innerHTML = "See " + example.sender.split(" ")[0] + "’s update " + icon("next", 16);
    changeExample();
    continueLater();
    if (refresh && loaded) pushView();
  }
  listen(tourNext.querySelector("button"), "click", () => {
    if (phase === "paid") {
      autoFollow = true;
      advance("proposed");
    }
  });

  // Pin the top of the sentence even while the grid would normally recenter it.
  // Height and document scroll share a clock. A wheel or touch takes over scrolling.
  const interrupt = () => {
    autoFollow = false;
  };
  listen(window, "wheel", interrupt);
  listen(window, "touchstart", interrupt);
  listen(window, "keydown", (e) => {
    if (["PageUp", "PageDown", "Home", "End", "ArrowDown", "ArrowUp", " "].includes(e.key)) interrupt();
  });
  function resize(reason) {
    cancelAnimationFrame(animation);
    const from = tray.getBoundingClientRect().height,
      target = expanded ? body.offsetHeight : 0;
    const start = scrollY,
      top = tray.getBoundingClientRect().top + start;
    const margin = 24;
    const end = top + target + margin - innerHeight;
    let dest = start;
    if (reason === "open") dest = Math.min(top - 58, Math.max(start, end));
    if (reason === "restart") dest = Math.min(top - 58, Math.max(0, end));
    if (reason === "follow" || (reason === "open" && phase !== "review")) dest = Math.max(0, Math.min(top + 6, end));
    if (reason === "close") dest = scrollStart;
    if (reason === "sign") dest = Math.max(start, end);
    if (reason === "reset") dest = Math.min(start, Math.max(top - 8, end));
    const duration = still.matches ? 0 : reason === "open" ? 720 : reason === "close" || reason === "follow" ? 500 : 340;
    const then = performance.now();
    function tick(now) {
      const t = duration ? Math.min(1, Math.max(0, (now - then) / duration)) : 1;
      const mix = t * t * (3 - 2 * t);
      tray.style.height = from + (target - from) * mix + "px";
      if (autoFollow && dest !== start) window.scrollTo(0, start + (dest - start) * mix);
      if (t < 1) animation = requestAnimationFrame(tick);
      else {
        if (!expanded) opening.classList.remove("unfolded");
        else tray.style.height = "auto";
        animation = 0;
      }
    }
    tick(then);
  }
  listen(trigger, "click", () => {
    expanded = !expanded;
    continueLater();
    rotating = false;
    schedule();
    if (expanded && frameExample !== index) loadCard();
    if (!expanded && !loaded) {
      frameExample = -1;
      clearLoading();
    }
    if (expanded) {
      if (!opening.classList.contains("unfolded")) {
        scrollStart = scrollY;
        const pad = $(".chat").getBoundingClientRect().top - opening.getBoundingClientRect().top;
        opening.style.setProperty("--air", Math.max(0, pad) + "px");
        opening.classList.add("unfolded");
      }
    }
    autoFollow = true;
    tray.inert = !expanded;
    syncNotes();
    trigger.setAttribute("aria-expanded", String(expanded));
    trigger.querySelector("span").textContent = expanded ? "Hide contract" : "Preview contract";
    if (loaded || !expanded) resize(expanded ? "open" : "close");
  });
  listen($("[data-do=restart]"), "click", () => restart(index));
  function restart(i) {
    cancelAnimationFrame(animation);
    tray.style.height = tray.getBoundingClientRect().height + "px";
    selectExample(i);
    syncNotes();
    autoFollow = true;
    loadCard();
  }

  // Resample each fictional signature for the demo widget's 1000 × 300 pad.
  function sampleSignature() {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const strokes = example.mark.map((d) => {
      path.setAttribute("d", d);
      const length = path.getTotalLength(),
        count = Math.ceil(length / 7);
      return Array.from({ length: count + 1 }, (_, i) => {
        const { x, y } = path.getPointAtLength((length * i) / count);
        return [Math.round(x), Math.round(y)];
      });
    });
    return { name: example.signer, strokes };
  }
  function answer(name, args) {
    if (name === "demo_decide" && args.command === "review") {
      signing = false;
      syncNotes();
      renderChats();
      return {};
    }
    if (name === "demo_decide" && args.command === "gate") {
      requestGate();
      return {};
    }
    if (name === "try_answers" || name === "card_start_signing") {
      const a = args.answers;
      signing = name === "card_start_signing";
      current = example.choices[a.group.Scope + Number(Boolean(a.on?.extra)) + (gate === "wide" ? "wide" : "")];
      changeExample();
      if (name === "try_answers") return { view: currentView() };
      notesWanted = false;
      syncNotes();
      autoFollow = true;
      return { signing: { n: 1, consent: current.consent, signers: [{ id: "s1", name: example.signer }], fill: sampleSignature() } };
    }
    if (name === "card_send_code") return { challenge: "demo", demoCode: sample.code };
    if (name === "demo_decide" && signedView) {
      if (args.command === "version" && ["complete", "declined"].includes(phase)) {
        showOriginal = !showOriginal;
        pushView();
      } else if (phase === "proposed") {
        if (args.command === "initial") advance("accepted");
        if (args.command === "decline") advance("declined");
      }
      return {};
    }
    if (name === "card_sign") {
      signedView = original(args.name, args.mark);
      advance("signed", false);
      autoFollow = true;
      return { signed: true, say: "Agreement signed", view: currentView() };
    }
  }
  const reply = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const context = () => ({
    theme: "light",
    styles: { variables: { "--color-background-primary": "#ffffff", "--preview-width": frame.clientWidth + "px" } },
  });
  const observer = new ResizeObserver(() => reply({ method: "ui/notifications/host-context-changed", params: context() }));
  observer.observe(body);
  listen(window, "message", (event) => {
    if (event.origin !== "null" || frameExample !== index || event.source !== frame.contentWindow || event.data?.jsonrpc !== "2.0") return;
    const { id, method, params = {} } = event.data;
    if (method === "ui/initialize")
      return reply({
        id,
        result: { protocolVersion: "2026-01-26", hostInfo: { name: "YesDoc demo", version: "1" }, hostCapabilities: {}, hostContext: context() },
      });
    if (method === "ui/notifications/initialized") return pushView();
    if (method === "ui/notifications/size-changed") {
      const next = Math.ceil(Number(params.height)) + 2;
      if (!(next > 120 && next < 6000)) return;
      const before = Number(frame.height);
      const first = !loaded;
      const oldHeight = tray.getBoundingClientRect().height;
      loaded = true;
      if (first) {
        clearLoading();
        syncNotes();
        tray.style.height = oldHeight + "px";
      }
      frame.height = String(next);
      if (!expanded || next === before) return;
      if (phase !== "review") {
        tray.style.height = oldHeight + "px";
        resize(first && oldHeight === 0 ? "open" : "follow");
        return;
      }
      if (first && before === 1 && tray.offsetHeight > 0) {
        resize("restart");
        return;
      }
      if (first || Math.abs(next - before) > 30) {
        tray.style.height = body.offsetHeight - next + before + "px";
        if (first) tray.style.height = before === 1 ? "0px" : tray.style.height;
        resize(first && before === 1 ? "open" : signing && next > before ? "sign" : "reset");
      }
      return;
    }
    if (method === "tools/call") {
      const data = answer(params.name, params.arguments);
      return reply({ id, result: { content: [], structuredContent: { ok: true, ...data } } });
    }
    if (id !== undefined) reply({ id, result: {} });
  });
  selectExample(index);
  schedule();
  // In-page links must also work after the first visit, including when the
  // visitor hid the preview without changing the hash.
  function showPreview() {
    trigger.focus({ preventScroll: true });
    if (!expanded) trigger.click();
    else {
      autoFollow = true;
      resize("open");
    }
  }
  for (const link of document.querySelectorAll('a[href="#try"], a[href="/#try"]')) {
    // Keep the chosen industry and any options on the current page.
    link.href = "#try";
    link.addEventListener("click", (event) => {
      if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      if (location.hash !== "#try") history.pushState(null, "", "#try");
      showPreview();
    });
  }
  if (location.hash === "#try") showPreview();
  if (location.hash === "#change") $("[data-do=show-change]").click();
}
// Sections of the old homepage have their own URLs now. Keep shared links working.
const moved = new Map([
  ["#assistant", "/ai"],
  ["#reader", "/ai#reader"],
  ["#forms", "/pdf"],
  ["#pdf", "/pdf"],
  ["#agents", "/developers"],
  ["#proof", "/trust"],
  ["#pricing", "/pricing"],
]);
const destination = moved.get(location.hash);
if (destination) location.replace(destination);
else mountCard();
