// Keep a stalled worker, download or page from leaving the review screen
// loading forever. The caller keeps its inputs and can reopen the same file.
async function bounded(promise, cancel) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error("PDF preview timed out"));
        cancel?.();
      }, 45000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

// A 60-page packet at twice desktop resolution can otherwise keep over
// a gigabyte of canvas pixels alive. Only scale the preview backing store.
// Field coordinates and the PDF itself stay in the original units.
function viewport(page, width, count) {
  const original = page.getViewport({ scale: 1 });
  const pixels = Math.min(4_000_000, 32_000_000 / count);
  const scale = Math.min(
    width * Math.min(window.devicePixelRatio || 1, 2) / original.width,
    Math.sqrt(pixels / (original.width * original.height)),
    4096 / Math.max(original.width, original.height),
  );
  const view = page.getViewport({ scale });
  if (!(view.width >= 1 && view.height >= 1)) throw new Error("Invalid page size");
  return view;
}

export async function openPdf(url, expectedPages) {
  // A failed dynamic import can stay rejected for the life of the tab.
  // A retry gets a fresh URL for the viewer and its matching worker.
  const retry = new URL(import.meta.url).search;
  const lib = await bounded(import("/static/pdfjs/pdf.min.mjs" + retry));
  lib.GlobalWorkerOptions.workerSrc = "/static/pdfjs/pdf.worker.min.mjs" + retry;
  const task = lib.getDocument({ url, isEvalSupported: false, enableXfa: false });
  const destroy = () => task.destroy().catch(() => {});
  try {
    const doc = await bounded(task.promise);
    if (expectedPages != null && doc.numPages !== expectedPages) throw new Error("PDF page count changed");
    return {
      numPages: doc.numPages,
      getPage: n => bounded(doc.getPage(n)),
      viewport: (page, width) => viewport(page, width, doc.numPages),
      render(page, canvas, viewport) {
        const draw = page.render({ canvasContext: canvas.getContext("2d"), viewport });
        return bounded(draw.promise, () => draw.cancel());
      },
      destroy,
    };
  } catch (error) {
    void destroy();
    throw error;
  }
}
