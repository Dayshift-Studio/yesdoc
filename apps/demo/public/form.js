// Draws an uploaded form's pages on the page with pdf.js, served from this
// site, so the form reads the same on every phone. Adds a quick-jump toolbar
// and (for signers on unsigned forms) a guided "Next field" walkthrough that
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

    // A jump must work the instant its button becomes available. Reserve each
    // page's real dimensions before showing the toolbar, even over a slow link.
    const pages = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
    holder.replaceChildren();
    const pageEls = new Map();
    const pageBoxes = new Map();
    const signerIds = new Set(allPlaces.map((p) => p.signer));

    // Quick-jump toolbar (and guided spot walkthrough on unsigned signer views).
    const needsBar = doc.numPages > 1 || allPlaces.length > 0;
    let guideIdx = -1;
    let focusNode = null;
    const signerRadios = [...document.querySelectorAll('input[name="signer"][type="radio"]')];
    const readActiveSigner = () => {
      if (holder.dataset.activeSigner) return holder.dataset.activeSigner;
      const checked = signerRadios.find((r) => r.checked);
      return checked ? checked.value : "";
    };
    let activeSigner = readActiveSigner();

    const filteredPlaces = () => {
      if (!activeSigner) return allPlaces;
      return allPlaces.filter((p) => p.signer === activeSigner);
    };

    const signAnchor = document.getElementById("sign");

    let bar = null;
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
        nextBtn.textContent = list.length === 1 ? "Review field" : `Review ${list.length} fields`;
      } else if (guideIdx < list.length - 1) {
        nextBtn.textContent = `Next field (${guideIdx + 2} of ${list.length})`;
      } else {
        nextBtn.textContent = signAnchor ? "Continue to sign" : "Back to first field";
      }
    }

    function clearFocus() {
      if (focusNode) {
        focusNode.remove();
        focusNode = null;
      }
    }

    // Move inside the PDF, keeping navigation on screen. scrollIntoView on
    // the field itself would also scroll the outer document past the toolbar.
    function reveal(element, center) {
      const rect = element.getBoundingClientRect();
      const top = holder.scrollTop + rect.top - holder.getBoundingClientRect().top;
      holder.scrollTop = top - (center ? (holder.clientHeight - rect.height) / 2 : 12);
      if (bar && (bar.getBoundingClientRect().top < 0 || holder.getBoundingClientRect().bottom > window.innerHeight)) {
        bar.scrollIntoView({ block: "start", behavior: reduced() ? "auto" : "smooth" });
      }
    }

    function focusSpot(index) {
      const list = filteredPlaces();
      if (!list.length) return;
      if (index >= list.length && !signAnchor) index = 0;
      if (index >= list.length) {
        clearFocus();
        guideIdx = -1;
        syncGuideButtons();
        // Resume at the first unanswered requirement, never a "Page N"
        // locator, the resend control or the final signature button.
        const target = signAnchor.querySelector("#sign-form input:required:invalid")
          || signAnchor.querySelector('input[name="signer"][type="radio"], form[action$="/code"]:not([hidden]) button');
        (target || signAnchor).scrollIntoView({ behavior: reduced() ? "auto" : "smooth", block: target ? "center" : "start" });
        target?.focus({ preventScroll: true });
        return;
      }
      guideIdx = Math.max(0, index);
      const spot = list[guideIdx];
      const info = pageBoxes.get(spot.page);
      clearFocus();
      if (info) {
        focusNode = document.createElement("div");
        focusNode.className = "form-spot-focus";
        const ring = document.createElement("span");
        ring.className = `form-spot-ring c${spot.colorIdx ?? 0}`;
        ring.style.left = `${(spot.x / info.width) * 100}%`;
        ring.style.bottom = `${(spot.y / info.height) * 100}%`;
        ring.style.width = `${(spot.w / info.width) * 100}%`;
        ring.style.height = `${Math.max((spot.h / info.height) * 100, 1.8)}%`;
        const tag = document.createElement("span");
        tag.className = "form-spot-tag";
        const desc = spot.label || KIND_LABELS[spot.kind] || spot.kind;
        const owner = !activeSigner && signerIds.size > 1 ? `${spot.name} · ` : "";
        tag.textContent = `${owner}${desc} (${guideIdx + 1}/${list.length})`;
        // Align the same fraction of the tag and the page, so it stays
        // inside both edges as the page resizes. Show it below top fields.
        const x = (spot.x + spot.w / 2) * 100 / info.width;
        tag.style.left = `${x}%`;
        tag.style.transform = `translateX(-${x}%)`;
        if (spot.y + spot.h > info.height * 0.78) tag.style.top = `calc(100% - ${ring.style.bottom} + 7px)`;
        else tag.style.bottom = `calc(${ring.style.bottom} + ${ring.style.height} + 7px)`;
        focusNode.append(ring, tag);
        info.canvasWrap.append(focusNode);
        syncGuideButtons();
        reveal(ring, true);
        const overlay = spot.key ? overlayInputs.get(spot.key) : undefined;
        if (overlay instanceof HTMLElement) overlay.focus({ preventScroll: true });
      }
    }

    if (needsBar) {
      bar = document.createElement("div");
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
        jumps.setAttribute("role", "group");
        jumps.setAttribute("aria-label", "Jump to page");
        for (const item of jumpTargets) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "form-jump";
          btn.textContent = item.label;
          btn.addEventListener("click", () => {
            const target = pageEls.get(item.page);
            if (!target) return;
            clearFocus();
            guideIdx = -1;
            syncGuideButtons();
            reveal(target, false);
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
        prevBtn.textContent = "Previous";
        prevBtn.setAttribute("aria-label", "Previous field");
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
      btn.hidden = false;
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-jump-spot");
        const list = filteredPlaces();
        const idx = list.findIndex((p) => p.key === key);
        if (idx >= 0) focusSpot(idx);
      });
    }

    /** Top to bottom, then left to right, as the pages are shown. The list of fields beside the PDF follows. */
    const inOrder = () => {
      allPlaces.sort((a, b) => a.page - b.page || b.y + b.h - (a.y + a.h) || a.x - b.x);
      for (const { key } of allPlaces) {
        const row = key && document.querySelector(`[data-jump-spot="${CSS.escape(key)}"]`)?.closest(".signer-field-row");
        row?.parentElement.append(row);
      }
    };
    const width = Math.max(holder.clientWidth - 24, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const interactiveSigner = holder.dataset.activeSigner || "";
    const dateSigner = interactiveSigner || (signerIds.size === 1 ? allPlaces[0].signer : "");
    const today = dateHere(holder.dataset.timeZone);
    let turned = false;
    // Keep inputs and page geometry alive, but only allocate pixel buffers
    // for the pages in and near the PDF viewport. A 60-page upload can
    // otherwise require hundreds of MB on a phone.
    const renderers = new Map();
    const observer = typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          for (const entry of entries) renderers.get(entry.target)(entry.isIntersecting);
        }, { root: holder, rootMargin: "420px 0px" })
      : null;
    for (const [index, page] of pages.entries()) {
      const n = index + 1;
      const unit = page.userUnit || 1;
      const base = page.getViewport({ scale: 1 / unit });
      const scale = Math.min((width / base.width) * dpr, 4096 / base.height);
      const view = page.getViewport({ scale: scale / unit });
      // Places are stamped in raw crop-box units. A scan can carry a page
      // rotation: show it upright and turn each place along with it.
      if (page.rotate) for (const p of allPlaces.filter(one => one.page === n)) {
        const [left, bottom] = page.view;
        const [x1, y1, x2, y2] = base.convertToViewportRectangle([left + p.x, bottom + p.y, left + p.x + p.w, bottom + p.y + p.h]);
        Object.assign(p, { x: Math.min(x1, x2), y: base.height - Math.max(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) });
      }
      // They came in the order of the unturned page. "Next field" follows the page as it is read.
      if (page.rotate) turned = true;
      // Words read upright, except along a long, narrow place (runsAlong, where they are printed).
      const wayOf = (p) => page.rotate % 180 === 0 || p.h <= p.w * (p.kind === "text" ? 3 : 1.5) ? "" : page.rotate === 90 ? "vertical-rl" : "sideways-lr";
      const wrap = document.createElement("figure");
      wrap.className = "form-sheet";
      const canvasWrap = document.createElement("div");
      canvasWrap.className = "form-canvas-wrap";
      canvasWrap.setAttribute("aria-busy", "true");
      const canvas = document.createElement("canvas");
      canvasWrap.style.aspectRatio = `${base.width} / ${base.height}`;
      canvas.width = canvas.height = 0;
      canvas.setAttribute("aria-label", `Page ${n} of ${doc.numPages}`);
      canvasWrap.append(canvas);
      const cap = document.createElement("figcaption");
      cap.className = "page-no";
      const suffix = isSigned && n === doc.numPages ? " · signing certificate" : "";
      cap.textContent = `Page ${n} of ${doc.numPages}${suffix}`;
      wrap.append(canvasWrap, cap);
      holder.append(wrap);
      pageEls.set(n, wrap);
      pageBoxes.set(n, { canvasWrap, width: base.width, height: base.height });
      let pending;
      const paint = async (visible) => {
        if (!visible) {
          pending?.cancel();
          pending = undefined;
          canvasWrap.setAttribute("aria-busy", "true");
          canvas.width = canvas.height = 0;
          return;
        }
        if (canvas.width) return;
        let task;
        try {
          canvas.width = Math.ceil(view.width);
          canvas.height = Math.ceil(view.height);
          task = page.render({ canvasContext: canvas.getContext("2d"), viewport: view });
          pending = task;
          await task.promise;
          if (task === pending) canvasWrap.removeAttribute("aria-busy");
        } catch {
          if (task !== pending) return; // scrolled away while drawing
          observer?.disconnect();
          bar?.remove();
          for (const btn of document.querySelectorAll("[data-jump-spot]")) btn.hidden = true;
          say(`Preview unavailable on page ${n}. Open the PDF below to review the form.`);
        } finally {
          if (task === pending) pending = undefined;
        }
      };
      if (observer) {
        renderers.set(wrap, paint);
        observer.observe(wrap);
      } else {
        void paint(true);
      }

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
          stamp.style.fontSize = `${Math.max(4, Math.min(11, (((wayOf(p) ? p.h : p.w) / base.width) * width - 6) / (today.length * 0.56)))}px`;
          stamp.style.writingMode = wayOf(p);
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
          input.style.writingMode = p.kind === "check" ? "" : wayOf(p);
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
    if (turned) inOrder();
  })().catch(() => say("Preview unavailable. Open the PDF below to review the form."));
}
