// Bring a failed submission back to its message, even on a long agreement.
const problem = document.querySelector("#sign .notice[role=alert]:not([hidden])");
if (problem) {
  problem.tabIndex = -1;
  problem.focus();
}

// A signature that was turned back is shown in the answer to the form itself. Point the address at the
// agreement instead, so a refresh reads the page again and never sends the same code twice.
if (location.pathname.endsWith("/sign")) {
  const challenge = document.querySelector("#sign-form input[name=challenge]")?.value;
  const agreement = location.pathname.slice(0, -"/sign".length) + (challenge ? "?c=" + encodeURIComponent(challenge) : "");
  history.replaceState(null, "", agreement);
  // The place on the page is added once it has loaded: any sooner and the browser moves the focus off the message.
  addEventListener("load", () => setTimeout(() => history.replaceState(null, "", agreement + "#sign")));
}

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
  let pointer = null;
  const warning = document.getElementById("pad-warning");
  const clear = form.querySelector("[data-clear]");

  function draw() {
    ink.clearRect(0, 0, pad.width, pad.height);
    ink.lineWidth = 5;
    ink.lineCap = "round";
    ink.lineJoin = "round";
    ink.strokeStyle = getComputedStyle(pad).color || "#2433a0";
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
    if (clear) clear.hidden = strokes.length === 0;
    if (strokes.some((stroke) => stroke.length >= 2) || strokes.length >= 2) {
      warning.hidden = true;
      pad.removeAttribute("aria-invalid");
    }
  }

  function point(event) {
    const box = pad.getBoundingClientRect();
    const clamp = (value, most) => Math.max(0, Math.min(most, Math.round(value)));
    return [clamp(((event.clientX - box.left) / box.width) * 1000, 1000), clamp(((event.clientY - box.top) / box.height) * 300, 300)];
  }

  pad.addEventListener("pointerdown", (event) => {
    if (pointer !== null || event.button !== 0 || strokes.length >= 200) return;
    event.preventDefault();
    pad.setPointerCapture(event.pointerId);
    pointer = event.pointerId;
    current = [point(event)];
    strokes.push(current);
    draw();
  });
  pad.addEventListener("pointermove", (event) => {
    if (!current || event.pointerId !== pointer) return;
    event.preventDefault();
    const next = point(event);
    const last = current.at(-1);
    // Skip points that barely move, and stop well inside the server's limit.
    if (Math.abs(next[0] - last[0]) + Math.abs(next[1] - last[1]) < 3) return;
    if (strokes.reduce((sum, stroke) => sum + stroke.length, 0) >= 15000) return;
    current.push(next);
    draw();
  });
  pad.addEventListener("lostpointercapture", (event) => {
    if (event.pointerId === pointer) {
      pointer = null;
      current = null;
    }
  });

  clear?.addEventListener("click", () => {
    strokes = [];
    draw();
    pad.focus();
  });

  form.addEventListener("submit", (event) => {
    const points = strokes.reduce((sum, stroke) => sum + stroke.length, 0);
    if (points >= 2) return;
    event.preventDefault();
    warning.hidden = false;
    pad.setAttribute("aria-invalid", "true");
    pad.focus();
  });

  draw();
}

// Only the frozen version and signer travel with a resend. Keep PDF inputs,
// ink and name in this tab. A changed agreement needs a fresh review.
const resend = document.getElementById("resend-code");
const signing = document.getElementById("sign-form");
if (resend && signing) {
  const again = signing.querySelector('[form="resend-code"]');
  const status = signing.querySelector("[data-resend-status]");
  const review = signing.querySelector("[data-review-again]");
  const code = signing.querySelector("[data-code]");
  const sign = signing.querySelector("[data-sign]");
  let expired = code.readOnly;
  let sending = false;
  signing.addEventListener("submit", event => {
    if (sending || !review.hidden) event.preventDefault();
    else if (!event.defaultPrevented) again.disabled = true;
  });
  window.addEventListener("pageshow", () => { again.disabled = sending || !review.hidden; });
  resend.addEventListener("submit", async event => {
    event.preventDefault();
    if (again.disabled || sending) return;
    sending = again.disabled = sign.disabled = code.readOnly = true;
    status.textContent = "Sending a new code…";
    try {
      const response = await fetch(resend.action, {
        method: "POST", headers: { Accept: "application/json" },
        body: new URLSearchParams(new FormData(resend)),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          review.hidden = false;
          signing.elements.agree.checked = false;
          review.focus();
        }
        status.textContent = data.error || "Couldn’t confirm delivery. Please try again.";
        return;
      }
      if (!data.challengeId) throw new Error("Missing challenge");
      signing.elements.challenge.value = data.challengeId;
      if (expired) problem?.remove();
      expired = false;
      history.replaceState(null, "", review.pathname + "?c=" + encodeURIComponent(data.challengeId) + "#sign");
      const demo = signing.querySelector(".code-demo .code");
      if (demo && data.demoCode) {
        demo.textContent = data.demoCode;
        demo.parentElement.hidden = false;
      }
      code.value = "";
      status.textContent = "New code sent. Enter the latest code.";
      code.focus();
    } catch {
      status.textContent = "Couldn’t confirm delivery. Your entries are still here. Check your connection and try again.";
    } finally {
      sending = false;
      again.disabled = !review.hidden;
      code.readOnly = expired || !review.hidden;
      code.dispatchEvent(new Event("input"));
    }
  });
}

// Sending a fresh code or a signature can take a moment. A double tap
// should make one request. Restore the controls when returning with Back.
for (const form of document.querySelectorAll("#sign form")) {
  const submit = form.querySelector("button:not([type=button]):not([form])");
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
    // Sign waits for the whole code, so a half-typed one is never sent.
    if (sign) sign.disabled = box.readOnly || code.length !== 6;
  };
  const sign = box.form?.querySelector("button[data-sign]");
  box.addEventListener("input", tidy);
  box.addEventListener("paste", () => setTimeout(tidy, 0));
  window.addEventListener("pageshow", tidy);
  tidy();
}

// Warn when the typed signature is not the name this agreement was sent to.
for (const input of document.querySelectorAll("input[name=name][data-expected-name]")) {
  const expected = (input.getAttribute("data-expected-name") || "").trim();
  const form = input.form;
  const warning = form?.querySelector("[data-name-warning]");
  const confirm = form?.querySelector("[data-name-confirm]");
  const box = confirm?.querySelector("input");
  const same = (typed) => typed.trim().replace(/\s+/g, " ").toLowerCase() === expected.replace(/\s+/g, " ").toLowerCase();
  const show = () => {
    if (!expected || !warning || !confirm) return;
    const typed = input.value.trim();
    const mismatch = Boolean(typed) && !same(typed);
    warning.hidden = !mismatch;
    confirm.hidden = !mismatch;
    if (mismatch) warning.textContent = `You typed “${typed}”, but this agreement was sent to ${expected}. Check the name, or confirm you want to sign as “${typed}”.`;
    else if (box) box.checked = false;
  };
  // A different spelling needs its own confirmation, even when both differ
  // from the invitation. Keep the same choice on a code retry.
  input.addEventListener("input", () => {
    if (box) box.checked = false;
    show();
  });
  if (box && input.value !== input.defaultValue) box.checked = false;
  show();
}

// The date under the signature line, in the signer's own calendar.
for (const day of document.querySelectorAll("[data-today]")) {
  day.textContent = new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
}
