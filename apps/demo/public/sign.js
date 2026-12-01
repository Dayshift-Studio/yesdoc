// The signature pad. Strokes are kept as whole-number points in a 1000 x 300
// box, which is what the server draws on the signature page.

const pad = document.querySelector("canvas[data-pad]");
if (pad) {
  const form = pad.closest("form");
  const field = form.elements.mark;
  const ink = pad.getContext("2d");
  let strokes = [];
  try {
    const kept = JSON.parse(field.value || "[]");
    if (Array.isArray(kept)) strokes = kept;
  } catch {
    // Start with an empty pad.
  }
  let current = null;

  function draw() {
    ink.clearRect(0, 0, pad.width, pad.height);
    ink.lineWidth = 5;
    ink.lineCap = "round";
    ink.lineJoin = "round";
    ink.strokeStyle = "#14233b";
    for (const stroke of strokes) {
      ink.beginPath();
      stroke.forEach(([x, y], i) => (i ? ink.lineTo(x, y) : ink.moveTo(x, y)));
      if (stroke.length === 1) ink.lineTo(stroke[0][0] + 1, stroke[0][1] + 1);
      ink.stroke();
    }
    field.value = strokes.length ? JSON.stringify(strokes) : "";
    pad.classList.toggle("drawn", strokes.length > 0);
  }

  function point(event) {
    const box = pad.getBoundingClientRect();
    const clamp = (value, most) => Math.max(0, Math.min(most, Math.round(value)));
    return [clamp(((event.clientX - box.left) / box.width) * 1000, 1000), clamp(((event.clientY - box.top) / box.height) * 300, 300)];
  }

  pad.addEventListener("pointerdown", (event) => {
    if (strokes.length >= 200) return;
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    current = [point(event)];
    strokes.push(current);
    draw();
  });
  pad.addEventListener("pointermove", (event) => {
    if (!current) return;
    event.preventDefault();
    const next = point(event);
    const last = current.at(-1);
    // Skip points that barely move, and stop well inside the server's limit.
    if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 3) return;
    if (strokes.reduce((sum, stroke) => sum + stroke.length, 0) >= 15000) return;
    current.push(next);
    draw();
  });
  for (const name of ["pointerup", "pointercancel"]) pad.addEventListener(name, () => (current = null));

  form.querySelector("[data-clear]")?.addEventListener("click", () => {
    strokes = [];
    draw();
  });

  form.addEventListener("submit", (event) => {
    const points = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
    if (points >= 2) return;
    event.preventDefault();
    pad.focus();
    pad.classList.add("missing");
    document.getElementById("pad-label").textContent = "Draw your signature in the box before signing";
  });

  draw();
}
