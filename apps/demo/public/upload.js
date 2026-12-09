// The upload page & Form Studio: uploads a PDF form as-is, shows every page
// with auto-detected signature, initials, date and name spots, lets the sender
// assign signers, drag or add spots, and send directly for signing (or hand
// the uploaded form to their AI). All text is written via textContent only.

const studio = document.querySelector("[data-form-studio]");
const uploadForm = document.querySelector("[data-upload]");
const out = document.querySelector("[data-result]");
const editor = document.querySelector("[data-editor]");
const uploadCard = uploadForm?.closest(".upload-card");

const COLORS = ["#2747d4", "#a3277a", "#0b7f6e", "#b06a00", "#6b3fd4", "#c2362b"];
const KINDS = { signature: "Signature", initials: "Initials", date: "Date", name: "Name" };
const SIZES = { signature: [170, 24], initials: [44, 18], date: [90, 16], name: [150, 16] };

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function initialsOf(name) {
  return (name || "")
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase())
    .join("")
    .slice(0, 4) || "IN";
}

function cleanTitle(filename) {
  return filename
    .replace(/\.pdf$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Smartly distributes detected non-suggested spots across the current signers. */
function autoAssign(spots, signers) {
  const real = spots.filter((s) => !s.suggested);
  if (!real.length || !signers.length) return [];
  const places = [];
  const counters = { signature: 0, initials: 0, date: 0, name: 0 };
  // Sort top-to-bottom per page so paired rows (signature + date, initials 1 + 2) match signers cleanly.
  const ordered = [...real].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  let lastSignerIdx = 0;
  let lastPage = -1;
  let lastY = -1;
  for (const spot of ordered) {
    // Leave brokerage/agent/witness spots unassigned for manual confirmation unless explicitly matched.
    if (spot.kind === "name" && /broker|agent|witness|representative|salesperson/i.test(`${spot.field || ""} ${spot.label || ""}`)) {
      continue;
    }
    let idx;
    // A date or printed name sitting on the same row as the preceding signature belongs to that signer.
    if ((spot.kind === "date" || spot.kind === "name") && spot.page === lastPage && Math.abs(spot.y - lastY) < 28) {
      idx = lastSignerIdx;
    } else {
      // Check if label explicitly names signer number ("Buyer 2", "Seller 2", etc.).
      const numMatch = /(?:^|\D)([1-6])(?:\D|$)/.exec(`${spot.field || ""} ${spot.label || ""}`);
      const explicit = numMatch ? Number(numMatch[1]) - 1 : -1;
      if (explicit >= 0 && explicit < signers.length) idx = explicit;
      else idx = counters[spot.kind] % signers.length;
      counters[spot.kind] += 1;
    }
    lastSignerIdx = idx;
    lastPage = spot.page;
    lastY = spot.y;
    places.push({
      signer: signers[idx].id,
      kind: spot.kind,
      page: spot.page,
      x: Math.round(spot.x),
      y: Math.round(spot.y),
      w: Math.round(spot.w),
      h: Math.round(spot.h),
    });
  }
  return places;
}

if (uploadForm && out) {
  const fileInput = uploadForm.querySelector("input[type=file]");
  const submit = uploadForm.querySelector("button:not([type=button])");
  const sampleBtn = uploadForm.querySelector("[data-upload-sample]");
  const label = submit?.textContent ?? "Upload and find signature spots";

  sampleBtn?.addEventListener("click", async () => {
    if (sampleBtn.disabled) return;
    const orig = sampleBtn.textContent;
    sampleBtn.disabled = true;
    sampleBtn.textContent = "Opening sample…";
    out.replaceChildren(el("p", "hint", "Loading the sample listing agreement and finding signature spots…"));
    try {
      const response = await fetch("/business/upload/sample", { method: "POST" });
      const body = await response.json();
      out.textContent = "";
      if (!response.ok) {
        out.append(Object.assign(el("p", "notice error", body.error ?? "Couldn't open the sample."), { role: "alert" }));
        return;
      }
      openStudio(body.fileName || "Exclusive-Seller-Listing-Agreement.pdf", body);
    } catch {
      out.replaceChildren(Object.assign(el("p", "notice error", "Couldn't reach YesDoc. Check your connection and try again."), { role: "alert" }));
    } finally {
      sampleBtn.disabled = false;
      sampleBtn.textContent = orig;
    }
  });

  async function uploadSelectedFile(file) {
    if (!file || submit?.disabled) return;
    if (submit) {
      submit.disabled = true;
      submit.textContent = "Reading the form…";
    }
    out.replaceChildren(el("p", "hint", "Reading pages and finding signature spots…"));
    try {
      const response = await fetch("/business/upload", {
        method: "POST",
        headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
        body: file,
      });
      const body = await response.json();
      out.textContent = "";
      if (!response.ok) {
        out.append(Object.assign(el("p", "notice error", body.error ?? "That didn't work."), { role: "alert" }));
        return;
      }
      openStudio(file.name, body);
    } catch {
      out.replaceChildren(Object.assign(el("p", "notice error", "The upload failed. Check your connection and try again."), { role: "alert" }));
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = label;
      }
    }
  }

  uploadForm.addEventListener("submit", (event) => {
    event.preventDefault();
    uploadSelectedFile(fileInput.files[0]);
  });

  // Dropping a PDF onto the dropzone opens the Form Studio right away.
  const dropzone = uploadForm.querySelector(".dropzone");
  dropzone?.addEventListener("dragover", (event) => event.preventDefault());
  dropzone?.addEventListener("drop", (event) => {
    const dropped = event.dataTransfer?.files?.[0];
    if (!dropped) return;
    event.preventDefault();
    uploadSelectedFile(dropped);
  });
}

function openStudio(fileName, uploaded) {
  if (!editor) return;
  if (uploadCard) uploadCard.hidden = true;
  editor.hidden = false;
  editor.textContent = "";

  const defaultSender = studio?.dataset.senderName || "";
  const defaultEmail = studio?.dataset.senderEmail || "";
  const formName = cleanTitle(fileName) || "Uploaded form";
  const spots = Array.isArray(uploaded.spots) ? uploaded.spots : [];
  const pages = Array.isArray(uploaded.pages) ? uploaded.pages : [];
  const realSpots = spots.filter((s) => !s.suggested);

  // Suggest 2 signers automatically when the form clearly has 2+ signature lines on the same page or numbered Buyer/Seller 2 labels.
  const sigSpots = realSpots.filter((s) => s.kind === "signature");
  const looksMulti =
    sigSpots.length >= 2 &&
    (realSpots.some((s) => /\b2\b|co-?(buyer|seller|purchaser|vendor)/i.test(`${s.field || ""} ${s.label || ""}`)) ||
      sigSpots.filter((s) => s.page === sigSpots[0].page).length === 2);

  let nextSignerNum = 1;
  const makeSigner = () => {
    const n = nextSignerNum++;
    return { id: `s${n}`, name: "", email: "" };
  };

  const state = {
    pdf: uploaded.pdf,
    pdfUrl: uploaded.pdfUrl || `/form/${uploaded.pdf}.pdf`,
    formName,
    title: formName,
    fromName: defaultSender,
    fromEmail: defaultEmail,
    note: "",
    signers: looksMulti ? [makeSigner(), makeSigner()] : [makeSigner()],
    places: [],
    history: [],
    brush: { signer: "s1", kind: "signature" },
    openPages: {},
    sheets: {},
  };
  state.places = autoAssign(spots, state.signers);

  function snapshot() {
    state.history.push(state.places.map((p) => ({ ...p })));
    if (state.history.length > 30) state.history.shift();
  }
  function undo() {
    if (!state.history.length) return;
    state.places = state.history.pop();
    refresh();
  }
  const onKeyDown = (event) => {
    if (editor.hidden) return;
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (!state.history.length) return;
      event.preventDefault();
      undo();
    }
  };
  document.addEventListener("keydown", onKeyDown);

  const colorOf = (id) => {
    const i = state.signers.findIndex((s) => s.id === id);
    return COLORS[(i < 0 ? 0 : i) % COLORS.length];
  };
  const signerOf = (id) => state.signers.find((s) => s.id === id);
  const labelOf = (s, fallbackIdx) => s.name.trim() || `Signer ${(fallbackIdx ?? state.signers.indexOf(s)) + 1}`;
  const covered = (spot) =>
    state.places.some(
      (p) =>
        p.page === spot.page &&
        p.x < spot.x + spot.w &&
        spot.x < p.x + p.w &&
        p.y < spot.y + spot.h &&
        spot.y < p.y + p.h,
    );

  // Layout: left setup rail + right interactive pages canvas.
  const layout = el("div", "fe-layout");
  const side = el("aside", "fe-side");
  const main = el("div", "fe-main");
  layout.append(side, main);
  editor.append(layout);

  // ── Left panel: file summary, details, signers, send, AI fallback ──
  const headCard = el("section", "card fe-card");
  const fileRow = el("div", "fe-file-head");
  const fileInfo = el("div");
  fileInfo.append(el("strong", "", fileName));
  fileInfo.append(
    el(
      "p",
      "hint fe-file-meta",
      `${uploaded.pageCount} ${uploaded.pageCount === 1 ? "page" : "pages"} · ${realSpots.length} ${realSpots.length === 1 ? "spot detected" : "spots detected"}`,
    ),
  );
  const swapBtn = el("button", "quiet small", "Change PDF");
  swapBtn.type = "button";
  swapBtn.addEventListener("click", () => {
    document.removeEventListener("keydown", onKeyDown);
    editor.hidden = true;
    editor.textContent = "";
    if (uploadCard) uploadCard.hidden = false;
    out.textContent = "";
    const fi = uploadForm?.querySelector("input[type=file]");
    if (fi) fi.value = "";
    const chosen = uploadForm?.querySelector("[data-file]");
    if (chosen) chosen.hidden = true;
  });
  fileRow.append(fileInfo, swapBtn);
  headCard.append(fileRow);
  side.append(headCard);

  // Agreement details card.
  const detailsCard = el("section", "card fe-card");
  detailsCard.append(el("h2", "", "Agreement details"));
  const mkField = (labelText, value, onInput, opts = {}) => {
    const wrap = el("label", "field");
    wrap.append(el("span", "", labelText));
    const input = document.createElement(opts.textarea ? "textarea" : "input");
    if (!opts.textarea && opts.type) input.type = opts.type;
    if (opts.textarea) input.rows = 2;
    if (opts.placeholder) input.placeholder = opts.placeholder;
    input.value = value;
    input.addEventListener("input", () => onInput(input.value));
    wrap.append(input);
    return wrap;
  };
  detailsCard.append(
    mkField("Title", state.title, (v) => { state.title = v; }, { placeholder: "Listing agreement, 12 Elm St" }),
    mkField("From (your name or brokerage)", state.fromName, (v) => { state.fromName = v; }, { placeholder: "Northwind Realty" }),
    mkField("Short note for signers (optional)", state.note, (v) => { state.note = v; }, {
      textarea: true,
      placeholder: "Please review and sign where marked.",
    }),
  );
  side.append(detailsCard);

  // Signers card.
  const signersCard = el("section", "card fe-card");
  const signersHead = el("div", "fe-row-head");
  signersHead.append(el("h2", "", "Who signs"));
  const autoBtn = el("button", "quiet small", "Auto-assign spots");
  autoBtn.type = "button";
  autoBtn.title = "Assign detected signature, initials and date spots to the signers below";
  autoBtn.addEventListener("click", () => {
    snapshot();
    state.places = autoAssign(spots, state.signers);
    refresh();
  });
  if (realSpots.length) signersHead.append(autoBtn);
  signersCard.append(signersHead);

  const signersList = el("div", "fe-signers");
  signersCard.append(signersList);

  const addSignerBtn = el("button", "quiet small fe-add-signer", "+ Add another signer");
  addSignerBtn.type = "button";
  addSignerBtn.addEventListener("click", () => {
    const created = makeSigner();
    state.signers.push(created);
    state.brush.signer = created.id;
    renderSigners();
    refresh();
    // Focus the new signer's name input.
    const inputs = signersList.querySelectorAll('input[data-role="name"]');
    inputs[inputs.length - 1]?.focus();
  });
  signersCard.append(addSignerBtn);
  side.append(signersCard);

  // Send card.
  const sendCard = el("section", "card fe-card fe-send-card");
  const statusMsg = el("p", "fe-status", "");
  const sendErr = el("p", "notice error", "");
  sendErr.hidden = true;
  sendErr.setAttribute("role", "alert");
  const sendBtn = el("button", "wide", "Send for signing");
  sendBtn.type = "button";
  sendBtn.addEventListener("click", async () => {
    sendErr.hidden = true;
    const problem = readinessProblem();
    if (problem) {
      sendErr.textContent = problem;
      sendErr.hidden = false;
      return;
    }
    sendBtn.disabled = true;
    sendBtn.textContent = "Sending…";
    try {
      const res = await fetch("/business/upload/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdf: state.pdf,
          formName: state.formName,
          title: state.title.trim() || state.formName,
          fromName: state.fromName.trim(),
          fromEmail: state.fromEmail.trim(),
          note: state.note.trim(),
          signers: state.signers.map((s) => ({ id: s.id, name: s.name.trim(), email: s.email.trim() })),
          places: state.places,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        sendErr.textContent = data.error || "Could not send this form. Check the details and try again.";
        sendErr.hidden = false;
        sendBtn.disabled = false;
        sendBtn.textContent = "Send for signing";
        return;
      }
      location.assign(data.url || `/business/d/${data.docId}`);
    } catch {
      sendErr.textContent = "Couldn't reach YesDoc. Check your connection and try again.";
      sendErr.hidden = false;
      sendBtn.disabled = false;
      sendBtn.textContent = "Send for signing";
    }
  });
  sendCard.append(statusMsg, sendErr, sendBtn);
  side.append(sendCard);

  // AI handoff fallback tucked cleanly below.
  const aiDetails = el("details", "fe-ai-handoff");
  aiDetails.append(el("summary", "", "Or hand this form to your AI"));
  const aiLine = `I uploaded the form "${fileName}" to yesdoc. Its form id is ${uploaded.pdf}. Read it with upload_form and propose it for signing.`;
  const aiArea = Object.assign(el("textarea", "copy"), { readOnly: true, rows: 3, value: aiLine });
  aiArea.addEventListener("focus", () => aiArea.select());
  const aiCopy = el("button", "quiet small", "Copy prompt");
  aiCopy.type = "button";
  let copyTimer = 0;
  aiCopy.addEventListener("click", async () => {
    clearTimeout(copyTimer);
    try {
      await navigator.clipboard.writeText(aiLine);
      aiCopy.textContent = "Copied";
      aiCopy.classList.add("copied");
    } catch {
      aiArea.select();
      aiCopy.textContent = "Selected";
    }
    copyTimer = setTimeout(() => {
      aiCopy.textContent = "Copy prompt";
      aiCopy.classList.remove("copied");
    }, 1800);
  });
  aiDetails.append(el("p", "hint", "Paste this into Claude or ChatGPT with who signs:"), aiArea, el("p", "actions"));
  aiDetails.lastElementChild.append(aiCopy);
  side.append(aiDetails);

  // ── Right panel: brush toolbar + quick actions + PDF pages canvas ──
  const toolbar = el("div", "fe-toolbar");
  const brushPeople = el("div", "fe-chips");
  const toolsRow = el("div", "fe-tools-row");
  const brushKinds = el("div", "fe-kinds");
  const kindBtns = [];
  for (const k of ["signature", "initials", "date", "name"]) {
    const b = el("button", "fe-kind", KINDS[k]);
    b.type = "button";
    b.addEventListener("click", () => {
      state.brush.kind = k;
      refresh();
    });
    kindBtns.push([b, k]);
    brushKinds.append(b);
  }

  const actionsBar = el("div", "fe-actions");
  const repeatInitBtn = el("button", "fe-tool-btn", "Initials on every page");
  repeatInitBtn.type = "button";
  repeatInitBtn.title = "Put the active signer's initials on every page that does not already have one";
  repeatInitBtn.addEventListener("click", () => {
    const signerId = state.brush.signer;
    const signerIdx = Math.max(0, state.signers.findIndex((s) => s.id === signerId));
    const existing = state.places.filter((p) => p.signer === signerId && p.kind === "initials");
    const hasPage = new Set(existing.map((p) => p.page));
    const missingPages = pages.filter((pg) => !hasPage.has(pg.page));
    if (!missingPages.length) return;
    snapshot();
    const template = existing[existing.length - 1];
    for (const pg of missingPages) {
      const w = template ? Math.min(template.w, Math.round(pg.width - 16)) : 44;
      const h = template ? template.h : 18;
      const x = template
        ? Math.max(0, Math.min(Math.round(pg.width - w), template.x))
        : Math.max(12, Math.round(pg.width - 70 - signerIdx * 52));
      const y = template ? Math.max(0, Math.min(Math.round(pg.height - h), template.y)) : 24;
      state.places.push({ signer: signerId, kind: "initials", page: pg.page, x, y, w, h });
      state.openPages[pg.page] = true;
    }
    refresh();
  });
  if (pages.length >= 2) actionsBar.append(repeatInitBtn);

  const undoBtn = el("button", "fe-tool-btn", "Undo");
  undoBtn.type = "button";
  undoBtn.title = "Undo last spot change (Ctrl/Cmd+Z)";
  undoBtn.addEventListener("click", () => undo());

  const clearBtn = el("button", "fe-tool-btn", "Clear spots");
  clearBtn.type = "button";
  clearBtn.addEventListener("click", () => {
    if (!state.places.length) return;
    snapshot();
    state.places = [];
    refresh();
  });
  actionsBar.append(undoBtn, clearBtn);

  toolsRow.append(brushKinds, actionsBar);
  const tip = el("p", "fe-tip", "Tap a dashed spot to assign, click a page to place, drag a box to move, or drag its bottom-right corner to resize.");
  toolbar.append(brushPeople, toolsRow, tip);
  main.append(toolbar);

  const pagesWrap = el("div", "fe-pages");
  main.append(pagesWrap);

  // Lazy PDF loader.
  let pdfPromise = null;
  function loadPdf() {
    pdfPromise ||= (async () => {
      const lib = await import("/static/pdfjs/pdf.min.mjs");
      lib.GlobalWorkerOptions.workerSrc = "/static/pdfjs/pdf.worker.min.mjs";
      return lib.getDocument({ url: state.pdfUrl, isEvalSupported: false, enableXfa: false }).promise;
    })();
    return pdfPromise;
  }

  function renderPageCanvas(sheetObj) {
    if (sheetObj.drawn) return;
    sheetObj.drawn = true;
    loadPdf()
      .then(async (doc) => {
        const page = await doc.getPage(sheetObj.pg.page);
        const width = Math.max(sheetObj.node.clientWidth || 640, 320);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const view = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * dpr });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(view.width);
        canvas.height = Math.floor(view.height);
        canvas.setAttribute("aria-label", `Page ${sheetObj.pg.page} of ${pages.length}`);
        await page.render({ canvasContext: canvas.getContext("2d"), viewport: view }).promise;
        const blank = sheetObj.node.querySelector(".fe-blank");
        if (blank) blank.replaceWith(canvas);
      })
      .catch(() => {
        const blank = sheetObj.node.querySelector(".fe-blank");
        if (blank) blank.textContent = "Page preview unavailable — spots still apply to the PDF.";
      });
  }

  for (const pg of pages) {
    const wrap = el("div", "fe-page");
    const bar = el("button", "fe-pagebar");
    bar.type = "button";
    const sheet = el("div", "fe-sheet");
    const blank = el("div", "fe-blank");
    blank.style.aspectRatio = `${pg.width} / ${pg.height}`;
    sheet.append(blank);
    wrap.append(bar, sheet);
    pagesWrap.append(wrap);
    const sheetObj = { node: sheet, wrap, bar, pg, drawn: false };
    state.sheets[pg.page] = sheetObj;

    bar.addEventListener("click", () => {
      state.openPages[pg.page] = wrap.classList.contains("shut");
      refresh();
    });

    sheet.addEventListener("click", (event) => {
      if (event.target !== sheet && event.target.tagName !== "CANVAS" && !event.target.classList.contains("fe-blank")) return;
      const r = sheet.getBoundingClientRect();
      const [bw, bh] = SIZES[state.brush.kind];
      const rawX = ((event.clientX - r.left) / r.width) * pg.width - bw / 2;
      const rawY = (1 - (event.clientY - r.top) / r.height) * pg.height - bh / 2;
      const x = Math.max(0, Math.min(Math.round(pg.width - bw), Math.round(rawX)));
      const y = Math.max(0, Math.min(Math.round(pg.height - bh), Math.round(rawY)));
      snapshot();
      state.places.push({ signer: state.brush.signer, kind: state.brush.kind, page: pg.page, x, y, w: bw, h: bh });
      refresh();
    });
  }

  function renderSigners() {
    signersList.textContent = "";
    state.signers.forEach((s, idx) => {
      const card = el("div", `fe-signer${state.brush.signer === s.id ? " active" : ""}`);
      card.style.setProperty("--ink", colorOf(s.id));
      const top = el("div", "fe-signer-top");
      const pickBtn = el("button", "fe-signer-pick");
      pickBtn.type = "button";
      pickBtn.append(el("span", "signer-dot"), el("span", "fe-signer-title", `Signer ${idx + 1}`));
      pickBtn.addEventListener("click", () => {
        state.brush.signer = s.id;
        renderSigners();
        refresh();
      });
      const countBadge = el("span", "fe-signer-count", "");
      countBadge.dataset.countFor = s.id;
      top.append(pickBtn, countBadge);
      if (state.signers.length > 1) {
        const del = el("button", "link fe-signer-del", "Remove");
        del.type = "button";
        del.addEventListener("click", () => {
          snapshot();
          state.signers = state.signers.filter((one) => one.id !== s.id);
          state.places = state.places.filter((p) => p.signer !== s.id);
          if (state.brush.signer === s.id) state.brush.signer = state.signers[0].id;
          renderSigners();
          refresh();
        });
        top.append(del);
      }

      const fields = el("div", "fe-signer-fields");
      const nameIn = Object.assign(el("input"), { type: "text", placeholder: "Full name (e.g. Jo Olson)", value: s.name });
      nameIn.dataset.role = "name";
      nameIn.setAttribute("aria-label", `Signer ${idx + 1} full name`);
      nameIn.addEventListener("focus", () => {
        if (state.brush.signer !== s.id) {
          state.brush.signer = s.id;
          syncActiveSignerClasses();
          refreshToolbarAndStatus();
        }
      });
      nameIn.addEventListener("input", () => {
        s.name = nameIn.value;
        refreshToolbarAndStatus();
        refreshPlaceLabels();
      });

      const emailIn = Object.assign(el("input"), { type: "email", placeholder: "Email address", value: s.email });
      emailIn.setAttribute("aria-label", `Signer ${idx + 1} email`);
      emailIn.addEventListener("input", () => {
        s.email = emailIn.value;
        refreshToolbarAndStatus();
      });

      fields.append(nameIn, emailIn);
      card.append(top, fields);
      signersList.append(card);
    });
  }

  function syncActiveSignerClasses() {
    signersList.querySelectorAll(".fe-signer").forEach((node, idx) => {
      node.classList.toggle("active", state.signers[idx]?.id === state.brush.signer);
    });
  }

  function readinessProblem() {
    if (!state.signers.length) return "Add at least one signer.";
    for (let i = 0; i < state.signers.length; i += 1) {
      const s = state.signers[i];
      const who = labelOf(s, i);
      if (!s.name.trim()) return `Enter a name for ${who}.`;
      if (!s.email.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email.trim())) return `Enter a valid email address for ${who}.`;
      if (!state.places.some((p) => p.signer === s.id && p.kind === "signature")) return `Place at least one signature spot for ${who}.`;
    }
    return "";
  }

  function refreshToolbarAndStatus() {
    brushPeople.textContent = "";
    state.signers.forEach((s, idx) => {
      const mine = state.places.filter((p) => p.signer === s.id);
      const hasSig = mine.some((p) => p.kind === "signature");
      const chip = el("button", `fe-chip${s.id === state.brush.signer ? " on" : ""}${hasSig ? "" : " lacking"}`);
      chip.type = "button";
      chip.style.setProperty("--ink", colorOf(s.id));
      chip.append(el("span", "signer-dot"), el("span", "", labelOf(s, idx)), el("span", "fe-chip-n", String(mine.length)));
      chip.addEventListener("click", () => {
        state.brush.signer = s.id;
        syncActiveSignerClasses();
        refresh();
      });
      brushPeople.append(chip);

      const badge = signersList.querySelector(`[data-count-for="${s.id}"]`);
      if (badge) {
        badge.textContent = hasSig ? `${mine.length} ${mine.length === 1 ? "spot" : "spots"}` : "needs signature";
        badge.classList.toggle("lacking", !hasSig);
      }
    });

    for (const [b, k] of kindBtns) b.classList.toggle("on", k === state.brush.kind);

    undoBtn.disabled = state.history.length === 0;
    clearBtn.disabled = state.places.length === 0;
    if (pages.length >= 2) {
      const initPages = new Set(state.places.filter((p) => p.signer === state.brush.signer && p.kind === "initials").map((p) => p.page));
      const allCovered = pages.every((pg) => initPages.has(pg.page));
      repeatInitBtn.disabled = allCovered;
      repeatInitBtn.textContent = allCovered ? "Initials on every page ✓" : "Initials on every page";
    }

    const missing = state.signers.filter((s) => !state.places.some((p) => p.signer === s.id && p.kind === "signature"));
    const unassigned = realSpots.filter((s) => !covered(s));
    if (missing.length) {
      statusMsg.textContent = `${missing.map((s) => labelOf(s)).join(" and ")} ${missing.length === 1 ? "needs" : "need"} a signature spot.`;
      statusMsg.className = "fe-status warn";
    } else if (unassigned.length) {
      statusMsg.textContent = `Ready to send (${state.places.length} spots assigned · ${unassigned.length} detected ${unassigned.length === 1 ? "spot" : "spots"} left unassigned).`;
      statusMsg.className = "fe-status";
    } else {
      statusMsg.textContent = `Ready to send · ${state.places.length} ${state.places.length === 1 ? "spot" : "spots"} assigned across ${new Set(state.places.map((p) => p.page)).size} ${new Set(state.places.map((p) => p.page)).size === 1 ? "page" : "pages"}.`;
      statusMsg.className = "fe-status ok";
    }
  }

  function refreshPlaceLabels() {
    pagesWrap.querySelectorAll(".fe-place.placed").forEach((node) => {
      const idx = Number(node.dataset.placeIdx);
      const p = state.places[idx];
      if (!p) return;
      const who = signerOf(p.signer);
      const name = who ? labelOf(who) : p.signer;
      const span = node.querySelector(".fe-place-text");
      if (span) span.textContent = p.kind === "initials" ? initialsOf(name) : p.kind === "date" ? "Date" : name;
      node.title = `${name}: ${KINDS[p.kind]} (drag to move, corner to resize)`;
    });
  }

  function putBox(sheetObj, box, cls) {
    const node = el("div", `fe-place ${cls}`);
    node.style.left = `${(box.x / sheetObj.pg.width) * 100}%`;
    node.style.bottom = `${(box.y / sheetObj.pg.height) * 100}%`;
    node.style.width = `${(box.w / sheetObj.pg.width) * 100}%`;
    node.style.height = `${Math.max((box.h / sheetObj.pg.height) * 100, 1.8)}%`;
    sheetObj.node.append(node);
    return node;
  }

  function refresh() {
    refreshToolbarAndStatus();
    const unassigned = realSpots.filter((s) => !covered(s));

    for (const pg of pages) {
      const s = state.sheets[pg.page];
      s.node.querySelectorAll(".fe-place").forEach((n) => n.remove());
      const here = state.places.filter((p) => p.page === pg.page).length;
      const openHere = unassigned.filter((sp) => sp.page === pg.page).length;
      const shut = state.openPages[pg.page] === undefined ? !here && !openHere && pages.length > 2 : !state.openPages[pg.page];
      s.wrap.classList.toggle("shut", shut);
      const bits = [`Page ${pg.page}`];
      if (here) bits.push(`${here} ${here === 1 ? "spot" : "spots"}`);
      if (openHere) bits.push(`${openHere} unassigned`);
      if (!here && !openHere) bits.push("no spots");
      s.bar.textContent = bits.join(" · ");
      s.bar.setAttribute("aria-expanded", String(!shut));
      if (!shut) renderPageCanvas(s);
    }

    // Draw unassigned detected spots (dashed).
    for (const spot of spots) {
      const s = state.sheets[spot.page];
      if (!s || covered(spot)) continue;
      const node = putBox(s, spot, `open${spot.suggested ? " faint" : ""}`);
      node.tabIndex = 0;
      node.setAttribute("role", "button");
      node.append(el("span", "fe-place-text", KINDS[spot.kind].toLowerCase()));
      node.title = `${spot.label || KINDS[spot.kind]} — click to assign`;
      const assign = (event) => {
        event.stopPropagation();
        snapshot();
        state.places.push({
          signer: state.brush.signer,
          kind: spot.kind,
          page: spot.page,
          x: Math.round(spot.x),
          y: Math.round(spot.y),
          w: Math.round(spot.w),
          h: Math.round(spot.h),
        });
        refresh();
      };
      node.addEventListener("click", assign);
      node.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          assign(event);
        }
      });
    }

    // Draw assigned places (draggable + resizable + reassignable + removable).
    state.places.forEach((p, idx) => {
      const s = state.sheets[p.page];
      if (!s) return;
      const who = signerOf(p.signer);
      const name = who ? labelOf(who) : p.signer;
      const node = putBox(s, p, `placed ${p.kind}`);
      node.dataset.placeIdx = String(idx);
      node.style.setProperty("--ink", colorOf(p.signer));
      node.title = `${name}: ${KINDS[p.kind]} (drag to move, corner to resize)`;

      const labelText = p.kind === "initials" ? initialsOf(name) : p.kind === "date" ? "Date" : name;
      node.append(el("span", "fe-place-text", labelText));

      const rm = el("button", "fe-place-x", "×");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove ${name} ${KINDS[p.kind]}`);
      rm.addEventListener("pointerdown", (e) => e.stopPropagation());
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        snapshot();
        state.places.splice(idx, 1);
        refresh();
      });
      node.append(rm);

      // Bottom-right corner handle to resize width/height onto any printed line or box.
      const handle = el("span", "fe-place-resize");
      handle.title = "Drag to resize";
      handle.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        event.stopPropagation();
        const rect = s.node.getBoundingClientRect();
        const startX = event.clientX;
        const startY = event.clientY;
        const origW = p.w;
        const origY = p.y;
        const origTop = p.y + p.h;
        let resized = false;
        handle.setPointerCapture(event.pointerId);
        node.classList.add("resizing");

        const onMove = (e) => {
          const dxPx = e.clientX - startX;
          const dyPx = e.clientY - startY;
          if (!resized && Math.abs(dxPx) + Math.abs(dyPx) < 3) return;
          if (!resized) {
            snapshot();
            resized = true;
          }
          const dxPt = (dxPx / rect.width) * s.pg.width;
          const dyPt = (dyPx / rect.height) * s.pg.height;
          p.w = Math.max(18, Math.min(Math.round(s.pg.width - p.x), Math.round(origW + dxPt)));
          const newY = Math.max(0, Math.min(origTop - 12, Math.round(origY - dyPt)));
          p.y = newY;
          p.h = Math.max(12, origTop - newY);
          node.style.width = `${(p.w / s.pg.width) * 100}%`;
          node.style.bottom = `${(p.y / s.pg.height) * 100}%`;
          node.style.height = `${Math.max((p.h / s.pg.height) * 100, 1.8)}%`;
        };
        const onUp = () => {
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("pointerup", onUp);
          handle.removeEventListener("pointercancel", onUp);
          node.classList.remove("resizing");
          if (resized) refreshToolbarAndStatus();
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("pointerup", onUp);
        handle.addEventListener("pointercancel", onUp);
      });
      node.append(handle);

      // Smooth pointer drag to reposition a spot accurately onto any printed line.
      node.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || event.target === rm || event.target === handle) return;
        event.stopPropagation();
        const rect = s.node.getBoundingClientRect();
        const startX = event.clientX;
        const startY = event.clientY;
        const origX = p.x;
        const origY = p.y;
        let moved = false;
        node.setPointerCapture(event.pointerId);
        node.classList.add("dragging");

        const onMove = (e) => {
          const dxPx = e.clientX - startX;
          const dyPx = e.clientY - startY;
          if (!moved && Math.abs(dxPx) + Math.abs(dyPx) < 4) return;
          if (!moved) {
            snapshot();
            moved = true;
          }
          const dxPt = (dxPx / rect.width) * s.pg.width;
          const dyPt = -(dyPx / rect.height) * s.pg.height;
          p.x = Math.max(0, Math.min(Math.round(s.pg.width - p.w), Math.round(origX + dxPt)));
          p.y = Math.max(0, Math.min(Math.round(s.pg.height - p.h), Math.round(origY + dyPt)));
          node.style.left = `${(p.x / s.pg.width) * 100}%`;
          node.style.bottom = `${(p.y / s.pg.height) * 100}%`;
        };
        const onUp = () => {
          node.removeEventListener("pointermove", onMove);
          node.removeEventListener("pointerup", onUp);
          node.removeEventListener("pointercancel", onUp);
          node.classList.remove("dragging");
          if (moved) {
            refreshToolbarAndStatus();
          } else if (p.signer !== state.brush.signer) {
            snapshot();
            p.signer = state.brush.signer;
            refresh();
          }
        };
        node.addEventListener("pointermove", onMove);
        node.addEventListener("pointerup", onUp);
        node.addEventListener("pointercancel", onUp);
      });
    });
  }

  renderSigners();
  refresh();
  // Focus the first signer's name so the realtor can type immediately.
  signersList.querySelector('input[data-role="name"]')?.focus();
}
