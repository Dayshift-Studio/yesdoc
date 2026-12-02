// Draws an uploaded form's pages on the page with pdf.js, served from this
// site, so the form reads the same on every phone. The file drawn is the form
// with each signer's places marked.
const holder = document.querySelector("[data-form]");
if (holder) {
  const say = (text) => holder.replaceChildren(Object.assign(document.createElement("p"), { textContent: text }));
  say("Loading the form…");
  (async () => {
    const lib = await import("/static/pdfjs/pdf.min.mjs");
    lib.GlobalWorkerOptions.workerSrc = "/static/pdfjs/pdf.worker.min.mjs";
    const doc = await lib.getDocument({ url: holder.dataset.form, isEvalSupported: false, enableXfa: false }).promise;
    holder.replaceChildren();
    const width = holder.clientWidth - 24;
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = (Math.max(width, 280) / base.width) * Math.min(window.devicePixelRatio || 1, 2);
      const view = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(view.width);
      canvas.height = Math.floor(view.height);
      canvas.setAttribute("aria-label", `Page ${n} of ${doc.numPages}`);
      holder.append(canvas, Object.assign(document.createElement("p"), { className: "page-no", textContent: `Page ${n} of ${doc.numPages}` }));
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
    }
  })().catch(() => say("The form couldn't be drawn here. Use “Open the form (PDF)” below."));
}
