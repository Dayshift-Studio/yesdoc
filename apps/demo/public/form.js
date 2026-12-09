// Draws an uploaded form's pages on the page with pdf.js, served from this
// site, so the form reads the same on every phone. Adds a quick-jump toolbar
// to pages with signature/initial marks so multi-page real estate forms are
// effortless to review.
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

    const isSigned = holder.dataset.signed === "1";
    holder.replaceChildren();
    const pageEls = new Map();

    // Quick-jump toolbar for multi-page forms.
    if (doc.numPages > 1) {
      const bar = document.createElement("div");
      bar.className = "form-toolbar";
      const count = document.createElement("span");
      count.className = "form-count";
      count.textContent = `${doc.numPages} pages`;
      bar.append(count);
      const jumpTargets = markPages.map((p) => ({ page: p, label: `Page ${p}` }));
      if (isSigned && !markPages.includes(doc.numPages)) jumpTargets.push({ page: doc.numPages, label: "Certificate" });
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
            target.scrollIntoView({
              behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
              block: "start",
            });
          });
          jumps.append(btn);
        }
        bar.append(jumps);
      }
      holder.before(bar);
    }

    const width = Math.max(holder.clientWidth - 24, 280);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: (width / base.width) * dpr });
      const wrap = document.createElement("figure");
      wrap.className = "form-sheet";
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      canvas.setAttribute("aria-label", `Page ${n} of ${doc.numPages}`);
      const cap = document.createElement("figcaption");
      cap.className = "page-no";
      const suffix = isSigned && n === doc.numPages ? " · signing certificate" : markPages.includes(n) ? " · signed here" : "";
      cap.textContent = `Page ${n} of ${doc.numPages}${suffix}`;
      wrap.append(canvas, cap);
      holder.append(wrap);
      pageEls.set(n, wrap);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
    }
  })().catch(() => say("The form couldn't be drawn here. Use “Open the form (PDF)” below."));
}
