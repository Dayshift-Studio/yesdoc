// Bring a failed submission back to its message, even on a long agreement.
const problem = document.querySelector("#sign .notice[role=alert]");
if (problem) {
  problem.tabIndex = -1;
  problem.focus();
}

// Minimal smooth single-stroke vector glyphs in a 0..10 x 0..10 grid (y=0 cap, y=10 baseline, y=13 descender).
// Rendered with quadratic midpoint smoothing, so gentle curves become silky handwritten ink on canvas, SVG, and PDF.
const GLYPHS = {
  A: { w: 9, s: [[[1, 10], [4.5, 0], [8.2, 10]], [[2.4, 6.5], [6.8, 6.3]]] },
  B: { w: 8.5, s: [[[1.5, 0.5], [1.2, 10]], [[1.5, 0.6], [6, 0.4], [7.2, 2.6], [5.8, 4.8], [1.6, 5]], [[1.6, 5], [6.6, 5.1], [7.8, 7.6], [6.2, 9.8], [1.2, 10]]] },
  C: { w: 8.5, s: [[[7.6, 2], [5.4, 0.2], [2.4, 1.4], [1.2, 5.2], [2.6, 9.2], [5.6, 10], [7.8, 8.2]]] },
  D: { w: 9, s: [[[1.5, 0.5], [1.2, 10]], [[1.5, 0.6], [5.8, 0.6], [8, 3.2], [7.8, 7], [5.6, 9.8], [1.2, 10]]] },
  E: { w: 8, s: [[[7.2, 0.6], [1.6, 0.6], [1.2, 10], [7.4, 9.8]], [[1.5, 5], [6, 4.9]]] },
  F: { w: 7.5, s: [[[7, 0.6], [1.6, 0.6], [1.2, 10]], [[1.5, 5], [5.8, 4.9]]] },
  G: { w: 9, s: [[[7.8, 2.2], [5.6, 0.2], [2.4, 1.5], [1.2, 5.4], [2.6, 9.3], [5.8, 10], [7.8, 8.2], [7.8, 5.6], [5, 5.6]]] },
  H: { w: 9, s: [[[1.6, 0.4], [1.2, 10]], [[7.6, 0.4], [7.2, 10]], [[1.5, 5], [7.4, 4.9]]] },
  I: { w: 5.5, s: [[[1.4, 0.6], [4.4, 0.6]], [[2.9, 0.6], [2.6, 9.8]], [[1.2, 9.8], [4.2, 9.8]]] },
  J: { w: 7, s: [[[5.8, 0.6], [5.2, 7.6], [3.8, 10], [1.6, 9.6], [0.9, 7.8]]] },
  K: { w: 8.5, s: [[[1.5, 0.4], [1.2, 10]], [[7.4, 0.6], [1.6, 5.4], [7.8, 10]]] },
  L: { w: 7.5, s: [[[1.6, 0.4], [1.2, 9.8], [7, 9.8]]] },
  M: { w: 10.5, s: [[[1.2, 10], [2, 0.5], [5.3, 6.8], [8.6, 0.5], [9.4, 10]]] },
  N: { w: 9, s: [[[1.3, 10], [1.6, 0.5], [7.6, 9.8], [7.9, 0.5]]] },
  O: { w: 9.2, s: [[[4.8, 0.3], [2, 1.8], [1.2, 5.2], [2.4, 8.8], [5, 10], [7.6, 8.6], [8.2, 5], [7.2, 1.6], [4.8, 0.3]]] },
  P: { w: 8.2, s: [[[1.5, 0.5], [1.2, 10]], [[1.5, 0.6], [6, 0.5], [7.4, 2.8], [6, 5.2], [1.5, 5.4]]] },
  Q: { w: 9.5, s: [[[4.8, 0.3], [2, 1.8], [1.2, 5.2], [2.4, 8.8], [5, 10], [7.6, 8.6], [8.2, 5], [7.2, 1.6], [4.8, 0.3]], [[5.6, 7.6], [8.8, 10.6]]] },
  R: { w: 8.6, s: [[[1.5, 0.5], [1.2, 10]], [[1.5, 0.6], [6, 0.5], [7.4, 2.8], [5.8, 5.2], [1.5, 5.3], [7.6, 10]]] },
  S: { w: 8.2, s: [[[7.2, 1.8], [5.2, 0.3], [2.4, 1], [1.6, 3], [3.2, 4.7], [6.2, 5.8], [7.4, 7.8], [5.8, 9.8], [2.8, 9.9], [1.2, 8.4]]] },
  T: { w: 8.2, s: [[[0.8, 0.7], [7.6, 0.5]], [[4.2, 0.6], [3.8, 10]]] },
  U: { w: 8.8, s: [[[1.5, 0.5], [1.5, 7.2], [3.2, 9.8], [5.8, 9.8], [7.4, 7.2], [7.6, 0.5]]] },
  V: { w: 8.8, s: [[[1.2, 0.5], [4.4, 10], [7.8, 0.5]]] },
  W: { w: 11, s: [[[1, 0.5], [3, 10], [5.5, 3.4], [8, 10], [10.2, 0.5]]] },
  X: { w: 8.5, s: [[[1.4, 0.6], [7.4, 10]], [[7.4, 0.6], [1.4, 10]]] },
  Y: { w: 8.5, s: [[[1.2, 0.5], [4.3, 5.3], [7.6, 0.5]], [[4.3, 5.3], [4, 10]]] },
  Z: { w: 8.2, s: [[[1.4, 0.7], [7.4, 0.7], [1.3, 9.8], [7.5, 9.8]]] },
  a: { w: 7, s: [[[5.8, 4.6], [3.6, 3.6], [1.5, 5.2], [1.4, 8.4], [3.4, 9.9], [5.6, 8.2], [5.9, 4.4], [5.8, 9.8], [6.8, 9.6]]] },
  b: { w: 7.2, s: [[[1.6, 0.2], [1.3, 9.9]], [[1.4, 5.6], [3.6, 3.8], [5.8, 5], [6.1, 8], [4.2, 9.9], [1.4, 9.4]]] },
  c: { w: 6.4, s: [[[5.8, 4.8], [3.8, 3.7], [1.6, 5.2], [1.4, 8.2], [3.4, 9.9], [5.9, 8.8]]] },
  d: { w: 7.2, s: [[[5.8, 5.2], [3.8, 3.8], [1.6, 5.2], [1.5, 8.4], [3.5, 9.9], [5.8, 8.2]], [[6, 0.2], [5.8, 9.9], [6.8, 9.6]]] },
  e: { w: 6.6, s: [[[1.5, 6.8], [5.7, 6.2], [5.5, 4.3], [3.4, 3.7], [1.5, 5.4], [1.6, 8.4], [3.8, 9.9], [6, 8.8]]] },
  f: { w: 5.5, s: [[[5.2, 1], [3.4, 0.2], [2.4, 2.2], [2.1, 10]], [[0.8, 4.4], [4.8, 4.3]]] },
  g: { w: 7.2, s: [[[5.8, 4.8], [3.6, 3.7], [1.6, 5.2], [1.6, 8.2], [3.6, 9.6], [5.8, 8]], [[6, 4.2], [5.6, 11.4], [3.8, 13.2], [1.6, 12.6], [1.2, 11.2]]] },
  h: { w: 7.2, s: [[[1.6, 0.2], [1.3, 9.9]], [[1.4, 6.2], [3.6, 3.9], [5.6, 4.8], [5.8, 9.8], [6.8, 9.5]]] },
  i: { w: 3.6, s: [[[1.9, 4.1], [1.7, 9.7], [2.7, 9.5]], [[1.9, 1.8], [2.1, 2.2]]] },
  j: { w: 4.2, s: [[[2.8, 4.1], [2.4, 11.4], [1.1, 13.1], [0.2, 12.2]], [[2.8, 1.8], [3, 2.2]]] },
  k: { w: 6.8, s: [[[1.6, 0.2], [1.3, 9.9]], [[5.8, 4], [1.6, 7], [6, 9.9]]] },
  l: { w: 3.8, s: [[[2.1, 0.3], [1.7, 9.5], [3, 9.7]]] },
  m: { w: 9.8, s: [[[1.2, 9.8], [1.4, 4.1]], [[1.4, 5.8], [3.2, 3.8], [4.8, 5], [4.9, 9.8]], [[4.9, 5.8], [6.8, 3.8], [8.4, 5], [8.6, 9.8], [9.4, 9.5]]] },
  n: { w: 7.2, s: [[[1.3, 9.8], [1.5, 4.1]], [[1.5, 5.8], [3.6, 3.8], [5.6, 4.9], [5.8, 9.8], [6.8, 9.5]]] },
  o: { w: 7, s: [[[3.6, 3.8], [1.6, 5.2], [1.4, 8.2], [3.5, 9.9], [5.7, 8.4], [5.8, 5.3], [3.6, 3.8]]] },
  p: { w: 7.2, s: [[[1.6, 4], [1.2, 13]], [[1.6, 5.4], [3.8, 3.8], [5.8, 5], [5.8, 8.2], [3.8, 9.8], [1.5, 9.2]]] },
  q: { w: 7.2, s: [[[5.8, 5], [3.8, 3.8], [1.6, 5.2], [1.6, 8.2], [3.8, 9.7], [5.8, 8.2]], [[5.9, 4], [5.5, 13]]] },
  r: { w: 5.4, s: [[[1.4, 9.8], [1.6, 4.1]], [[1.6, 6], [3.4, 3.9], [5, 4.4]]] },
  s: { w: 6.2, s: [[[5.3, 4.6], [3.4, 3.7], [1.6, 4.7], [2.4, 6.4], [4.8, 7.2], [5.2, 8.9], [3.2, 9.9], [1.2, 9]]] },
  t: { w: 5.2, s: [[[2.5, 1.1], [2.2, 9.2], [3.6, 9.8], [4.8, 9.2]], [[0.9, 4.2], [4.4, 4.1]]] },
  u: { w: 7.2, s: [[[1.5, 4.1], [1.5, 8.3], [3.3, 9.9], [5.5, 8.2]], [[5.7, 4.1], [5.6, 9.8], [6.6, 9.5]]] },
  v: { w: 6.8, s: [[[1.2, 4.1], [3.5, 9.8], [6, 4.1]]] },
  w: { w: 9.4, s: [[[1, 4.1], [2.7, 9.8], [4.7, 5.4], [6.7, 9.8], [8.6, 4.1]]] },
  x: { w: 6.8, s: [[[1.4, 4.1], [5.8, 9.8]], [[5.8, 4.1], [1.4, 9.8]]] },
  y: { w: 7, s: [[[1.4, 4.1], [3.6, 9.4]], [[6, 4.1], [3.2, 11.4], [1.8, 13.1], [0.8, 12.6]]] },
  z: { w: 6.4, s: [[[1.3, 4.2], [5.6, 4.2], [1.2, 9.8], [5.7, 9.8]]] },
  "0": { w: 7.5, s: [[[3.8, 0.5], [1.6, 2.4], [1.4, 7.4], [3.8, 9.9], [6, 7.6], [6, 2.5], [3.8, 0.5]]] },
  "1": { w: 5.5, s: [[[1.6, 2.4], [3.2, 0.6], [3, 9.8]], [[1.4, 9.8], [4.6, 9.8]]] },
  "2": { w: 7.5, s: [[[1.4, 2.4], [3.6, 0.5], [6, 1.8], [5.8, 4.6], [1.2, 9.8], [6.4, 9.8]]] },
  "3": { w: 7.4, s: [[[1.5, 1.8], [3.8, 0.5], [6, 2.2], [4.4, 4.8], [3, 5]], [[4.4, 4.8], [6.2, 7.2], [4.4, 9.9], [1.6, 9.2]]] },
  "4": { w: 7.6, s: [[[5.6, 9.8], [5.6, 0.6], [1.2, 6.8], [6.8, 6.8]]] },
  "5": { w: 7.4, s: [[[6, 0.7], [2, 0.7], [1.6, 4.8], [4.4, 4.2], [6.2, 6.6], [4.6, 9.8], [1.6, 9.2]]] },
  "6": { w: 7.4, s: [[[5.8, 1.4], [3.4, 0.6], [1.6, 3.8], [1.6, 8.2], [3.8, 9.9], [6, 7.8], [5.6, 5.2], [3.4, 4.4], [1.6, 5.8]]] },
  "7": { w: 7.2, s: [[[1.2, 0.7], [6.2, 0.7], [2.6, 9.9]]] },
  "8": { w: 7.4, s: [[[3.8, 4.8], [1.8, 3], [2.6, 0.8], [5, 0.8], [5.8, 3], [3.8, 4.8], [1.5, 7.2], [2.6, 9.9], [5.2, 9.9], [6.1, 7.2], [3.8, 4.8]]] },
  "9": { w: 7.4, s: [[[5.8, 3.6], [4, 5.4], [1.8, 4.4], [1.8, 1.8], [3.8, 0.5], [5.9, 2.4], [5.4, 7.4], [3.4, 9.9], [1.6, 9.4]]] },
  "-": { w: 5.5, s: [[[1.2, 6], [4.4, 6]]] },
  "'": { w: 3, s: [[[1.6, 0.6], [1.1, 2.8]]] },
  ".": { w: 3, s: [[[1.4, 9.2], [1.6, 9.6]]] },
  "/": { w: 6, s: [[[5, 0.6], [1, 10]]] },
};

/** Generates smooth handwritten vector strokes in YesDoc's native 1000x300 Mark space from a typed name. */
function typedMark(rawName, style = "script") {
  const clean = String(rawName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  if (!clean) return [];
  const isScript = style !== "italic";
  const skew = isScript ? -0.32 : -0.16;
  const gap = isScript ? 0.35 : 1.0;
  const rawStrokes = [];
  let cursor = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (ch === " ") {
      cursor += isScript ? 5.2 : 6.2;
      continue;
    }
    const g = GLYPHS[ch] || GLYPHS[ch.toLowerCase()] || GLYPHS[ch.toUpperCase()];
    if (!g) {
      cursor += 4;
      continue;
    }
    const wave = isScript ? Math.sin(i * 0.9) * 0.28 : 0;
    for (const stroke of g.s) {
      rawStrokes.push(
        stroke.map(([gx, gy]) => {
          const sx = cursor + gx + (10 - gy) * (-skew);
          const sy = gy + wave;
          return [sx, sy];
        }),
      );
    }
    cursor += g.w + gap;
  }
  if (!rawStrokes.length) return [];
  if (isScript && cursor > 10) {
    rawStrokes.push([
      [cursor * 0.08, 12.2],
      [cursor * 0.45, 11.4],
      [cursor * 0.88, 11.8],
    ]);
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of rawStrokes) {
    for (const [x, y] of s) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const padX = 54;
  const padY = 44;
  const scale = Math.min((1000 - padX * 2) / spanX, (300 - padY * 2) / spanY, 16);
  const offsetX = (1000 - spanX * scale) / 2 - minX * scale;
  const offsetY = (300 - spanY * scale) / 2 - minY * scale;
  const clamp = (v, hi) => Math.max(0, Math.min(hi, Math.round(v)));
  const out = [];
  let totalPts = 0;
  for (const s of rawStrokes) {
    if (out.length >= 195) break;
    const pts = s.map(([x, y]) => [clamp(x * scale + offsetX, 1000), clamp(y * scale + offsetY, 300)]);
    if (totalPts + pts.length > 14000) break;
    totalPts += pts.length;
    out.push(pts);
  }
  return out;
}

// The signature pad. Strokes are kept as whole-number points in a 1000 x 300
// box, which is what the server draws on the signature page.

const pad = document.querySelector("canvas[data-pad]");
if (pad) {
  const form = pad.closest("form");
  const field = form.elements.mark;
  const nameInput = form.elements.name;
  const ink = pad.getContext("2d");
  const modeWrap = form.querySelector("[data-pad-modes]");
  const styleWrap = form.querySelector("[data-pad-styles]");
  const padHint = form.querySelector(".pad-hint");
  const warning = document.getElementById("pad-warning");
  const undoBtn = form.querySelector("[data-undo]");
  const clear = form.querySelector("[data-clear]");

  let drawnStrokes = [];
  try {
    const kept = JSON.parse(field.value || "[]");
    if (Array.isArray(kept)) drawnStrokes = kept;
  } catch {
    // Start with an empty pad.
  }
  let mode = "draw";
  let style = "script";
  let current = null;
  let pointer = null;

  const activeStrokes = () => (mode === "type" ? typedMark(nameInput?.value || "", style) : drawnStrokes);

  function draw() {
    const strokes = activeStrokes();
    ink.clearRect(0, 0, pad.width, pad.height);
    ink.lineWidth = mode === "type" ? 4.4 : 5;
    ink.lineCap = "round";
    ink.lineJoin = "round";
    ink.strokeStyle = "#14233b";
    for (const stroke of strokes) {
      ink.beginPath();
      if (stroke.length === 1) {
        ink.moveTo(stroke[0][0], stroke[0][1]);
        ink.lineTo(stroke[0][0] + 1, stroke[0][1] + 1);
      } else if (stroke.length === 2) {
        ink.moveTo(stroke[0][0], stroke[0][1]);
        ink.lineTo(stroke[1][0], stroke[1][1]);
      } else {
        ink.moveTo(stroke[0][0], stroke[0][1]);
        for (let i = 1; i < stroke.length - 1; i += 1) {
          const midX = (stroke[i][0] + stroke[i + 1][0]) / 2;
          const midY = (stroke[i][1] + stroke[i + 1][1]) / 2;
          ink.quadraticCurveTo(stroke[i][0], stroke[i][1], midX, midY);
        }
        const last = stroke[stroke.length - 1];
        ink.lineTo(last[0], last[1]);
      }
      ink.stroke();
    }
    field.value = strokes.length ? JSON.stringify(strokes) : "";
    pad.classList.toggle("drawn", strokes.length > 0);
    pad.classList.toggle("typed", mode === "type");
    if (padHint) padHint.textContent = mode === "type" ? "Type your full name above" : "Sign here";
    if (undoBtn) undoBtn.hidden = mode !== "draw" || drawnStrokes.length === 0;
    if (clear) clear.hidden = mode !== "draw" || drawnStrokes.length === 0;
    if (strokes.some((stroke) => stroke.length >= 2) || strokes.length >= 2) {
      warning.hidden = true;
      pad.removeAttribute("aria-invalid");
    }
  }

  function setMode(next) {
    mode = next === "type" ? "type" : "draw";
    if (styleWrap) styleWrap.hidden = mode !== "type";
    modeWrap?.querySelectorAll("[data-mode]").forEach((btn) => {
      const on = btn.getAttribute("data-mode") === mode;
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", String(on));
    });
    if (mode === "type" && nameInput && !nameInput.value.trim()) nameInput.focus();
    draw();
  }

  if (modeWrap) {
    modeWrap.hidden = false;
    modeWrap.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setMode(btn.getAttribute("data-mode")));
    });
  }
  styleWrap?.querySelectorAll("[data-style]").forEach((btn) => {
    btn.addEventListener("click", () => {
      style = btn.getAttribute("data-style") || "script";
      styleWrap.querySelectorAll("[data-style]").forEach((b) => {
        const on = b.getAttribute("data-style") === style;
        b.classList.toggle("on", on);
        b.setAttribute("aria-pressed", String(on));
      });
      draw();
    });
  });
  nameInput?.addEventListener("input", () => {
    if (mode === "type") draw();
  });

  function point(event) {
    const box = pad.getBoundingClientRect();
    const clamp = (value, most) => Math.max(0, Math.min(most, Math.round(value)));
    return [clamp(((event.clientX - box.left) / box.width) * 1000, 1000), clamp(((event.clientY - box.top) / box.height) * 300, 300)];
  }

  pad.addEventListener("pointerdown", (event) => {
    if (pointer !== null || event.button !== 0) return;
    if (mode === "type") setMode("draw");
    if (drawnStrokes.length >= 200) return;
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    current = [point(event)];
    drawnStrokes.push(current);
    draw();
  });
  pad.addEventListener("pointermove", (event) => {
    if (!current || event.pointerId !== pointer) return;
    event.preventDefault();
    const next = point(event);
    const last = current.at(-1);
    // Skip points that barely move, and stop well inside the server's limit.
    if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 3) return;
    if (drawnStrokes.reduce((sum, stroke) => sum + stroke.length, 0) >= 15000) return;
    current.push(next);
    draw();
  });
  pad.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === pointer) {
      pointer = null;
      current = null;
    }
  });

  undoBtn?.addEventListener("click", () => {
    if (!drawnStrokes.length) return;
    drawnStrokes.pop();
    draw();
  });

  clear?.addEventListener("click", () => {
    drawnStrokes = [];
    draw();
    pad.focus();
  });

  form.addEventListener("submit", (event) => {
    const strokes = activeStrokes();
    const points = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
    if (points >= 2) return;
    event.preventDefault();
    warning.hidden = false;
    pad.setAttribute("aria-invalid", "true");
    if (mode === "type" && nameInput) nameInput.focus();
    else pad.focus();
  });

  draw();
}

// Sending a fresh code or a signature can take a moment. A double tap
// should make one request. Restore the controls when returning with Back.
for (const form of document.querySelectorAll("#sign form")) {
  const submit = form.querySelector("button:not([type=button])");
  if (!submit) continue;
  const label = submit.textContent;
  const action = form.getAttribute("action") || "";
  const busy = form.id === "sign-form" ? "Signing…" : action.endsWith("/forget") ? "Forgetting…" : "Sending code…";
  form.addEventListener("submit", (event) => {
    if (event.defaultPrevented) return;
    if (submit.disabled) return event.preventDefault();
    submit.disabled = true;
    submit.textContent = busy;
  });
  window.addEventListener("pageshow", () => {
    submit.disabled = false;
    submit.textContent = label;
  });
}

// The emailed code: however it arrives (typed, pasted with the email's words
// around it, or filled in from Mail), the box keeps just the six digits.
// Signing still waits for the Sign press: that press is the signature.
for (const box of document.querySelectorAll("input[data-code]")) {
  const tidy = () => {
    const digits = box.value.replace(/\D/g, "");
    const found = /(?:^|\D)(\d{3})[\s-]?(\d{3})(?!\d)/.exec(box.value);
    const code = digits.length === 6 ? digits : found ? found[1] + found[2] : digits.slice(0, 6);
    if (box.value !== code) box.value = code;
    box.classList.toggle("complete", code.length === 6);
  };
  box.addEventListener("input", tidy);
  box.addEventListener("paste", () => setTimeout(tidy, 0));
}
