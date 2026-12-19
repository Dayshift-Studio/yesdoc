// All times are seconds in the fictional conversation. Only the local
// playhead changes when a visitor clicks the sample approval.
const demo = document.querySelector("[data-review-demo]");
if (demo) mount(demo);

function mount(root) {
  const find = selector => root.querySelector(selector);
  const stage = find(".reviewStage");
  const chat = find("#reviewChat");
  const viewport = find(".reviewWindow");
  const history = find(".reviewHistory");
  const thread = find(".reviewThread");
  const messages = [...thread.querySelectorAll("[data-at]")].map(node => ({ node, at: Number(node.dataset.at) }));
  const steps = [...find(".reviewSteps").children];
  const bars = [...find(".reviewProgress").children];
  const toggle = find("[data-play]");
  const replay = find("[data-replay]");
  const send = find(".reviewSend button");
  const sent = find(".reviewSend span");
  const cursor = find(".reviewSend svg");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const chapters = [0, 8.5, 18, 28];
  const stills = [7.6, 11, 24];
  const press = 14.25;
  const duration = chapters.at(-1);
  const clamp = n => Math.min(1, Math.max(0, n));
  const ease = n => 1 - (1 - clamp(n)) ** 3;
  const smooth = n => clamp(n) ** 2 * (3 - 2 * clamp(n));

  let reduceMotion = reduced.matches;
  let playing = !reduceMotion;
  let time = playing ? 0 : stills[0];
  let visible = false;
  let frame, last, current, height, intro, moves;
  let manual = false;
  let previousTime;
  toggle.parentElement.hidden = false;
  find(".reviewSteps").hidden = false;
  find(".fetching").hidden = false;

  // Measure only when layout changes. Reserve the whole stage while the
  // chat opens so playback never moves content further down the page.
  function measure() {
    height = stage.clientHeight - (chat.offsetHeight - viewport.offsetHeight);
    const first = thread.firstElementChild;
    const loading = find(".fetching");
    loading.style.top = first.offsetHeight + 16 + "px";
    intro = first.offsetHeight + loading.offsetHeight + 22;
    let bottom = 0;
    moves = [];
    for (const { node, at } of messages) {
      if (node.parentElement !== thread || node === loading) continue;

      const next = Math.max(bottom, node.offsetTop + node.offsetHeight - height + 8);
      if (next > bottom) {
        moves.push({ start: at - (at < 18 ? .2 : .42), amount: next - bottom });
        bottom = next;
      }
    }
    render();
  }

  function render() {
    const chapter = time < chapters[1] ? 0 : time < chapters[2] ? 1 : 2;
    if (current !== chapter) {
      current = chapter;
      steps.forEach((step, i) => {
        if (i === chapter) step.setAttribute("aria-current", "step");
        else step.removeAttribute("aria-current");
        step.classList.toggle("past", i < chapter);
        step.firstElementChild.textContent = i < chapter ? "✓" : i + 1;
      });
    }
    bars.forEach((bar, i) => {
      const progress = clamp((time - chapters[i]) / (chapters[i + 1] - chapters[i]));
      bar.style.setProperty("--progress", progress);
    });

    const expansion = smooth((time - 3.05) / 1.03) * smooth((duration - time) / .48);
    const windowHeight = intro + (height - intro) * expansion;
    viewport.style.height = windowHeight + "px";
    let scroll = 0;
    for (const { start, amount } of moves) scroll += amount * smooth((time - start) / .95);
    // On pause, let people scroll back through the revealed conversation.
    // Keep the full thread measurable even when its future messages are clipped.
    if (playing) {
      thread.style.transform = "translateY(" + -scroll + "px)";
    } else {
      thread.style.transform = "";
      history.style.height = windowHeight + scroll + "px";
      viewport.scrollTop = scroll;
    }
    thread.style.opacity = clamp((duration - time) / .55);

    for (const {node, at} of messages) {
      // Settled messages need no animation work until a seek or replay.
      if (previousTime < at && time < at) continue;
      if (previousTime >= at + .46 && time >= at + .46 && !node.classList.contains("fetching")) continue;
      const age = time - at;
      const show = age >= 0 && (!node.classList.contains("fetching") || time < 3.35);
      node.style.visibility = show ? "visible" : "hidden";
      if (!show) continue;
      const u = clamp(age / .46);
      if (node.classList.contains("erin")) {
        const scale = 1 + .22 * (3.1 * (u - 1) ** 3 + 2.1 * (u - 1) ** 2);
        node.style.transform = "translateY(" + (14 * (1 - ease(u)) + 2 * Math.sin(Math.PI * u)) + "px) scale(" + scale + ")";
        node.style.opacity = clamp(u * 3);
      } else {
        node.style.opacity = ease(u) * (node.classList.contains("fetching") ? clamp((3.35 - time) / .32) : 1);
        node.style.transform = "translateY(" + (8 * (1 - ease(u))) + "px)";
      }
    }

    previousTime = time;
    const approved = time >= press + .12;
    send.hidden = approved;
    send.disabled = current !== 1 || time < 9.9;
    sent.hidden = !approved;
    const click = clamp(1 - Math.abs(time - press) / .16);
    const travel = 1 - ease((time - press + 1) / .88);
    cursor.style.opacity = manual || reduceMotion ? 0 : clamp((time - press + 1) * 4) * clamp((press + .55 - time) * 4);
    cursor.style.transform = "translate(" + -88 * travel + "px," + -53 * travel + "px) scale(" + (1 - .16 * click) + ")";
    send.style.transform = "scale(" + (1 - .055 * click) + ")";
  }

  function tick(now) {
    time += last == null ? 0 : Math.min(200, now - last) / 1000;
    last = now;
    if (time >= duration) {
      time %= duration;
      manual = false;
    }
    render();
    frame = requestAnimationFrame(tick);
  }

  function sync() {
    cancelAnimationFrame(frame);
    last = null;
    viewport.classList.toggle("paused", !playing);
    if (playing) {
      viewport.scrollTop = 0;
      history.style.height = "";
    }
    toggle.textContent = playing ? "Pause" : "Play";
    toggle.classList.toggle("playing", playing);
    toggle.setAttribute("aria-label", playing ? "Pause demo" : "Play demo");
    render();
    if (playing && visible && !document.hidden) frame = requestAnimationFrame(tick);
  }

  steps.forEach((step, i) => step.addEventListener("click", () => {
    manual = false;
    time = playing ? chapters[i] : stills[i];
    sync();
  }));
  toggle.addEventListener("click", () => {
    playing = !playing;
    sync();
  });
  replay.addEventListener("click", () => {
    playing = true;
    manual = false;
    time = 0;
    sync();
  });
  send.addEventListener("click", () => {
    manual = true;
    time = press + .2;
    sync();
  });
  send.addEventListener("focus", () => {
    if (send.matches(":focus-visible")) {
      playing = false;
      sync();
    }
  });
  reduced.addEventListener("change", event => {
    reduceMotion = event.matches;
    if (!reduceMotion) return;
    playing = false;
    time = current === 1 && send.hidden ? press + .4 : stills[current];
    sync();
  });
  document.addEventListener("visibilitychange", sync);
  const layout = new ResizeObserver(measure);
  layout.observe(stage);
  layout.observe(thread);
  new IntersectionObserver(([entry]) => {
    visible = entry.intersectionRatio >= .5;
    if (playing) sync();
  }, { threshold: .5 }).observe(stage);
  measure();
  sync();
}
