// Draws an uploaded form's pages on the page with pdf.js, served from this
// site, so the form reads the same on every phone. Adds a quick-jump toolbar
// and (for signers on unsigned forms) a guided "Next spot" walkthrough that
// scrolls directly to each signature, initial, date or name spot on the PDF.
const holder = document.querySelector("[data-form]");
/** Today as the signed PDF prints it: "Dec 22, 2026", in the time zone the agreement counts days in. */
function dateHere(timeZone) {
  const how = { year: "numeric", month: "short", day: "numeric" };
  try {
    return new Intl.DateTimeFormat("en-CA", { ...how, ...(timeZone ? { timeZone } : {}) }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", how).format(new Date());
  }
}

if (holder) {
  const say = (text) => holder.replaceChildren(Object.assign(document.createElement("p"), { className: "form-loading", textContent: text }));
  say("Loading the form…");
  (async () => {
    const lib = await import("/static/pdfjs/pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = "/static/pdfjs/pdf.worker.min.mjs";
    const doc = await lib.getDocument({ url: holder.dataset.form, isEvalSupported: false, enableXfa: false }).promise;
    const markPages = (holder.dataset.markPages || "")
      .split(",")
      .map((v) => Number(v.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= doc.numPages);

    let allPlaces = [];
    if (holder.dataset.places) {
      try {
        const parsed = JSON.parse(holder.dataset.places);
        if (Array.isArray(parsed)) allPlaces = parsed;
      } catch {}
    }

    const isSigned = holder.dataset.signed === "1";
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    const KIND_LABELS = { signature: "Signature", initials: "Initials", date: "Date", name: "Name", text: "Fill in", check: "Checkbox" };
    const overlayInputs = new Map();

    holder.replaceChildren();
    const pageEls = new Map();
    const pageBoxes = new Map();

    // Quick-jump toolbar (and guided spot walkthrough on unsigned signer views).
    const needsBar = doc.numPages > 1 || allPlaces.length > 0;
    let guideIdx = -1;
    let focusNode = null;
    let activeSigner = holder.dataset.activeSigner || "";

    const signerRadios = [...document.querySelectorAll('input[name="signer"][type="radio"]')];
    const readActiveSigner = () => {
      if (holder.dataset.activeSigner) return holder.dataset.activeSigner;
      const checked = signerRadios.find((r) => r.checked);
      return checked ? checked.value : "";
    };
    activeSigner = readActiveSigner();

    const filteredPlaces = () => {
      if (!activeSigner) return allPlaces;
      const mine = allPlaces.filter((p) => p.signer === activeSigner);
      return mine.length ? mine : allPlaces;
    };

    const signAnchor = document.getElementById("sign");

    let prevBtn = null;
    let nextBtn = null;

    function syncGuideButtons() {
      if (!nextBtn) return;
      const list = filteredPlaces();
      if (!list.length) {
        nextBtn.hidden = true;
        if (prevBtn) prevBtn.hidden = true;
        return;
      }
      nextBtn.hidden = false;
      if (prevBtn) {
        prevBtn.hidden = list.length < 2;
        prevBtn.disabled = guideIdx <= 0;
      }
      if (guideIdx < 0) {
        nextBtn.textContent = `Review spots (1 of ${list.length})`;
      } else if (guideIdx < list.length - 1) {
        nextBtn.textContent = `Next spot (${guideIdx + 2} of ${list.length})`;
      } else {
        nextBtn.textContent = signAnchor ? "Continue to Sign ↓" : `Back to first (1 of ${list.length})`;
      }
    }

    function clearFocus() {
      if (focusNode) {
        focusNode.remove();
        focusNode = null;
      }
    }

    function focusSpot(index) {
      const list = filteredPlaces();
      if (!list.length) return;
      if (index >= list.length) {
        clearFocus();
        guideIdx = -1;
        syncGuideButtons();
        if (signAnchor) {
          signAnchor.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
          const targetInput = signAnchor.querySelector('input[name="code"], input[name="name"], canvas, button');
          if (targetInput instanceof HTMLElement) targetInput.focus({ preventScroll: true });
        }
        return;
      }
      guideIdx = Math.max(0, index);
      const spot = list[guideIdx];
      const info = pageBoxes.get(spot.page);
      clearFocus();
      if (info) {
        const ring = document.createElement("div");
        ring.className = `form-spot-focus c${spot.colorIdx ?? 0}`;
        ring.style.left = `${(spot.x / info.width) * 100}%`;
        ring.style.bottom = `${(spot.y / info.height) * 100}%`;
        ring.style.width = `${(spot.w / info.width) * 100}%`;
        ring.style.height = `${Math.max((spot.h / info.height) * 100, 1.8)}%`;
        const tag = document.createElement("span");
        tag.className = "form-spot-tag";
        const desc = spot.label || KIND_LABELS[spot.kind] || spot.kind;
        tag.textContent = `${spot.name} · ${desc} (${guideIdx + 1}/${list.length})`;
        ring.append(tag);
        info.canvasWrap.append(ring);
        focusNode = ring;
        ring.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "center" });
        const overlay = spot.key ? overlayInputs.get(spot.key) : undefined;
        if (overlay instanceof HTMLElement) overlay.focus({ preventScroll: true });
      }
      syncGuideButtons();
    }

    if (needsBar) {
      const bar = document.createElement("div");
      bar.className = "form-toolbar";

      const left = document.createElement("div");
      left.className = "form-toolbar-left";
      const count = document.createElement("span");
      count.className = "form-count";
      count.textContent = `${doc.numPages} ${doc.numPages === 1 ? "page" : "pages"}`;
      left.append(count);

      const jumpTargets = doc.numPages > 1 ? markPages.map((p) => ({ page: p, label: `Page ${p}` })) : [];
      if (isSigned && doc.numPages > 1 && !markPages.includes(doc.numPages)) jumpTargets.push({ page: doc.numPages, label: "Certificate" });
      if (jumpTargets.length) {
        const jumps = document.createElement("div");
        jumps.className = "form-jumps";
        const label = document.createElement("span");
        label.className = "form-jumps-label";
        label.textContent = "Jump to:";
        jumps.append(label);
        for (const item of jumpTargets) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "form-jump";
          btn.textContent = item.label;
          btn.addEventListener("click", () => {
            const target = pageEls.get(item.page);
            if (!target) return;
            target.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
          });
          jumps.append(btn);
        }
        left.append(jumps);
      }
      bar.append(left);

      if (allPlaces.length && !isSigned) {
        const guide = document.createElement("div");
        guide.className = "form-guide";
        prevBtn = document.createElement("button");
        prevBtn.type = "button";
        prevBtn.className = "form-guide-btn quiet";
        prevBtn.textContent = "‹ Prev";
        prevBtn.addEventListener("click", () => {
          if (guideIdx > 0) focusSpot(guideIdx - 1);
        });
        nextBtn = document.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "form-guide-btn";
        nextBtn.addEventListener("click", () => focusSpot(guideIdx + 1));
        guide.append(prevBtn, nextBtn);
        bar.append(guide);
        syncGuideButtons();
      }

      holder.before(bar);
    }

    for (const radio of signerRadios) {
      radio.addEventListener("change", () => {
        activeSigner = readActiveSigner();
        guideIdx = -1;
        clearFocus();
        syncGuideButtons();
      });
    }

    // Wire "Page N" locate buttons inside the signer fields checklist to jump directly to the field on the PDF.
    for (const btn of document.querySelectorAll("[data-jump-spot]")) {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-jump-spot");
        const list = filteredPlaces();
        const idx = list.findIndex((p) => p.key === key);
        if (idx >= 0) focusSpot(idx);
      });
    }

    const width = Math.max(holder.clientWidth - 24, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const interactiveSigner = holder.dataset.activeSigner || "";
    const signerIds = new Set(allPlaces.map((p) => p.signer));
    const dateSigner = interactiveSigner || (signerIds.size === 1 ? allPlaces[0].signer : "");
    const today = dateHere(holder.dataset.timeZone);
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: (width / base.width) * dpr });
      const wrap = document.createElement("figure");
      wrap.className = "form-sheet";
      const canvasWrap = document.createElement("div");
      canvasWrap.className = "form-canvas-wrap";
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      canvas.setAttribute("aria-label", `Page ${n} of ${doc.numPages}`);
      canvasWrap.append(canvas);
      const cap = document.createElement("figcaption");
      cap.className = "page-no";
      const suffix = isSigned && n === doc.numPages ? " · signing certificate" : markPages.includes(n) ? " · signed here" : "";
      cap.textContent = `Page ${n} of ${doc.numPages}${suffix}`;
      wrap.append(canvasWrap, cap);
      holder.append(wrap);
      pageEls.set(n, wrap);
      pageBoxes.set(n, { canvasWrap, width: base.width, height: base.height });
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;

      // A date spot fills in with the day its signer signs. The person signing here sees today's date in it, written as the signed PDF writes it.
      if (!isSigned && dateSigner) {
        for (const p of allPlaces.filter((place) => place.page === n && place.kind === "date" && place.signer === dateSigner)) {
          const stamp = document.createElement("span");
          stamp.className = "pdf-field-date";
          stamp.style.left = `${(p.x / base.width) * 100}%`;
          stamp.style.bottom = `${(p.y / base.height) * 100}%`;
          stamp.style.width = `${(p.w / base.width) * 100}%`;
          stamp.style.height = `${Math.max((p.h / base.height) * 100, 1.8)}%`;
          // The whole date fits the box, however small the page is drawn.
          stamp.style.fontSize = `${Math.max(4, Math.min(11, ((p.w / base.width) * width - 6) / (today.length * 0.56)))}px`;
          stamp.textContent = today;
          stamp.title = "Today's date. This fills in when you sign.";
          stamp.setAttribute("role", "img");
          stamp.setAttribute("aria-label", `Date ${today}. Fills in when you sign.`);
          canvasWrap.append(stamp);
        }
      }

      // Mount live interactive text & checkbox overlays right on the PDF for the active signer, two-way synced with #sign-form.
      if (interactiveSigner && !isSigned) {
        const pageFields = allPlaces.filter((p) => p.page === n && p.signer === interactiveSigner && (p.kind === "text" || p.kind === "check") && p.key);
        for (const p of pageFields) {
          const linked = document.querySelector(`#sign-form [data-pdf-field="${CSS.escape(p.key)}"]`);
          if (!(linked instanceof HTMLInputElement)) continue;
          const input = document.createElement("input");
          input.type = p.kind === "check" ? "checkbox" : "text";
          input.className = p.kind === "check" ? "pdf-field-check" : "pdf-field-input";
          input.style.left = `${(p.x / base.width) * 100}%`;
          input.style.bottom = `${(p.y / base.height) * 100}%`;
          input.style.width = `${(p.w / base.width) * 100}%`;
          input.style.height = `${Math.max((p.h / base.height) * 100, p.kind === "check" ? 1.8 : 2.2)}%`;
          input.setAttribute("aria-label", p.label || (p.kind === "check" ? `Checkbox on page ${n}` : `Text field on page ${n}`));
          if (p.kind === "text") {
            input.maxLength = 500;
            input.placeholder = p.label || "Type here";
            input.value = linked.value;
            input.addEventListener("input", () => {
              linked.value = input.value;
              input.classList.toggle("filled", input.value.trim().length > 0);
            });
            linked.addEventListener("input", () => {
              input.value = linked.value;
              input.classList.toggle("filled", input.value.trim().length > 0);
            });
            input.classList.toggle("filled", input.value.trim().length > 0);
          } else {
            input.checked = linked.checked;
            input.addEventListener("change", () => {
              linked.checked = input.checked;
            });
            linked.addEventListener("change", () => {
              input.checked = linked.checked;
            });
          }
          canvasWrap.append(input);
          overlayInputs.set(p.key, input);
        }
      }
    }
  })().catch(() => say("The form couldn't be drawn here. Use “Open the form (PDF)” below."));
}
