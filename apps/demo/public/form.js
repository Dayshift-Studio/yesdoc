// Draws an uploaded form's pages on the page with pdf.js, served from this
// site, so the form reads the same on every phone. Adds a quick-jump toolbar
// and (for signers on unsigned forms) a guided "Next spot" walkthrough that
// scrolls directly to each signature, initial, date or name spot on the PDF.
const holder = document.querySelector("[data-form]");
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
    const KIND_LABELS = { signature: "Signature", initials: "Initials", date: "Date", name: "Name" };

    holder.replaceChildren();
    const pageEls = new Map();
    const pageBoxes = new Map();

    // Quick-jump toolbar (and guided spot walkthrough on unsigned signer views).
    const needsBar = doc.numPages > 1 || allPlaces.length > 0;
    let guideIdx = -1;
    let focusNode = null;
    let activeSigner = "";

    const signerRadios = [...document.querySelectorAll('input[name="signer"][type="radio"]')];
    const readActiveSigner = () => {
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
        tag.textContent = `${spot.name} · ${KIND_LABELS[spot.kind] || spot.kind} (${guideIdx + 1}/${list.length})`;
        ring.append(tag);
        info.canvasWrap.append(ring);
        focusNode = ring;
        ring.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "center" });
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

    const width = Math.max(holder.clientWidth - 24, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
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
    }
  })().catch(() => say("The form couldn't be drawn here. Use “Open the form (PDF)” below."));
}
