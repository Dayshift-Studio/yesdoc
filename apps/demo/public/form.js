// Draws an uploaded form's pages on the page with pdf.js, served from this
// site, so the form reads the same on every phone. Adds a quick-jump toolbar
// and (for signers on unsigned forms) a guided "Next spot" walkthrough that
// scrolls directly to each signature, initial, date or name spot on the PDF.
const holder = document.querySelector("[data-form]");
if (holder) {
  const say = (text) => holder.replaceChildren(Object.assign(document.createElement("p"), { className: "form-loading", textContent: text }));
  let attempt = 0;
  async function showForm() {
    say("Loading the form…");
    const events = new AbortController();
    let doc;
    try {
      const { openPdf } = await import("./pdf-preview.js" + (attempt ? "?retry=" + attempt : ""));
      doc = await openPdf(holder.dataset.form);
      await draw(doc, events.signal);
    } catch {
      events.abort();
      attempt++;
      say("The form couldn't be drawn here. You can also use the PDF link below.");
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "quiet small";
      retry.textContent = "Retry preview";
      retry.addEventListener("click", showForm, { once: true });
      holder.append(retry);
    } finally {
      void doc?.destroy();
    }
  }

  async function draw(doc, signal) {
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

    const pageEls = new Map();
    const pageBoxes = new Map();
    let pending;
    let count;
    const pageCount = doc.numPages + (doc.numPages === 1 ? " page" : " pages");
    function waitForPage(target) {
      pending = target;
      if (count) count.textContent = pending ? "Loading page " + pending.page + "…" : pageCount;
    }
    function jump(page) {
      const target = pageEls.get(page);
      waitForPage(target ? undefined : { page });
      target?.scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: "start" });
    }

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
      waitForPage();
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
      const spot = list[Math.max(0, index)];
      const info = pageBoxes.get(spot.page);
      if (!info) return waitForPage({ page: spot.page, index });
      guideIdx = Math.max(0, index);
      clearFocus();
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
      syncGuideButtons();
    }

    if (needsBar) {
      const bar = document.createElement("div");
      bar.className = "form-toolbar";

      const left = document.createElement("div");
      left.className = "form-toolbar-left";
      count = document.createElement("span");
      count.className = "form-count";
      count.setAttribute("aria-live", "polite");
      count.textContent = pageCount;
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
          btn.addEventListener("click", () => jump(item.page));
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
      signal.addEventListener("abort", () => bar.remove(), { once: true });
    }

    for (const radio of signerRadios) {
      radio.addEventListener("change", () => {
        activeSigner = readActiveSigner();
        waitForPage();
        guideIdx = -1;
        clearFocus();
        syncGuideButtons();
      }, { signal });
    }

    // Wire "Page N" locate buttons inside the signer fields checklist to jump directly to the field on the PDF.
    for (const btn of document.querySelectorAll("[data-jump-spot]")) {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-jump-spot");
        const list = filteredPlaces();
        const idx = list.findIndex((p) => p.key === key);
        if (idx >= 0) focusSpot(idx);
      }, { signal });
    }

    const width = Math.max(holder.clientWidth - 24, 280);
    const interactiveSigner = holder.dataset.activeSigner || "";
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const unit = page.userUnit || 1;
      const base = page.getViewport({ scale: 1 / unit });
      const view = doc.viewport(page, width);
      // A previously saved layout used the unrotated PDF crop box. Only
      // convert the on-screen guidance, leaving the saved positions alone.
      if (page.rotate && holder.dataset.coordinates !== "display") {
        const [left, bottom] = page.view;
        for (const p of allPlaces.filter(p => p.page === n)) {
          const x = left + p.x, y = bottom + p.y;
          const [a, b, c, d] = base.convertToViewportRectangle([x, y, x + p.w, y + p.h]);
          Object.assign(p, { x: Math.min(a, c), y: base.height - Math.max(b, d), w: Math.abs(c - a), h: Math.abs(d - b) });
        }
      }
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
      await doc.render(page, canvas, view);
      page.cleanup();
      if (n === 1) holder.replaceChildren(wrap);
      else holder.append(wrap);
      pageEls.set(n, wrap);
      pageBoxes.set(n, { canvasWrap, width: base.width, height: base.height });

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
            }, { signal });
            input.classList.toggle("filled", input.value.trim().length > 0);
          } else {
            input.checked = linked.checked;
            input.addEventListener("change", () => {
              linked.checked = input.checked;
            });
            linked.addEventListener("change", () => {
              input.checked = linked.checked;
            }, { signal });
          }
          canvasWrap.append(input);
          overlayInputs.set(p.key, input);
        }
      }
      if (pending?.page === n) {
        if (pending.index === undefined) jump(n);
        else focusSpot(pending.index);
      }
    }
  }
  void showForm();
}
