// The upload page & Form Studio: uploads one or more PDF forms as-is (merging
// multi-PDF packets cleanly), shows every page with auto-detected signature,
// initials, date and name spots, lets the sender fill text or checkmarks onto
// flat forms, drag/resize/nudge/duplicate spots, apply saved layouts from prior
// sends, preview as a signer, and send directly for signing (or hand off to AI).
// All text is written via textContent only.

const studio = document.querySelector("[data-form-studio]");
const uploadForm = document.querySelector("[data-upload]");
const out = document.querySelector("[data-result]");
const editor = document.querySelector("[data-editor]");
const uploadCard = uploadForm?.closest(".upload-card");
const recentFormsCard = document.querySelector("[data-recent-forms]");
const selfEmail = studio?.dataset.selfEmail;
const selfBtn = uploadForm?.querySelector("[data-upload-self]");
const params = new URLSearchParams(location.search);
// "1" opens an empty picker. Every other value must pass the account-bound
// handoff check, including duplicate or damaged tokens.
const personalUpload = !!selfEmail && params.get("self") === "1" && params.getAll("self").length === 1;
let reusableLayout = null;

const COLORS = ["#2747d4", "#a3277a", "#0b7f6e", "#b06a00", "#6b3fd4", "#c2362b"];
const SIGNER_KINDS = { signature: "Signature", initials: "Initials", date: "Date", name: "Name", text: "Client text", check: "Client ☑" };
const FILL_KINDS = { fill_text: "Fill text", fill_check: "Check ✓" };
const ALL_KINDS = { ...SIGNER_KINDS, ...FILL_KINDS };
const SIZES = {
  signature: [170, 24],
  initials: [44, 18],
  date: [90, 16],
  name: [150, 16],
  text: [150, 18],
  check: [16, 16],
  fill_text: [160, 18],
  fill_check: [16, 16],
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function initialsOf(name) {
  return (
    (name || "")
      .trim()
      .split(/[\s-]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase())
      .join("")
      .slice(0, 4) || "IN"
  );
}

function cleanTitle(filename) {
  return filename
    .replace(/\.pdf$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function titleWords(text) {
  return new Set(
    (text || "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2),
  );
}

/** Smartly distributes detected non-suggested spots across the current signers. */
function autoAssign(spots, signers) {
  const real = spots.filter((s) => !s.suggested);
  if (!real.length || !signers.length) return [];
  const places = [];
  const counters = { signature: 0, initials: 0, date: 0, name: 0 };
  const ordered = [...real].sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  let lastSignerIdx = 0;
  let lastPage = -1;
  let lastY = -1;
  for (const spot of ordered) {
    if (spot.kind === "name" && /broker|agent|witness|representative|salesperson/i.test(`${spot.field || ""} ${spot.label || ""}`)) {
      continue;
    }
    let idx;
    if ((spot.kind === "date" || spot.kind === "name") && spot.page === lastPage && Math.abs(spot.y - lastY) < 28) {
      idx = lastSignerIdx;
    } else {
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

async function uploadSinglePdf(file, self = false) {
  const response = await fetch(self ? "/business/upload?self=1" : "/business/upload", {
    method: "POST",
    headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) },
    body: file,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Couldn't read "${file.name}".`);
  return body;
}

async function mergePdfIds(pdfs) {
  const response = await fetch("/business/upload/merge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pdfs }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Couldn't combine those PDFs.");
  return body;
}

/** A box on a page once it is turned clockwise. The rest of the circle turns it back. */
function turned(b, { width, height }, turn) {
  if (turn === 90) return { ...b, x: b.y, y: Math.max(0, width - b.x - b.w), w: b.h, h: b.w };
  if (turn === 180) return { ...b, x: Math.max(0, width - b.x - b.w), y: Math.max(0, height - b.y - b.h) };
  if (turn === 270) return { ...b, x: Math.max(0, height - b.y - b.h), y: b.x, w: b.h, h: b.w };
  return { ...b };
}
// The server keeps places in the PDF's own coordinates. The editor lays each
// page out the way it is read, and turns places back when it sends them.
const quarter = (pg) => pg.rotate === 90 || pg.rotate === 270;
const swapSides = (pg) => (quarter(pg) ? { ...pg, width: pg.height, height: pg.width } : pg);
const pagesAsRead = (own) => (Array.isArray(own) ? own.map(swapSides) : []);
const boxesAsRead = (boxes, pages) => (Array.isArray(boxes) ? boxes : []).map((b) => {
  const pg = pages[b.page - 1];
  return pg ? turned(b, swapSides(pg), pg.rotate) : { ...b };
});
const boxAsStored = (b, pages) => {
  const pg = pages[b.page - 1];
  return pg?.rotate ? turned(b, pg, 360 - pg.rotate) : b;
};

function requireMatchingPages(previous, next) {
  if (!previous?.length || previous.length !== next?.length || !previous.every(({ width, height }, i) =>
    Math.abs(width - next[i].width) < 1 && Math.abs(height - next[i].height) < 1)) {
    throw new Error("This PDF has a different page count or size. Choose the matching PDF or start without the saved layout.");
  }
}

function selfHeading() {
  const heading = document.querySelector("[data-upload-heading]");
  heading.querySelector("h1").textContent = "Sign your PDF";
  heading.querySelector(".sub").textContent = "Review and sign the original pages, then download your copy. YesDoc won’t send it to anyone else.";
  document.querySelector(".upload-alternative")?.setAttribute("hidden", "");
  editor.setAttribute("aria-label", "Place your signature");
}

function openSelf(fileName, packet) {
  if (!selfEmail || !packet.pdf || !packet.proof || !packet.pages?.length)
    throw new Error("We couldn’t open this PDF for signing. Check your account and try again.");
  selfHeading();
  // A document can include the other party's signature lines. Every spot
  // starts unselected, even when the PDF has only one detected signature.
  openStudio(fileName, packet, [fileName], {
    mode: "self", formName: cleanTitle(fileName).slice(0, 200) || "Document to sign",
    signers: [{ id: "s1", email: selfEmail }], places: [],
  });
}

async function openSelfLink() {
  uploadCard.hidden = true;
  if (recentFormsCard) recentFormsCard.hidden = true;
  selfHeading();
  editor.hidden = false;
  editor.replaceChildren(el("p", "hint", "Opening your PDF…"));
  try {
    const token = params.get("self");
    if (!selfEmail || !token || params.getAll("self").length !== 1) throw new Error("Open this link in the YesDoc account you used in chat.");
    const res = await fetch("/business/upload/self?token=" + encodeURIComponent(token), {
      credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer",
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.email !== selfEmail)
      throw new Error(data.error || "This signing link is unavailable. Ask for a new link in your chat.");
    history.replaceState(null, "", "/business/upload");
    openSelf(data.fileName || "Document to sign.pdf", data);
  } catch (error) {
    editor.replaceChildren(Object.assign(el("p", "notice error", error.message || "Couldn’t open this PDF. Try the link again."), { role: "alert" }));
  }
}

if (uploadForm && out && (personalUpload || !params.has("self"))) {
  const fileInput = uploadForm.querySelector("input[type=file]");
  const submit = uploadForm.querySelector("button:not([type=button])");
  const sampleBtn = uploadForm.querySelector("[data-upload-sample]");
  if (personalUpload) {
    selfHeading();
    if (recentFormsCard) recentFormsCard.hidden = true;
    if (sampleBtn) sampleBtn.hidden = true;
    fileInput.multiple = false;
    uploadForm.querySelector(".dropzone strong").textContent = "Choose a PDF to sign";
    uploadForm.querySelector(".dropzone .hint").textContent = "or drop one PDF here · up to 4 MB, 60 pages";
    uploadForm.querySelector("p.hint").textContent = "You choose exactly where to sign. We won’t send this PDF to an AI to find signature spots.";
    submit.textContent = "Sign it myself";
    submit.after(Object.assign(el("a", "", "Prepare for others"), { href: "/business/upload" }));
  } else if (selfBtn) {
    const choose = () => {
      selfBtn.hidden = Boolean(reusableLayout) || fileInput.files.length !== 1;
      if (sampleBtn) sampleBtn.hidden = Boolean(reusableLayout) || fileInput.files.length > 0;
    };
    fileInput.addEventListener("change", choose);
    selfBtn.addEventListener("click", () => uploadSelectedFiles(fileInput.files, true));
    choose();
  }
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

  function useUpload(name, packet, files) {
    if (reusableLayout) requireMatchingPages(reusableLayout.pages, packet.pages);
    out.textContent = "";
    openStudio(name, packet, files.map((f) => f.name), reusableLayout);
  }

  async function uploadSelectedFiles(fileList, self = false) {
    const files = [...(fileList || [])].filter(Boolean);
    if (!files.length || submit?.disabled || sampleBtn?.disabled || (self && (files.length !== 1 || reusableLayout))) return;
    if (selfBtn) selfBtn.disabled = true;
    if (sampleBtn) sampleBtn.disabled = true;
    if (submit) {
      submit.disabled = true;
      submit.textContent = files.length > 1 ? `Reading ${files.length} PDFs…` : "Reading the form…";
    }
    out.replaceChildren(
      el("p", "hint", files.length > 1 ? `Uploading and combining ${files.length} PDFs into one signing packet…` : "Reading pages and finding signature spots…"),
    );
    try {
      if (files.length === 1) {
        const body = await uploadSinglePdf(files[0], self);
        if (self) openSelf(files[0].name, body);
        else useUpload(files[0].name, body, files);
      } else {
        const uploaded = [];
        for (const f of files) uploaded.push(await uploadSinglePdf(f));
        const merged = await mergePdfIds(uploaded.map((u) => u.pdf));
        const packetName =
          files.length === 2
            ? `${cleanTitle(files[0].name)} + ${cleanTitle(files[1].name)}.pdf`
            : `${cleanTitle(files[0].name)} + ${files.length - 1} more.pdf`;
        useUpload(packetName, merged, files);
      }
    } catch (problem) {
      const msg = problem instanceof Error ? problem.message : "The upload failed. Check your connection and try again.";
      out.replaceChildren(Object.assign(el("p", "notice error", msg), { role: "alert" }));
    } finally {
      if (selfBtn) selfBtn.disabled = false;
      if (sampleBtn) sampleBtn.disabled = false;
      if (submit) {
        submit.disabled = false;
        submit.textContent = label;
      }
    }
  }

  uploadForm.addEventListener("submit", (event) => {
    event.preventDefault();
    uploadSelectedFiles(fileInput.files, personalUpload);
  });

  // A single dropped file also offers the owner a choice of who signs.
  const dropzone = uploadForm.querySelector(".dropzone");
  dropzone?.addEventListener("dragover", (event) => event.preventDefault());
  dropzone?.addEventListener("drop", (event) => {
    const dropped = event.dataTransfer?.files;
    if (!dropped?.length) return;
    event.preventDefault();
    if (personalUpload && dropped.length !== 1) {
      fileInput.value = "";
      fileInput.dispatchEvent(new Event("change"));
      out.replaceChildren(Object.assign(el("p", "notice error", "Choose one PDF to sign at a time."), { role: "alert" }));
      return;
    }
    if (selfBtn && dropped.length === 1 && !reusableLayout) {
      fileInput.files = dropped;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    uploadSelectedFiles(dropped);
  });
}

function isoToLocalInput(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCc(cc) {
  if (!Array.isArray(cc) || !cc.length) return "";
  return cc.map((one) => (one.name ? `${one.name} <${one.email}>` : one.email)).join(", ");
}

// Auto-hydrate Form Studio when opened via ?revise=<id>, ?change=<id>, or ?from=<id>.
{
  const seedMode = params.has("revise") ? "revise" : params.has("change") ? "change" : params.has("from") ? "from" : "";
  const seedId = seedMode ? (params.get(seedMode) || "").trim() : "";
  if (params.has("self") && !personalUpload && editor) {
    void openSelfLink();
  } else if (!personalUpload && seedMode && seedId && editor) {
    if (uploadCard) uploadCard.hidden = true;
    if (recentFormsCard) recentFormsCard.hidden = true;
    editor.hidden = false;
    editor.replaceChildren(el("p", "hint", seedMode === "from" ? "Loading your form layout…" : "Loading agreement into Form Studio…"));
    const ask = seedMode !== "from" && params.get("ask");
    fetch(`/business/upload/doc/${encodeURIComponent(seedId)}?mode=${encodeURIComponent(seedMode)}${ask ? "&ask=" + encodeURIComponent(ask) : ""}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Could not load that agreement.");
        if (body.mode === "from") {
          // A previous upload may already have client information printed on it.
          // Reuse the positions against a freshly chosen file only.
          reusableLayout = body;
          editor.hidden = true;
          uploadCard.hidden = false;
          const notice = el("div", "fe-reuse");
          notice.append(
            el("h2", "", "Choose the new client’s PDF"),
            el("p", "hint", `Saved layout · ${body.pages.length} ${body.pages.length === 1 ? "page" : "pages"} · ${body.places.length} spots. Previous names, copies, field labels and filled answers are cleared.`),
            Object.assign(el("a", "", "Start without the saved layout"), { href: "/business/upload" }),
          );
          uploadCard.prepend(notice);
          uploadForm.querySelector("[data-upload-sample]").hidden = true;
          return;
        }
        openStudio(body.fileName || "Uploaded-form.pdf", body, [body.fileName || "Uploaded-form.pdf"], body);
      })
      .catch((problem) => {
        editor.hidden = true;
        if (uploadCard) uploadCard.hidden = false;
        if (recentFormsCard) recentFormsCard.hidden = false;
        if (out) {
          out.replaceChildren(
            Object.assign(el("p", "notice error", problem instanceof Error ? problem.message : "Could not load that agreement."), { role: "alert" }),
          );
        }
      });
  }
}

function openStudio(fileName, uploaded, sourceNames = [fileName], seed = null) {
  if (!editor) return;
  if (uploadCard) uploadCard.hidden = true;
  if (recentFormsCard) recentFormsCard.hidden = true;
  editor.hidden = false;
  editor.textContent = "";

  const defaultSender = studio?.dataset.senderName || "";
  const defaultEmail = studio?.dataset.senderEmail || "";
  const self = seed?.mode === "self";
  const formName = seed?.formName || cleanTitle(fileName) || "Uploaded form";
  let pages = pagesAsRead(uploaded.pages);
  let spots = boxesAsRead(uploaded.spots, pages);
  if (self) spots = spots.filter(spot => !spot.suggested);
  let realSpots = spots.filter((s) => !s.suggested);

  const sigSpots = realSpots.filter((s) => s.kind === "signature");
  const looksMulti =
    sigSpots.length >= 2 &&
    (realSpots.some((s) => /\b2\b|co-?(buyer|seller|purchaser|vendor)/i.test(`${s.field || ""} ${s.label || ""}`)) ||
      sigSpots.filter((s) => s.page === sigSpots[0].page).length === 2);

  let nextSignerNum = 1;
  const makeSigner = () => {
    const n = nextSignerNum++;
    return { id: `s${n}`, name: "", email: "", order: n };
  };

  function parseCc(raw) {
    return (raw || "")
      .split(/[\n,;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => {
        const angled = /^(.+?)\s*<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>$/.exec(part);
        if (angled) return { name: angled[1].trim(), email: angled[2].trim() };
        return { email: part };
      });
  }

  let initialSigners;
  if (seed && Array.isArray(seed.signers) && seed.signers.length) {
    initialSigners = seed.signers.map((s, i) => {
      const m = /^s(\d+)$/.exec(s.id || "");
      if (m) nextSignerNum = Math.max(nextSignerNum, Number(m[1]) + 1);
      else nextSignerNum = Math.max(nextSignerNum, i + 2);
      return { id: s.id || `s${i + 1}`, name: s.name || "", email: s.email || "", order: s.order || i + 1 };
    });
  } else {
    initialSigners = looksMulti ? [makeSigner(), makeSigner()] : [makeSigner()];
  }

  const seedOrdered = Boolean(seed && Array.isArray(seed.signers) && seed.signers.some((s) => (s.order || 1) > 1));
  const isReviseMode = seed?.mode === "revise" || seed?.mode === "change";
  let approval;
  let nativeMode = false;
  const state = {
    pdf: uploaded.pdf,
    pdfUrl: uploaded.pdfUrl || `/form/${uploaded.pdf}.pdf`,
    fileName,
    sourceNames: [...sourceNames],
    reordered: false,
    formName,
    title: seed?.title || formName,
    fromName: seed?.fromName || defaultSender,
    fromEmail: seed?.fromEmail || "",
    note: seed?.note || "",
    revisionNote: "",
    expiresLocal: seed?.expiresAt ? isoToLocalInput(seed.expiresAt) : "",
    ordered: seedOrdered,
    ccText: seed?.cc ? formatCc(seed.cc) : "",
    signers: initialSigners,
    places: [],
    fills: [],
    history: [],
    brush: { signer: initialSigners[0]?.id || "s1", kind: "signature" },
    selected: null, // { type: "place" | "fill", idx: number }
    editingFillIdx: -1,
    preview: false,
    openPages: {},
    sheets: {},
  };
  if (seed && Array.isArray(seed.places)) {
    state.places = boxesAsRead(seed.places, pages);
    state.fills = boxesAsRead(seed.fills, pages);
  } else {
    state.places = autoAssign(spots, state.signers);
  }

  function snapshot() {
    state.history.push({
      places: state.places.map((p) => ({ ...p })),
      fills: state.fills.map((f) => ({ ...f })),
      pdf: state.pdf,
      pdfUrl: state.pdfUrl,
      fileName: state.fileName,
      sourceNames: [...state.sourceNames],
      reordered: state.reordered,
      pages: pages.map((pg) => ({ ...pg })),
      spots: spots.map((sp) => ({ ...sp })),
    });
    if (state.history.length > 35) state.history.shift();
  }
  function undo() {
    if (!state.history.length || pdfBusy()) return;
    const prev = state.history.pop();
    state.places = prev.places;
    state.fills = prev.fills;
    state.selected = null;
    state.editingFillIdx = -1;
    if (prev.pdf && (prev.pdf !== state.pdf || prev.fileName !== state.fileName || prev.reordered !== state.reordered)) {
      state.pdf = prev.pdf;
      state.pdfUrl = prev.pdfUrl;
      state.fileName = prev.fileName;
      state.sourceNames = prev.sourceNames;
      state.reordered = prev.reordered;
      pages = prev.pages;
      spots = prev.spots;
      realSpots = spots.filter((s) => !s.suggested);
      pdfPromise = null;
      rebuildSheets();
      syncFileMeta();
      syncAiPrompt();
    }
    refresh();
  }

  function nextFieldId() {
    const used = new Set(state.places.map((p) => p.id).filter(Boolean));
    let n = 1;
    while (used.has(`f${n}`)) n += 1;
    return `f${n}`;
  }

  function selectedItem() {
    if (!state.selected) return null;
    const list = state.selected.type === "fill" ? state.fills : state.places;
    const item = list[state.selected.idx];
    return item ? { ...state.selected, item, list } : null;
  }

  const onKeyDown = (event) => {
    if (editor.hidden || nativeMode) return;
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    if (event.key === "Escape") {
      if (state.preview) {
        state.preview = false;
        refresh();
      } else if (state.selected) {
        state.selected = null;
        refresh();
      }
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.shiftKey && event.key.toLowerCase() === "z") {
      if (!state.history.length) return;
      event.preventDefault();
      undo();
      return;
    }
    if (state.preview) return;

    const sel = selectedItem();
    if (!sel) return;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "d") {
      event.preventDefault();
      const pg = pages.find((p) => p.page === sel.item.page);
      if (!pg) return;
      snapshot();
      const copy = {
        ...sel.item,
        ...(sel.type === "place" && (sel.item.kind === "text" || sel.item.kind === "check") ? { id: nextFieldId() } : {}),
        x: Math.max(0, Math.min(Math.round(pg.width - sel.item.w), sel.item.x + 14)),
        y: Math.max(0, Math.min(Math.round(pg.height - sel.item.h), sel.item.y - 14)),
      };
      sel.list.push(copy);
      state.selected = { type: sel.type, idx: sel.list.length - 1 };
      refresh();
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      snapshot();
      sel.list.splice(sel.idx, 1);
      state.selected = null;
      refresh();
      return;
    }

    const step = event.shiftKey ? 8 : 1;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -step;
    else if (event.key === "ArrowRight") dx = step;
    else if (event.key === "ArrowUp") dy = step;
    else if (event.key === "ArrowDown") dy = -step;
    if (dx || dy) {
      event.preventDefault();
      const pg = pages.find((p) => p.page === sel.item.page);
      if (!pg) return;
      snapshot();
      sel.item.x = Math.max(0, Math.min(Math.round(pg.width - sel.item.w), sel.item.x + dx));
      sel.item.y = Math.max(0, Math.min(Math.round(pg.height - sel.item.h), sel.item.y + dy));
      refresh();
    }
  };
  document.addEventListener("keydown", onKeyDown);

  const colorOf = (id) => {
    const i = state.signers.findIndex((s) => s.id === id);
    return COLORS[(i < 0 ? 0 : i) % COLORS.length];
  };
  const signerOf = (id) => state.signers.find((s) => s.id === id);
  const labelOf = (s, fallbackIdx) => s.name.trim() || (self ? "You" : `Signer ${(fallbackIdx ?? state.signers.indexOf(s)) + 1}`);
  const covered = (spot) =>
    state.places.some(
      (p) =>
        p.page === spot.page && p.kind === spot.kind &&
        p.x < spot.x + spot.w &&
        spot.x < p.x + p.w &&
        p.y < spot.y + spot.h &&
        spot.y < p.y + p.h,
    );

  // Layout: left setup rail + right interactive pages canvas.
  const layout = el("div", self ? "fe-layout fe-self" : "fe-layout");
  const side = el("aside", "fe-side");
  const main = el("div", "fe-main");
  layout.append(side, main);
  editor.append(layout);

  // Mode banner when revising, proposing a change order, or cloning from an existing agreement.
  if (isReviseMode && seed?.docId) {
    const modeCard = el("section", "card fe-card fe-mode-card");
    const modeTitle = seed.mode === "change" ? "Proposing a change order" : "Revising agreement";
    modeCard.append(el("h2", "", modeTitle));
    if (seed.requestText) modeCard.append(el("strong", "", "Signer’s request"), el("p", "", seed.requestText));
    if (seed.partialSigned) {
      modeCard.append(el("p", "fe-mode-warn", "At least one person already signed an earlier version. Sending a revision restarts signing on the updated form."));
    } else if (seed.mode === "change") {
      modeCard.append(el("p", "hint", "The signed version stands until everyone signs this change."));
    } else {
      modeCard.append(el("p", "hint", "Update fields, fills, signers or pages below. The same signing link updates automatically."));
    }
    const modeLinks = el("p", "fe-mode-links");
    const backLink = Object.assign(el("a", "", "← Back to agreement"), { href: `/business/d/${seed.docId}` });
    const jsonLink = Object.assign(el("a", "fe-mode-json", "Edit as JSON"), { href: `/business/d/${seed.docId}/${seed.mode}?parts=1` });
    modeLinks.append(backLink, jsonLink);
    modeCard.append(modeLinks);
    side.append(modeCard);
  } else if (seed?.mode === "from") {
    const cloneCard = el("section", "card fe-card fe-mode-card clone");
    cloneCard.append(
      el("h2", "", "New client"),
      el("p", "hint", "Check each spot against the new PDF, including who signs where. Add any field labels you need."),
    );
    side.append(cloneCard);
  }

  // ── Left panel: file summary (+ Add PDF packet merger & Swap PDF), details, signers, send, AI fallback ──
  const headCard = el("section", "card fe-card");
  const modes = el("div", "fe-modes");
  modes.hidden = true;
  const readStatus = el("p", "hint fe-read-status");
  const suggestion = el("div", "fe-contact");
  const signersList = el("div", "fe-signers");
  suggestion.hidden = true;
  function dismissContact() {
    suggestion.hidden = true;
    suggestion.replaceChildren();
    signersList.hidden = false;
  }
  const fileRow = el("div", "fe-file-head");
  const fileInfo = el("div");
  const fileTitleEl = el("strong", "", state.fileName);
  const fileMetaEl = el("p", "hint fe-file-meta", "");
  const syncFileMeta = () => {
    if (state.pdf !== uploaded.pdf) {
      dismissContact();
      readStatus.textContent = "";
      modes.hidden = true;
    }
    fileTitleEl.textContent = state.fileName;
    const filesBit = state.sourceNames.length > 1 ? `${state.sourceNames.length} PDFs · ` : "";
    fileMetaEl.textContent = `${filesBit}${pages.length} ${pages.length === 1 ? "page" : "pages"} · ${realSpots.length} ${realSpots.length === 1 ? "spot detected" : "spots detected"}`;
  };
  syncFileMeta();
  if (!self || fileName !== "Document to sign.pdf") fileInfo.append(fileTitleEl);
  fileInfo.append(fileMetaEl);
  fileRow.append(fileInfo);

  const fileActions = el("div", "fe-file-actions");
  const addPdfInput = Object.assign(document.createElement("input"), { type: "file", accept: "application/pdf,.pdf", multiple: true, hidden: true });
  const addPdfBtn = el("button", "quiet small", "+ Add PDF");
  addPdfBtn.type = "button";
  addPdfBtn.title = "Append another PDF (e.g. disclosure or addendum) to this signing packet";
  addPdfBtn.addEventListener("click", () => addPdfInput.click());
  const addPdfErr = el("p", "notice error", "");
  addPdfErr.hidden = true;
  addPdfInput.addEventListener("change", async () => {
    const more = [...(addPdfInput.files || [])].filter(Boolean);
    addPdfInput.value = "";
    if (!more.length || pdfBusy()) return;
    addPdfErr.hidden = true;
    const origLabel = addPdfBtn.textContent;
    addPdfBtn.disabled = true;
    addPdfBtn.textContent = "Combining…";
    try {
      const oldPageCount = pages.length;
      const moreIds = [];
      for (const f of more) moreIds.push((await uploadSinglePdf(f)).pdf);
      const merged = await mergePdfIds([state.pdf, ...moreIds]);
      snapshot();
      state.pdf = merged.pdf;
      state.pdfUrl = merged.pdfUrl || `/form/${merged.pdf}.pdf`;
      state.sourceNames.push(...more.map((f) => f.name));
      state.fileName =
        state.sourceNames.length === 2
          ? `${cleanTitle(state.sourceNames[0])} + ${cleanTitle(state.sourceNames[1])}.pdf`
          : `${cleanTitle(state.sourceNames[0])} + ${state.sourceNames.length - 1} more.pdf`;
      pages = pagesAsRead(merged.pages);
      spots = boxesAsRead(merged.spots, pages);
      realSpots = spots.filter((s) => !s.suggested);
      // Auto-assign spots only on the newly appended pages so existing placements stay untouched.
      const newSpots = spots.filter((s) => s.page > oldPageCount);
      if (newSpots.length) {
        state.places.push(...autoAssign(newSpots, state.signers));
      }
      pdfPromise = null;
      rebuildSheets();
      syncFileMeta();
      syncAiPrompt();
      refresh();
    } catch (problem) {
      addPdfErr.textContent = problem instanceof Error ? problem.message : "Couldn't append that PDF.";
      addPdfErr.hidden = false;
    } finally {
      addPdfBtn.disabled = false;
      addPdfBtn.textContent = origLabel;
    }
  });

  // Replacing the attachment on this deal retains all client information.
  const swapKeepInput = Object.assign(document.createElement("input"), { type: "file", accept: "application/pdf,.pdf", hidden: true });
  const swapKeepBtn = el("button", "quiet small", "Swap PDF (same client)");
  swapKeepBtn.type = "button";
  swapKeepBtn.title = "Keep this client’s recipients, notes and filled fields. For a new client, start over and reuse only the layout.";
  swapKeepBtn.addEventListener("click", () => swapKeepInput.click());
  swapKeepInput.addEventListener("change", async () => {
    const file = swapKeepInput.files?.[0];
    swapKeepInput.value = "";
    if (!file || pdfBusy()) return;
    addPdfErr.hidden = true;
    const origLabel = swapKeepBtn.textContent;
    swapKeepBtn.disabled = true;
    swapKeepBtn.textContent = "Swapping…";
    try {
      const uploadedNext = await uploadSinglePdf(file);
      requireMatchingPages(pages.map(swapSides), uploadedNext.pages);
      snapshot();
      const stored = (boxes) => boxes.map((b) => boxAsStored(b, pages));
      const [places, fills] = [stored(state.places), stored(state.fills)];
      state.pdf = uploadedNext.pdf;
      state.pdfUrl = uploadedNext.pdfUrl || `/form/${uploadedNext.pdf}.pdf`;
      state.fileName = file.name;
      state.sourceNames = [file.name];
      pages = pagesAsRead(uploadedNext.pages);
      spots = boxesAsRead(uploadedNext.spots, pages);
      state.places = boxesAsRead(places, pages);
      state.fills = boxesAsRead(fills, pages);
      realSpots = spots.filter((s) => !s.suggested);
      state.selected = null;
      state.editingFillIdx = -1;
      pdfPromise = null;
      rebuildSheets();
      syncFileMeta();
      syncAiPrompt();
      refresh();
    } catch (problem) {
      addPdfErr.textContent = problem instanceof Error ? problem.message : "Couldn't read that PDF.";
      addPdfErr.hidden = false;
    } finally {
      swapKeepBtn.disabled = false;
      swapKeepBtn.textContent = origLabel;
    }
  });

  const swapBtn = el("button", "quiet small", "Start over");
  swapBtn.type = "button";
  swapBtn.addEventListener("click", () => {
    if (reusableLayout) {
      location.assign("/business/upload");
      return;
    }
    document.removeEventListener("keydown", onKeyDown);
    editor.hidden = true;
    editor.textContent = "";
    if (uploadCard) uploadCard.hidden = false;
    if (recentFormsCard) recentFormsCard.hidden = false;
    out.textContent = "";
    const fi = uploadForm?.querySelector("input[type=file]");
    if (fi) {
      fi.value = "";
      fi.dispatchEvent(new Event("change"));
    }
    const chosen = uploadForm?.querySelector("[data-file]");
    if (chosen) chosen.hidden = true;
    if (location.search) history.replaceState(null, "", "/business/upload");
  });
  fileActions.append(addPdfBtn, swapKeepBtn, swapBtn, addPdfInput, swapKeepInput);
  if (self) headCard.append(fileRow);
  else headCard.append(modes, fileRow, fileActions, addPdfErr);
  side.append(headCard);

  // Agreement details card.
  const detailsCard = el("section", "card fe-card fe-details");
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
  const titleField = mkField("Title", state.title, (v) => { state.title = v; }, { placeholder: "Agreement title" });
  const businessField = mkField("Your business", state.fromName, (v) => { state.fromName = v; }, { placeholder: "Your name or business name" });
  const optional = el("details", "fe-optional");
  optional.open = Boolean(state.expiresLocal || state.note || state.fromEmail);
  const expiryField = mkField("Offer expires (optional)", state.expiresLocal, (v) => { state.expiresLocal = v; }, { type: "datetime-local" });
  const expiryInput = expiryField.querySelector("input");
  const expiryError = el("p", "notice error", "Choose a future expiry date and time or clear the field.");
  expiryError.hidden = true;
  expiryError.setAttribute("role", "alert");
  const showExpiryError = () => {
    optional.open = true;
    expiryError.hidden = false;
    expiryInput.setAttribute("aria-invalid", "true");
    expiryInput.focus();
  };
  expiryInput.addEventListener("input", () => {
    expiryError.hidden = true;
    expiryInput.removeAttribute("aria-invalid");
  });
  optional.append(
    el("summary", "", "Contact, note and expiry"),
    mkField("Email shown to signers (optional)", state.fromEmail, (v) => { state.fromEmail = v; }, { type: "email" }),
    mkField("Short note for signers (optional)", state.note, (v) => { state.note = v; }, {
      textarea: true,
      placeholder: "Please review and sign where marked.",
    }),
    expiryField, expiryError,
  );
  readStatus.setAttribute("role", "status");
  detailsCard.append(readStatus, titleField, businessField, optional);
  if (self) {
    fileRow.append(Object.assign(el("a", "small", "Cancel"), { href: "/business/upload" }));
    titleField.querySelector("input").maxLength = 200;
    const nameField = mkField("Your full name", "", (name) => {
      state.signers[0].name = name;
      refreshToolbarAndStatus();
      refreshPlaceLabels();
    });
    const name = nameField.querySelector("input");
    name.autocomplete = "name";
    name.maxLength = 120;
    name.dataset.role = "name";
    name.required = true;
    const email = mkField("Your email", selfEmail, () => {}, { type: "email" });
    email.classList.add("fe-self-email");
    email.querySelector("input").readOnly = true;
    headCard.append(titleField, nameField, email);
  } else side.append(detailsCard);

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
    state.selected = null;
    refresh();
  });
  signersHead.append(autoBtn);
  signersCard.append(signersHead);
  signersCard.append(suggestion);

  const orderToggleWrap = el("label", "fe-order-row");
  const orderCheck = Object.assign(document.createElement("input"), { type: "checkbox", checked: state.ordered });
  orderCheck.addEventListener("change", () => {
    state.ordered = orderCheck.checked;
    if (state.ordered) {
      state.signers.forEach((s, i) => {
        if (!s.order) s.order = i + 1;
      });
    }
    renderSigners();
  });
  orderToggleWrap.append(orderCheck, el("span", "", "Sign in order (Step 1 signs before Step 2)"));
  signersCard.append(orderToggleWrap);

  signersCard.append(signersList);

  const addSignerBtn = el("button", "quiet small fe-add-signer", "+ Add another signer");
  addSignerBtn.type = "button";
  addSignerBtn.addEventListener("click", () => {
    const created = makeSigner();
    created.order = state.signers.length + 1;
    state.signers.push(created);
    state.brush.signer = created.id;
    renderSigners();
    refresh();
    const inputs = signersList.querySelectorAll('input[data-role="name"]');
    inputs[inputs.length - 1]?.focus();
  });
  signersCard.append(addSignerBtn);

  const ccField = mkField("Copy others when signed (CC, optional)", state.ccText, (v) => { state.ccText = v; }, {
    placeholder: "deals@brokerage.com, lawyer@firm.com",
  });
  ccField.classList.add("fe-cc-field");
  signersCard.append(ccField);
  if (!self) side.append(signersCard);

  // Send card.
  const sendCard = el("section", "card fe-card fe-send-card");
  const statusMsg = el("p", "fe-status", "");
  const sendErr = el("p", "notice error", "");
  sendErr.hidden = true;
  sendErr.setAttribute("role", "alert");
  const revNoteField = isReviseMode
    ? mkField("What changed, in a line (shown to signers)", state.revisionNote, (v) => { state.revisionNote = v; }, {
        placeholder: seed.mode === "change" ? "Extended closing date to July 20" : "Updated buyer email and closing date",
      })
    : null;
  const sendLabel = self ? "Review and sign" : "Review and send";
  const confirmLabel = !isReviseMode ? "Send for signing" : seed.mode === "change" ? "Send change order" : "Send revision";
  const sendingLabel = !isReviseMode ? "Sending…" : seed.mode === "change" ? "Sending change order…" : "Sending revision…";
  function reviewRecipients(cc) {
    const dialog = el("dialog", "fe-review");
    dialog.setAttribute("aria-labelledby", "fe-review-title");
    // A keyboard shortcut in the editor must never edit fields under review.
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    const heading = el("h2", "", "Review before sending");
    heading.id = "fe-review-title";
    dialog.append(heading, el("p", "hint", state.title.trim() || state.formName));
    if (cleanTitle(state.fileName) !== state.title.trim()) dialog.append(el("p", "hint", state.fileName));
    const recipients = el("ul", "fe-recipients");
    state.signers.forEach((person, i) => {
      const item = el("li");
      const fields = state.places.filter((p) => p.signer === person.id);
      const numbers = [...new Set(fields.map((p) => p.page))].sort((a, b) => a - b);
      const kinds = Object.entries(SIGNER_KINDS).flatMap(([kind, label]) => {
        const count = fields.filter((p) => p.kind === kind).length;
        return count ? [count > 1 ? `${label} × ${count}` : label] : [];
      });
      const prefix = state.ordered ? `Step ${person.order || i + 1} · ` : "";
      item.append(el("strong", "", prefix + person.name.trim()), el("span", "", person.email.trim()),
        el("small", "", `${kinds.join(", ")} · ${numbers.length === 1 ? "Page" : "Pages"} ${numbers.join(", ")}`));
      recipients.append(item);
    });
    dialog.append(recipients);
    const senderCopy = state.fromEmail.trim() || defaultEmail;
    if (senderCopy) dialog.append(el("strong", "", "Your signed copy"), el("p", "", state.fromEmail.trim() ? senderCopy : senderCopy + " · Private account email"));
    if (cc.length) dialog.append(el("strong", "", "Also receives the signed PDF"), el("p", "", formatCc(cc)));
    const confirm = el("button", "", confirmLabel);
    const open = realSpots.filter((spot) => !covered(spot));
    if (open.length) {
      const warning = el("div", "fe-unassigned");
      warning.append(el("strong", "", `${open.length} unassigned ${open.length === 1 ? "spot" : "spots"}`));
      const list = el("ul");
      for (const spot of open) {
        list.append(el("li", "", `Page ${spot.page} · ${spot.label || SIGNER_KINDS[spot.kind] || "Field"}`));
      }
      const label = el("label");
      const consent = Object.assign(document.createElement("input"), { type: "checkbox" });
      confirm.disabled = true;
      consent.addEventListener("change", () => { confirm.disabled = !consent.checked; });
      label.append(consent, el("span", "", open.length === 1 ? "Leave this spot blank" : "Leave these spots blank"));
      warning.append(list, label);
      dialog.append(warning);
    }
    const actions = el("div", "fe-review-actions");
    const back = el("button", "quiet", "Go back");
    back.autofocus = true;
    back.addEventListener("click", () => dialog.close());
    confirm.addEventListener("click", () => dialog.close("send"));
    actions.append(back, confirm);
    dialog.append(actions);
    sendCard.append(dialog);
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve(dialog.returnValue === "send");
      }, { once: true });
      dialog.showModal();
    });
  }

  const sendBtn = el("button", "wide", sendLabel);
  // Names this editor, so a double press or a retry sends one agreement.
  const newSendId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  let sendId = newSendId();
  sendBtn.type = "button";
  sendBtn.addEventListener("click", async () => {
    sendErr.hidden = true;
    state.editingFillIdx = -1;
    const problem = readinessProblem();
    if (problem) {
      sendErr.textContent = problem;
      sendErr.hidden = false;
      if (self && !state.signers[0].name.trim()) headCard.querySelector('[data-role="name"]').focus();
      return;
    }
    if (isReviseMode && !state.revisionNote.trim()) {
      sendErr.textContent = "Describe what changed in a short line so the signer knows.";
      sendErr.hidden = false;
      revNoteField?.querySelector("input")?.focus();
      return;
    }
    const cc = parseCc(state.ccText);
    for (const entry of cc) {
      if (entry.email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(entry.email)) {
        sendErr.textContent = `Check the CC email address "${entry.email}".`;
        sendErr.hidden = false;
        return;
      }
    }
    let expiresAt = "";
    if (!expiryInput.validity.valid) return showExpiryError();
    if (state.expiresLocal) {
      const parsed = new Date(state.expiresLocal);
      if (!Number.isFinite(parsed.getTime()) || parsed.getTime() < Date.now()) return showExpiryError();
      expiresAt = parsed.toISOString();
    }
    if (pdfBusy()) {
      sendErr.textContent = "Wait for the PDF to finish updating.";
      sendErr.hidden = false;
      return;
    }
    let converted;
    if (nativeMode) {
      try {
        converted = approval.read();
      } catch (error) {
        sendErr.textContent = error.message;
        sendErr.hidden = false;
        return;
      }
    } else if (!self && !(await reviewRecipients(cc))) return;
    sendBtn.disabled = true;
    sendBtn.textContent = self || nativeMode ? "Preparing review…" : sendingLabel;
    try {
      const cleanFills = state.fills
        .filter((f) => f.kind === "check" || (f.kind === "text" && f.text.trim().length > 0))
        .map((f) => boxAsStored(f, pages))
        .map((f) =>
          f.kind === "check"
            ? { kind: "check", page: f.page, x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h) }
            : { kind: "text", text: f.text.trim(), page: f.page, x: Math.round(f.x), y: Math.round(f.y), w: Math.round(f.w), h: Math.round(f.h) },
        );
      const cleanPlaces = state.places.map((one) => {
        const p = boxAsStored(one, pages);
        const out = {
          signer: p.signer,
          kind: p.kind,
          page: p.page,
          x: Math.round(p.x),
          y: Math.round(p.y),
          w: Math.round(p.w),
          h: Math.round(p.h),
        };
        if (p.id) out.id = p.id;
        if (typeof p.label === "string" && p.label.trim()) out.label = p.label.trim().slice(0, 120);
        if (p.required) out.required = true;
        return out;
      });
      const endpoint = self ? "/business/upload/self" : nativeMode ? "/business/upload/approval" : isReviseMode ? `/business/upload/${seed.mode}/${encodeURIComponent(seed.docId)}` : "/business/upload/send";
      const file = { pdf: state.pdf, formName: state.formName, title: state.title.trim() || state.formName };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(self ? {
          ...file, proof: uploaded.proof, name: state.signers[0].name.trim(), places: cleanPlaces, fills: cleanFills,
        } : {
          ...file,
          fromName: state.fromName.trim(),
          fromEmail: state.fromEmail.trim(),
          note: state.note.trim(),
          signers: state.signers.map((s, i) => ({
            id: s.id,
            name: s.name.trim(),
            email: s.email.trim(),
            ...(state.ordered ? { order: s.order || i + 1 } : {}),
          })),
          ...(cc.length ? { cc } : {}),
          ...(expiresAt ? { expiresAt } : {}),
          ...(nativeMode ? { ...converted, proof: uploaded.proof } : { places: cleanPlaces, fills: cleanFills }),
          ...(isReviseMode ? { revisionNote: state.revisionNote.trim(), baseRev: seed.baseRev } : nativeMode ? {} : { sendId }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || (self && (!data.ok || !data.docId || !data.url))) {
        sendBtn.disabled = false;
        sendBtn.textContent = nativeMode ? "Review YesDoc" : sendLabel;
        if (data.code === "send_changed") sendId = newSendId();
        if (data.field === "expiresAt") return showExpiryError();
        if (nativeMode && data.field === "logo" && data.logo) return approval.reviewLogo(data.logo);
        const msg = Array.isArray(data.error) ? data.error.join(" ") : data.error;
        sendErr.textContent = msg || (self ? "Couldn’t prepare this PDF for signing. Check the details and try again." : "Could not send this form. Check the details and try again.");
        sendErr.hidden = false;
        return;
      }
      location.assign(data.url || `/business/d/${data.docId}`);
    } catch {
      sendErr.textContent = "Couldn't reach YesDoc. Check your connection and try again.";
      sendErr.hidden = false;
      sendBtn.disabled = false;
      sendBtn.textContent = nativeMode ? "Review YesDoc" : sendLabel;
    }
  });
  if (revNoteField) sendCard.append(revNoteField);
  sendCard.append(statusMsg, sendErr, sendBtn);
  side.append(sendCard);

  // AI handoff fallback tucked cleanly below.
  const aiDetails = el("details", "fe-ai-handoff");
  aiDetails.append(el("summary", "", "Or hand this form to your AI"));
  const aiArea = Object.assign(el("textarea", "copy"), { readOnly: true, rows: 3 });
  const syncAiPrompt = () => {
    aiArea.value = `I uploaded the form "${state.fileName}" to yesdoc. Its form id is ${state.pdf}. Read it with upload_form and propose it for signing.`;
  };
  syncAiPrompt();
  aiArea.addEventListener("focus", () => aiArea.select());
  const aiCopy = el("button", "quiet small", "Copy prompt");
  aiCopy.type = "button";
  let copyTimer = 0;
  aiCopy.addEventListener("click", async () => {
    clearTimeout(copyTimer);
    try {
      await navigator.clipboard.writeText(aiArea.value);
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
  if (!self) side.append(aiDetails);

  // ── Right panel: brush toolbar + saved-layout bar + quick actions + PDF pages canvas ──
  const toolbar = el("div", "fe-toolbar");
  const brushPeople = el("div", "fe-chips");
  const toolsRow = el("div", "fe-tools-row");
  const brushKinds = el("div", "fe-kinds");
  const kindBtns = [];
  for (const k of self ? ["signature", "initials", "date", "name"] : Object.keys(SIGNER_KINDS)) {
    const b = el("button", "fe-kind", SIGNER_KINDS[k]);
    b.type = "button";
    if (k === "text") b.title = "Place a text field the signer fills in before signing (e.g. lawyer name, forwarding address)";
    else if (k === "check") b.title = "Place a checkbox the signer ticks before signing";
    else if (k === "date") b.title = "Today's date fills in when you sign. You do not type it.";
    b.addEventListener("click", () => {
      state.brush.kind = k;
      state.preview = false;
      refresh();
    });
    kindBtns.push([b, k]);
    brushKinds.append(b);
  }
  brushKinds.append(el("span", "fe-sep"));
  for (const k of ["fill_text", "fill_check"]) {
    const b = el("button", "fe-kind fill-tool", FILL_KINDS[k]);
    b.type = "button";
    b.title = k === "fill_text" ? "Type text directly onto the PDF" : "Place a checkmark on the PDF";
    b.addEventListener("click", () => {
      state.brush.kind = k;
      state.preview = false;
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

  const previewBtn = el("button", "fe-tool-btn", "Preview");
  previewBtn.type = "button";
  previewBtn.title = self ? "See your selected spots. This preview is not signed yet." : "Preview the form as signers will see it. This preview is not signed yet.";
  previewBtn.addEventListener("click", () => {
    state.preview = !state.preview;
    state.selected = null;
    state.editingFillIdx = -1;
    refresh();
  });

  const undoBtn = el("button", "fe-tool-btn", "Undo");
  undoBtn.type = "button";
  undoBtn.title = "Undo last change (Ctrl/Cmd+Z)";
  undoBtn.addEventListener("click", () => undo());

  const clearBtn = el("button", "fe-tool-btn", "Clear");
  clearBtn.type = "button";
  clearBtn.addEventListener("click", () => {
    if (!state.places.length && !state.fills.length) return;
    snapshot();
    state.places = [];
    state.fills = [];
    state.selected = null;
    state.editingFillIdx = -1;
    refresh();
  });
  if (!self) actionsBar.append(repeatInitBtn);
  actionsBar.append(previewBtn, undoBtn, clearBtn);

  const savedBar = el("div", "fe-saved-bar");
  savedBar.hidden = true;

  const spotInspector = el("div", "fe-spot-inspector");
  spotInspector.hidden = true;
  const spotLabelTitle = el("span", "fe-insp-title", "Selected client field:");
  const spotLabelIn = Object.assign(el("input", "fe-insp-input"), {
    type: "text",
    maxLength: 120,
    placeholder: "Field label (e.g. Lawyer name, Septic system)",
  });
  spotLabelIn.setAttribute("aria-label", "Selected client field label");
  spotLabelIn.addEventListener("input", () => {
    const sel = selectedItem();
    if (!sel || sel.type !== "place") return;
    sel.item.label = spotLabelIn.value;
    refreshPlaceLabels();
  });
  const spotReqWrap = el("label", "fe-insp-req");
  const spotReqIn = Object.assign(document.createElement("input"), { type: "checkbox" });
  spotReqIn.addEventListener("change", () => {
    const sel = selectedItem();
    if (!sel || sel.type !== "place") return;
    sel.item.required = spotReqIn.checked;
    refreshPlaceLabels();
  });
  spotReqWrap.append(spotReqIn, el("span", "", "Required"));
  spotInspector.append(spotLabelTitle, spotLabelIn, spotReqWrap);

  toolsRow.append(brushKinds, actionsBar);
  const tip = el(
    "p",
    "fe-tip",
    self ? "Tap a suggested spot or choose a tool and tap the page. Date spots fill with today's date when you sign." :
      "Click a page to place, drag to move, drag the corner to resize, or select a box to nudge with arrow keys (⌘/Ctrl+D to duplicate). Date spots fill with today's date when the signer signs.",
  );
  if (self) toolbar.append(toolsRow, tip);
  else toolbar.append(brushPeople, toolsRow, spotInspector, savedBar, tip);
  main.append(toolbar);

  const previewNote = el("p", "fe-preview-note", "Not signed yet");
  previewNote.hidden = true;
  previewNote.setAttribute("role", "status");
  // In the bar that stays in view, so the page never passes for the signed copy however far down it is read.
  toolbar.append(previewNote);

  const pagesWrap = el("div", "fe-pages");
  main.append(pagesWrap);

  // Quietly load saved layouts from previously sent forms so freshly filled board PDFs can reuse spots in 1 click.
  if (!self) fetch("/business/upload/layouts.json")
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const all = Array.isArray(data?.layouts) ? data.layouts : [];
      const compat = all.filter((l) => l.maxPage <= pages.length && Array.isArray(l.places) && l.places.length > 0);
      if (!compat.length) return;
      const curWords = titleWords(state.formName);
      compat.sort((a, b) => {
        const score = (l) => {
          let s = 0;
          for (const w of titleWords(l.name)) if (curWords.has(w)) s += 3;
          if (l.maxPage === pages.length) s += 1;
          return s;
        };
        return score(b) - score(a);
      });
      savedBar.textContent = "";
      savedBar.append(el("span", "", "Reuse spots from a previous form:"));
      let pickedIdx = 0;
      if (compat.length === 1) {
        savedBar.append(el("strong", "", `${compat[0].name} (${compat[0].places.length} spots)`));
      } else {
        const sel = document.createElement("select");
        sel.setAttribute("aria-label", "Choose a previous form layout");
        compat.forEach((l, i) => {
          const opt = document.createElement("option");
          opt.value = String(i);
          opt.textContent = `${l.name} (${l.places.length} spots · ${l.signerCount} ${l.signerCount === 1 ? "signer" : "signers"})`;
          sel.append(opt);
        });
        sel.addEventListener("change", () => {
          pickedIdx = Number(sel.value) || 0;
        });
        savedBar.append(sel);
      }
      const applyBtn = el("button", "fe-tool-btn", "Apply saved layout");
      const layoutMessage = el("p", "notice error");
      layoutMessage.setAttribute("role", "alert");
      layoutMessage.hidden = true;
      applyBtn.type = "button";
      applyBtn.addEventListener("click", async () => {
        const chosen = compat[pickedIdx];
        if (!chosen || state.reordered || pdfBusy()) return;
        layoutBusy = true;
        applyBtn.disabled = true;
        applyBtn.setAttribute("aria-busy", "true");
        layoutMessage.hidden = true;
        try {
          // Read just the chosen layout. Loading every earlier PDF when
          // opening the editor is expensive and the user may edit pages.
          const response = await fetch(`/business/upload/doc/${encodeURIComponent(chosen.id)}?mode=from`);
          if (!response.ok) throw new Error("Could not load that layout. Choose another form.");
          const source = await response.json();
          if (source.mode !== "from" || source.pdf || !source.places?.length) throw new Error("Refresh to load the latest layout.");
          requireMatchingPages(source.pages, pages.map(swapSides));
          snapshot();
          while (state.signers.length < source.signers.length) state.signers.push(makeSigner());
          const ids = new Map(source.signers.map((person, i) => [person.id, state.signers[i].id]));
          state.places = boxesAsRead(source.places, pages).map((p) => ({ ...p, signer: ids.get(p.signer) }));
          state.selected = null;
          renderSigners();
          refresh();
        } catch (problem) {
          layoutMessage.textContent = problem instanceof Error ? problem.message : "Could not apply this layout.";
          layoutMessage.hidden = false;
        } finally {
          layoutBusy = false;
          applyBtn.disabled = false;
          applyBtn.removeAttribute("aria-busy");
        }
      });
      savedBar.append(applyBtn, layoutMessage);
      savedBar.hidden = state.reordered;
    })
    .catch(() => {});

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

  function offerApproval(panel) {
    const choices = el("div", "fe-modes-row");
    const pdf = el("button", "quiet small", "Sign this PDF");
    const native = el("button", "quiet small", "Create a YesDoc");
    const explanation = el("p", "hint");
    pdf.type = native.type = "button";
    choices.append(pdf, native);
    modes.append(choices, explanation);
    modes.hidden = false;
    detailsCard.after(panel);
    function choose(next) {
      if (pdfBusy() || sendBtn.disabled || state.pdf !== uploaded.pdf) return;
      nativeMode = next;
      pdf.setAttribute("aria-pressed", String(!next));
      native.setAttribute("aria-pressed", String(next));
      explanation.textContent = next
        ? "Create a new agreement for approval. Only the details below carry over. Check the terms before sending."
        : "Keep the original pages and place signatures on them.";
      layout.classList.toggle("fe-native", next);
      panel.hidden = !next;
      fileActions.hidden = toolbar.hidden = aiDetails.hidden = next;
      pagesWrap.inert = next;
      sendErr.hidden = true;
      sendBtn.textContent = next ? "Review YesDoc" : sendLabel;
      if (next) state.openPages[1] = true;
      refresh();
    }
    pdf.addEventListener("click", () => choose(false));
    native.addEventListener("click", () => choose(true));
    choose(false);
  }

  // Use the same page as the visible preview. A slow preview must never undo
  // typing or change the recipient during review, swap, or a new upload.
  async function suggestDetails() {
    const changed = new Set();
    const watch = (event) => changed.add(event.target);
    layout.addEventListener("input", watch);
    try {
      const [{ pdfDetails }, doc] = await Promise.all([import("./pdf-details.js"), loadPdf()]);
      const page = await doc.getPage(1);
      if (page.rotate) return;
      const { items } = await page.getTextContent();
      if (!layout.isConnected || state.pdf !== uploaded.pdf || pdfBusy() || sendBtn.disabled || layout.querySelector("dialog")) return;
      const { title, from, contact, noText } = pdfDetails(items, page.view);
      if (!seed && uploaded.proof && doc.numPages === 1) {
        import("./pdf-approval.js").then(({ approvalEditor }) => {
          if (!layout.isConnected || state.pdf !== uploaded.pdf || pdfBusy() || sendBtn.disabled || layout.querySelector("dialog")) return;
          approval = approvalEditor(el, items, page.view, contact);
          offerApproval(approval.panel);
        }).catch(() => {}); // The original PDF stays usable if conversion is unavailable.
      }
      if (noText) {
        readStatus.textContent = "No readable text on page 1. Enter the details below or try a PDF with selectable text.";
        return;
      }
      const filled = [];
      const fill = (field, value, label) => {
        const input = field.querySelector("input");
        if (!value || changed.has(input) || input === document.activeElement || input.value === value) return;
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        filled.push(label);
      };
      fill(titleField, title, "title");
      if (!state.fromName) fill(businessField, from, "business name");
      if (filled.length) readStatus.textContent = "Check the " + filled.join(" and ") + " from page 1.";

      const person = state.signers[0];
      if (!contact || state.signers.length !== 1 || person !== initialSigners[0] || person.name || person.email ||
          signersList.contains(document.activeElement) || [...changed].some(node => signersList.contains(node))) return;
      const email = contact.email && contact.email.toLowerCase() !== defaultEmail.toLowerCase() ? contact.email : "";
      suggestion.hidden = false;
      if (contact.organization) {
        suggestion.append(el("strong", "", "Who signs for " + contact.name + "?"));
        signersList.addEventListener("input", dismissContact, { once: true });
        return;
      }
      const use = el("button", "small", "Use as signer");
      const other = el("button", "link small", "Someone else");
      use.type = other.type = "button";
      const choices = el("div", "fe-contact-actions");
      choices.append(use, other);
      suggestion.append(el("small", "", contact.source + " · Page 1"), el("strong", "", contact.name));
      if (email) suggestion.append(el("span", "", email));
      suggestion.append(choices);
      signersList.hidden = true;
      other.addEventListener("click", () => {
        dismissContact();
        signersList.querySelector('input[data-role="name"]')?.focus();
      });
      use.addEventListener("click", () => {
        if (pdfBusy() || state.pdf !== uploaded.pdf || person.name || person.email || state.signers.length !== 1) return;
        person.name = contact.name;
        person.email = email;
        dismissContact();
        renderSigners();
        refresh();
        if (!email) signersList.querySelector('input[type=email]')?.focus();
        else signersList.querySelector(".fe-signer-pick")?.focus({ preventScroll: true });
      });
    } catch {
      // The original editable fields remain usable without the text layer.
    } finally {
      layout.removeEventListener("input", watch);
    }
  }

  function renderPageCanvas(sheetObj) {
    if (sheetObj.drawn) return;
    sheetObj.drawn = true;
    loadPdf()
      .then(async (doc) => {
        const page = await doc.getPage(sheetObj.pg.page);
        const width = Math.max(sheetObj.node.clientWidth || 640, 320);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const rotation = sheetObj.pg.rotate || 0;
        const ref = page.getViewport({ scale: 1, rotation });
        const view = page.getViewport({ rotation, scale: Math.min(width * dpr / ref.width, 4096 / ref.height) });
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
        if (self) {
          if (blank) blank.textContent = "Page preview unavailable. Reopen the PDF to try again.";
          sendErr.hidden = false;
          sendErr.textContent = "We couldn’t display the PDF. Reopen it before signing.";
          sendBtn.disabled = true;
          return;
        }
        if (blank) blank.textContent = "Page preview unavailable — spots still apply to the PDF.";
      });
  }

  let pageBusy = false;
  let layoutBusy = false;
  function pdfBusy() {
    return pageBusy || layoutBusy || swapKeepBtn.disabled || addPdfBtn.disabled;
  }
  async function applyPageOrder(pageOrder) {
    if (pdfBusy() || !pageOrder.length) return;
    pageBusy = true;
    addPdfErr.hidden = true;
    try {
      const response = await fetch("/business/upload/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pdf: state.pdf, pages: pageOrder }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not update pages.");
      snapshot();
      if (pageOrder.some((num, i) => i > 0 && pageOrder[i - 1] > num)) state.reordered = true;
      const remap = new Map();
      pageOrder.forEach((oldPage, idx) => remap.set(oldPage, idx + 1));
      state.places = state.places
        .filter((p) => remap.has(p.page))
        .map((p) => ({ ...p, page: remap.get(p.page) }));
      state.fills = state.fills
        .filter((f) => remap.has(f.page))
        .map((f) => ({ ...f, page: remap.get(f.page) }));
      state.openPages = {};
      state.selected = null;
      state.editingFillIdx = -1;
      state.pdf = data.pdf;
      state.pdfUrl = data.pdfUrl || `/form/${data.pdf}.pdf`;
      pages = pagesAsRead(data.pages);
      spots = boxesAsRead(data.spots, pages);
      realSpots = spots.filter((s) => !s.suggested);
      pdfPromise = null;
      rebuildSheets();
      syncFileMeta();
      syncAiPrompt();
      refresh();
    } catch (problem) {
      addPdfErr.textContent = problem instanceof Error ? problem.message : "Could not update pages.";
      addPdfErr.hidden = false;
    } finally {
      pageBusy = false;
    }
  }

  function rebuildSheets() {
    pagesWrap.textContent = "";
    state.sheets = {};
    pages.forEach((pg, pageIdx) => {
      const wrap = el("div", "fe-page");
      const head = el("div", "fe-pagehead");
      const bar = el("button", "fe-pagebar");
      bar.type = "button";
      head.append(bar);
      if (!self && pages.length > 1) {
        const ops = el("div", "fe-page-ops");
        const upBtn = el("button", "fe-page-op", "↑");
        upBtn.type = "button";
        upBtn.title = "Move page up";
        upBtn.setAttribute("aria-label", `Move page ${pg.page} up`);
        upBtn.disabled = pageIdx === 0;
        upBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const order = pages.map((one) => one.page);
          [order[pageIdx - 1], order[pageIdx]] = [order[pageIdx], order[pageIdx - 1]];
          applyPageOrder(order);
        });
        const downBtn = el("button", "fe-page-op", "↓");
        downBtn.type = "button";
        downBtn.title = "Move page down";
        downBtn.setAttribute("aria-label", `Move page ${pg.page} down`);
        downBtn.disabled = pageIdx === pages.length - 1;
        downBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const order = pages.map((one) => one.page);
          [order[pageIdx], order[pageIdx + 1]] = [order[pageIdx + 1], order[pageIdx]];
          applyPageOrder(order);
        });
        const delBtn = el("button", "fe-page-op del", "Remove");
        delBtn.type = "button";
        delBtn.title = "Remove this page from the PDF packet (Undo restores it)";
        delBtn.setAttribute("aria-label", `Remove page ${pg.page}`);
        delBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          const order = pages.map((one) => one.page).filter((n) => n !== pg.page);
          applyPageOrder(order);
        });
        ops.append(upBtn, downBtn, delBtn);
        head.append(ops);
      }
      const sheet = el("div", "fe-sheet");
      const blank = el("div", "fe-blank");
      blank.style.aspectRatio = `${pg.width} / ${pg.height}`;
      sheet.append(blank);
      wrap.append(head, sheet);
      pagesWrap.append(wrap);
      const sheetObj = { node: sheet, wrap, bar, pg, drawn: false };
      state.sheets[pg.page] = sheetObj;

      bar.addEventListener("click", () => {
        state.openPages[pg.page] = wrap.classList.contains("shut");
        refresh();
      });

      sheet.addEventListener("click", (event) => {
        if (state.preview || (self && !sheet.querySelector("canvas"))) return;
        if (event.target !== sheet && event.target.tagName !== "CANVAS" && !event.target.classList.contains("fe-blank")) return;
        const r = sheet.getBoundingClientRect();
        const [bw, bh] = SIZES[state.brush.kind];
        const rawX = ((event.clientX - r.left) / r.width) * pg.width - bw / 2;
        const rawY = (1 - (event.clientY - r.top) / r.height) * pg.height - bh / 2;
        const x = Math.max(0, Math.min(Math.round(pg.width - bw), Math.round(rawX)));
        const y = Math.max(0, Math.min(Math.round(pg.height - bh), Math.round(rawY)));
        snapshot();
        if (state.brush.kind === "fill_text") {
          state.fills.push({ kind: "text", text: "", page: pg.page, x, y, w: bw, h: bh });
          const idx = state.fills.length - 1;
          state.selected = { type: "fill", idx };
          state.editingFillIdx = idx;
        } else if (state.brush.kind === "fill_check") {
          state.fills.push({ kind: "check", page: pg.page, x, y, w: bw, h: bh });
          state.selected = { type: "fill", idx: state.fills.length - 1 };
          state.editingFillIdx = -1;
        } else {
          const isField = state.brush.kind === "text" || state.brush.kind === "check";
          state.places.push({
            signer: state.brush.signer,
            kind: state.brush.kind,
            ...(isField ? { id: nextFieldId() } : {}),
            page: pg.page,
            x,
            y,
            w: bw,
            h: bh,
          });
          state.selected = { type: "place", idx: state.places.length - 1 };
          state.editingFillIdx = -1;
        }
        refresh();
      });
    });
  }
  rebuildSheets();

  function renderSigners() {
    if (state.signers.length !== 1) dismissContact();
    orderToggleWrap.hidden = state.signers.length < 2;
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
        if (state.brush.kind.startsWith("fill_")) state.brush.kind = "signature";
        renderSigners();
        refresh();
      });
      top.append(pickBtn);
      if (state.ordered && state.signers.length > 1) {
        const stepSel = el("select", "fe-signer-order");
        stepSel.setAttribute("aria-label", `Signing step for Signer ${idx + 1}`);
        for (let step = 1; step <= state.signers.length; step += 1) {
          const opt = document.createElement("option");
          opt.value = String(step);
          opt.textContent = `Step ${step}`;
          if ((s.order || idx + 1) === step) opt.selected = true;
          stepSel.append(opt);
        }
        stepSel.addEventListener("change", () => {
          s.order = Number(stepSel.value) || 1;
        });
        top.append(stepSel);
      }
      const countBadge = el("span", "fe-signer-count", "");
      countBadge.dataset.countFor = s.id;
      top.append(countBadge);
      if (state.signers.length > 1) {
        const del = el("button", "link fe-signer-del", "Remove");
        del.type = "button";
        del.addEventListener("click", () => {
          snapshot();
          state.signers = state.signers.filter((one) => one.id !== s.id);
          state.places = state.places.filter((p) => p.signer !== s.id);
          if (state.brush.signer === s.id) state.brush.signer = state.signers[0].id;
          state.selected = null;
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
    const cantPrint = nativeMode ? "" : unprintableFill();
    if (cantPrint) return cantPrint;
    if (self) {
      if (!state.signers[0].name.trim()) return "Enter your full name.";
      if (!state.places.some(p => p.kind === "signature")) return "Choose where your signature goes on the PDF.";
      if (state.places.some(p => !state.sheets[p.page].node.querySelector("canvas"))) return "Wait for the page preview to load.";
      return "";
    }
    if (nativeMode && !state.fromName.trim()) return "Enter your business name.";
    if (signersList.hidden) return "Choose who should sign this agreement.";
    if (state.fromEmail.trim().length > 254) return "Use a sender email address of up to 254 characters.";
    if (state.fromEmail.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(state.fromEmail.trim())) return "Enter a valid sender email or leave it blank.";
    if (!state.signers.length) return "Add at least one signer.";
    for (let i = 0; i < state.signers.length; i += 1) {
      const s = state.signers[i];
      const who = labelOf(s, i);
      if (!s.name.trim()) return `Enter a name for ${who}.`;
      if (s.email.trim().length > 254) return `Use an email address of up to 254 characters for ${who}.`;
      if (!s.email.trim() || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email.trim())) return `Enter a valid email address for ${who}.`;
      if (!nativeMode && !state.places.some((p) => p.signer === s.id && p.kind === "signature")) return `Place at least one signature spot for ${who}.`;
    }
    return "";
  }

  function refreshToolbarAndStatus() {
    savedBar.hidden = state.reordered || !savedBar.childElementCount;
    autoBtn.hidden = nativeMode || !realSpots.length || (state.signers.length === 1 && realSpots.every(covered));
    brushPeople.textContent = "";
    if (!self) state.signers.forEach((s, idx) => {
      const mine = state.places.filter((p) => p.signer === s.id);
      const hasSig = mine.some((p) => p.kind === "signature");
      const chip = el("button", `fe-chip${s.id === state.brush.signer && !state.brush.kind.startsWith("fill_") ? " on" : ""}${hasSig ? "" : " lacking"}`);
      chip.type = "button";
      chip.style.setProperty("--ink", colorOf(s.id));
      chip.append(el("span", "signer-dot"), el("span", "", labelOf(s, idx)), el("span", "fe-chip-n", String(mine.length)));
      chip.addEventListener("click", () => {
        state.brush.signer = s.id;
        if (state.brush.kind.startsWith("fill_")) state.brush.kind = "signature";
        state.preview = false;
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

    for (const [b, k] of kindBtns) {
      const active = !state.preview && k === state.brush.kind;
      b.classList.toggle("on", active);
      b.setAttribute("aria-pressed", String(active));
    }

    undoBtn.disabled = state.history.length === 0;
    clearBtn.disabled = state.places.length === 0 && state.fills.length === 0;
    previewBtn.classList.toggle("on", state.preview);
    previewBtn.textContent = state.preview ? "Exit preview" : "Preview";
    previewNote.hidden = !state.preview;
    main.classList.toggle("fe-preview", state.preview);

    repeatInitBtn.hidden = pages.length < 2;
    if (pages.length >= 2) {
      const initPages = new Set(state.places.filter((p) => p.signer === state.brush.signer && p.kind === "initials").map((p) => p.page));
      const allCovered = pages.every((pg) => initPages.has(pg.page));
      repeatInitBtn.disabled = allCovered;
      repeatInitBtn.textContent = allCovered ? "Initials on every page ✓" : "Initials on every page";
    }

    const sel = !state.preview ? selectedItem() : null;
    const isClientField = sel && sel.type === "place" && (sel.item.kind === "text" || sel.item.kind === "check");
    spotInspector.hidden = !isClientField;
    if (isClientField) {
      const who = signerOf(sel.item.signer);
      spotLabelTitle.textContent = `${who ? labelOf(who) : sel.item.signer} · ${sel.item.kind === "check" ? "Checkbox" : "Text"}:`;
      if (document.activeElement !== spotLabelIn) spotLabelIn.value = sel.item.label || "";
      spotReqIn.checked = Boolean(sel.item.required);
    }

    const fillCount = state.fills.filter((f) => f.kind === "check" || f.text.trim()).length;
    const fillBit = fillCount ? ` · ${fillCount} filled ${fillCount === 1 ? "field" : "fields"}` : "";
    const missing = state.signers.filter((s) => !state.places.some((p) => p.signer === s.id && p.kind === "signature"));
    const unassigned = realSpots.filter((s) => !covered(s));
    const cantPrint = nativeMode ? "" : unprintableFill();
    if (cantPrint) {
      statusMsg.textContent = cantPrint;
      statusMsg.className = "fe-status warn";
    } else if (self) {
      statusMsg.textContent = missing.length
        ? "Tap a signature line or place your own spot."
        : "You’ll review your selected spots before signing.";
      statusMsg.className = "fe-status";
    } else if (nativeMode) {
      statusMsg.textContent = "Review the agreement and recipients before sending. The original PDF stays out of the new agreement.";
      statusMsg.className = "fe-status";
    } else if (missing.length) {
      statusMsg.textContent = `${missing.map((s) => labelOf(s)).join(" and ")} ${missing.length === 1 ? "needs" : "need"} a signature spot.`;
      statusMsg.className = "fe-status warn";
    } else if (unassigned.length) {
      statusMsg.textContent = `${unassigned.length} unassigned ${unassigned.length === 1 ? "spot" : "spots"}. Assign them or confirm they can stay blank when you review.`;
      statusMsg.className = "fe-status warn";
    } else {
      const pageCount = new Set(state.places.map((p) => p.page)).size;
      statusMsg.textContent = `Check who signs where · ${state.places.length} ${state.places.length === 1 ? "spot" : "spots"}${fillBit} across ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`;
      statusMsg.className = "fe-status ok";
    }
  }

  /** Today as the signed PDF prints it: "Dec 22, 2026". */
  function todayDateLabel() {
    return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "short", day: "numeric" }).format(new Date());
  }

  function placeCaption(p, name) {
    if (p.kind === "initials") return initialsOf(name);
    if (p.kind === "date") return todayDateLabel();
    if (p.kind === "check") return p.required ? "☑*" : "☐";
    if (p.kind === "text") {
      const base = (p.label || "").trim() || `${name} text`;
      return p.required ? `${base} *` : base;
    }
    return name;
  }

  function refreshPlaceLabels() {
    pagesWrap.querySelectorAll(".fe-place.placed").forEach((node) => {
      const idx = Number(node.dataset.placeIdx);
      const p = state.places[idx];
      if (!p) return;
      const who = signerOf(p.signer);
      const name = who ? labelOf(who) : p.signer;
      const span = node.querySelector(".fe-place-text");
      if (span) span.textContent = placeCaption(p, name);
      const extra = p.label?.trim() ? ` (${p.label.trim()})` : "";
      node.title = p.kind === "date"
        ? `Today's date (${todayDateLabel()}). This fills in when you sign.`
        : `${name}: ${SIGNER_KINDS[p.kind]}${extra}${p.required ? " · required" : ""} (drag to move, corner to resize)`;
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

  // The PDF is printed in Helvetica from 10.5 points down to 7.5, on as many
  // lines as the box holds. Draw typed text the same way, so what is seen here
  // is what prints, and never a line cut off with dots.
  const ruler = document.createElement("canvas").getContext("2d");
  ruler.font = "100px Helvetica, Arial, sans-serif";
  /** The first character the PDF's own font has no shape for. It prints Latin letters, as Windows-1252 lists them. */
  function unprintable(text) {
    return [...text.normalize("NFC")].find((char) => !/[\n\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/u.test(char));
  }
  /** Says beside a typed box that the PDF can't show a character in it. */
  function sayWrong(node, fill) {
    node.querySelector(".fe-fill-wrong")?.remove();
    const char = unprintable(fill.text);
    if (char) node.append(Object.assign(el("span", "fe-fill-wrong", `Can’t print “${char}” in a PDF. Use Latin letters.`), { role: "alert" }));
  }
  /** What to say about typed text the PDF can't show, if any. */
  function unprintableFill() {
    for (const f of state.fills) {
      const char = f.kind === "text" && unprintable(f.text.trim());
      if (char) return `This PDF can’t print “${char}” (page ${f.page}). Use Latin letters, numbers and common symbols.`;
    }
    return "";
  }
  function layoutText(text, box) {
    if (unprintable(text)) return undefined;
    const width = (words) => [...words].reduce((sum, char) => sum + ruler.measureText(char).width / 100, 0);
    sizes: for (let size = 10.5; size >= 7.5; size -= 0.5) {
      const room = (box.w - 4) / size;
      const lines = [];
      for (const paragraph of text.split("\n")) {
        let line = "";
        for (const word of paragraph.split(" ")) {
          if (width(word) > room) continue sizes;
          const longer = line ? `${line} ${word}` : word;
          if (line && width(longer) > room) {
            lines.push(line);
            line = word;
          } else line = longer;
        }
        lines.push(line);
      }
      if (lines.length * size * 1.25 <= box.h) return { size, lines };
    }
    return undefined;
  }
  /** Makes room for typed text: wider first, up to the edge of the page, then deeper. */
  function growToFit(fill, pg) {
    if (fill.kind !== "text" || !fill.text.trim() || unprintable(fill.text)) return;
    const text = fill.text.trim();
    while (!layoutText(text, fill) && fill.x + fill.w < pg.width - 12) fill.w = Math.min(Math.round(pg.width - 12 - fill.x), fill.w + 10);
    while (!layoutText(text, fill) && fill.y > 12 && fill.h < 200) {
      fill.y -= 1;
      fill.h += 1;
    }
  }

  function attachBoxInteractions({ node, box, sheetObj, rm, type, idx, minW = 18, minH = 12, onSimpleClick }) {
    const handle = el("span", "fe-place-resize");
    handle.title = "Drag to resize";
    handle.addEventListener("pointerdown", (event) => {
      if (state.preview || event.button !== 0) return;
      event.stopPropagation();
      state.selected = { type, idx };
      const rect = sheetObj.node.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const origW = box.w;
      const origY = box.y;
      const origTop = box.y + box.h;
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
        const dxPt = (dxPx / rect.width) * sheetObj.pg.width;
        const dyPt = (dyPx / rect.height) * sheetObj.pg.height;
        box.w = Math.max(minW, Math.min(Math.round(sheetObj.pg.width - box.x), Math.round(origW + dxPt)));
        const newY = Math.max(0, Math.min(origTop - minH, Math.round(origY - dyPt)));
        box.y = newY;
        box.h = Math.max(minH, origTop - newY);
        node.style.width = `${(box.w / sheetObj.pg.width) * 100}%`;
        node.style.bottom = `${(box.y / sheetObj.pg.height) * 100}%`;
        node.style.height = `${Math.max((box.h / sheetObj.pg.height) * 100, 1.8)}%`;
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

    node.addEventListener("pointerdown", (event) => {
      if (state.preview || event.button !== 0 || event.target === rm || event.target === handle || event.target.tagName === "INPUT") return;
      event.stopPropagation();
      const rect = sheetObj.node.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const origX = box.x;
      const origY = box.y;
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
        const dxPt = (dxPx / rect.width) * sheetObj.pg.width;
        const dyPt = -(dyPx / rect.height) * sheetObj.pg.height;
        box.x = Math.max(0, Math.min(Math.round(sheetObj.pg.width - box.w), Math.round(origX + dxPt)));
        box.y = Math.max(0, Math.min(Math.round(sheetObj.pg.height - box.h), Math.round(origY + dyPt)));
        node.style.left = `${(box.x / sheetObj.pg.width) * 100}%`;
        node.style.bottom = `${(box.y / sheetObj.pg.height) * 100}%`;
      };
      const onUp = () => {
        node.removeEventListener("pointermove", onMove);
        node.removeEventListener("pointerup", onUp);
        node.removeEventListener("pointercancel", onUp);
        node.classList.remove("dragging");
        state.selected = { type, idx };
        if (moved) {
          refresh();
        } else if (onSimpleClick) {
          onSimpleClick();
        } else {
          refresh();
        }
      };
      node.addEventListener("pointermove", onMove);
      node.addEventListener("pointerup", onUp);
      node.addEventListener("pointercancel", onUp);
    });
  }

  let lastFillClick = { idx: -1, at: 0 };
  function refresh() {
    refreshToolbarAndStatus();
    const unassigned = realSpots.filter((s) => !covered(s));

    for (const pg of pages) {
      const s = state.sheets[pg.page];
      if (!s) continue;
      s.node.querySelectorAll(".fe-place").forEach((n) => n.remove());
      const here = state.places.filter((p) => p.page === pg.page).length;
      const fillsHere = state.fills.filter((f) => f.page === pg.page).length;
      const openHere = unassigned.filter((sp) => sp.page === pg.page).length;
      const shut = state.openPages[pg.page] === undefined ? !here && !fillsHere && !openHere && pages.length > 2 && !(self && pg.page === 1) : !state.openPages[pg.page];
      s.wrap.classList.toggle("shut", shut);
      const bits = [`Page ${pg.page}`];
      if (here) bits.push(`${here} ${here === 1 ? "spot" : "spots"}`);
      if (fillsHere) bits.push(`${fillsHere} ${fillsHere === 1 ? "fill" : "fills"}`);
      if (openHere && !state.preview) bits.push(self ? `${openHere} suggested` : `${openHere} unassigned`);
      if (!here && !fillsHere && !openHere) bits.push("no spots");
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
      node.append(el("span", "fe-place-text", SIGNER_KINDS[spot.kind].toLowerCase()));
      node.title = `${spot.label || SIGNER_KINDS[spot.kind]} — click to assign`;
      if (self) {
        node.title = spot.kind === "date"
          ? `Place my date here. Today's date fills in when you sign.${spot.label ? " · " + spot.label : ""}`
          : `Place my ${SIGNER_KINDS[spot.kind].toLowerCase()} here${spot.label ? " · " + spot.label : ""}`;
        node.setAttribute("aria-label", node.title);
      }
      const assign = (event) => {
        if (state.preview || (self && !s.node.querySelector("canvas"))) return;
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
        state.selected = { type: "place", idx: state.places.length - 1 };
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

    // Draw sender pre-filled text & checkmarks.
    state.fills.forEach((f, idx) => {
      const s = state.sheets[f.page];
      if (!s) return;
      const isSelected = !state.preview && state.selected?.type === "fill" && state.selected.idx === idx;
      const isEmptyText = f.kind === "text" && !f.text.trim();
      const node = putBox(s, f, `fill ${f.kind}${isSelected ? " selected" : ""}${isEmptyText ? " empty" : ""}`);
      node.title = f.kind === "check" ? "Checkmark (drag to move, corner to resize)" : `${f.text || "Click or double-click to type"} (drag to move, double-click to edit)`;

      if (f.kind === "check") {
        node.append(el("span", "fe-place-text", "✓"));
      } else if (state.editingFillIdx === idx && !state.preview) {
        const input = Object.assign(el("input", "fe-fill-input"), { type: "text", value: f.text, placeholder: "Type text…" });
        input.setAttribute("aria-label", "Filled text on PDF");
        input.addEventListener("pointerdown", (e) => e.stopPropagation());
        input.addEventListener("click", (e) => e.stopPropagation());
        input.addEventListener("input", () => {
          f.text = input.value;
          refreshToolbarAndStatus();
          sayWrong(node, f);
        });
        const commit = () => {
          if (state.editingFillIdx !== idx) return;
          state.editingFillIdx = -1;
          growToFit(f, s.pg);
          refresh();
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            commit();
          }
        });
        input.addEventListener("blur", commit);
        node.append(input);
        queueMicrotask(() => {
          input.focus();
          input.select();
        });
      } else {
        const words = el("span", "fe-place-text", f.text.trim() || (state.preview ? "" : "Type text…"));
        const laid = f.text.trim() && layoutText(f.text.trim(), f);
        if (laid) {
          words.classList.add("printed");
          words.textContent = laid.lines.join("\n");
          words.style.setProperty("--size", String((laid.size / f.w) * 100));
        } else if (f.text.trim()) {
          node.classList.add("too-long");
          node.title = unprintable(f.text) ? unprintableFill() : "This text doesn’t fit. Make the box larger or shorten the words.";
        }
        node.append(words);
        sayWrong(node, f);
        node.addEventListener("dblclick", (e) => {
          if (state.preview) return;
          e.stopPropagation();
          state.selected = { type: "fill", idx };
          state.editingFillIdx = idx;
          refresh();
        });
      }

      const rm = el("button", "fe-place-x", "×");
      rm.type = "button";
      rm.setAttribute("aria-label", f.kind === "check" ? "Remove checkmark" : "Remove filled text");
      rm.addEventListener("pointerdown", (e) => e.stopPropagation());
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        snapshot();
        state.fills.splice(idx, 1);
        state.selected = null;
        state.editingFillIdx = -1;
        refresh();
      });
      node.append(rm);

      attachBoxInteractions({
        node,
        box: f,
        sheetObj: s,
        rm,
        type: "fill",
        idx,
        minW: f.kind === "check" ? 10 : 28,
        minH: 10,
        onSimpleClick: () => {
          // Each click redraws the box, so the browser never sees two on the same one: count them here.
          const again = lastFillClick.idx === idx && Date.now() - lastFillClick.at < 600;
          lastFillClick = { idx, at: Date.now() };
          if (f.kind === "text" && (!f.text.trim() || again)) {
            state.editingFillIdx = idx;
          }
          refresh();
        },
      });
    });

    // Draw assigned signer places (draggable + resizable + selectable + reassignable + removable).
    state.places.forEach((p, idx) => {
      const s = state.sheets[p.page];
      if (!s) return;
      const who = signerOf(p.signer);
      const name = who ? labelOf(who) : p.signer;
      const isSelected = !state.preview && state.selected?.type === "place" && state.selected.idx === idx;
      const node = putBox(s, p, `placed ${p.kind}${isSelected ? " selected" : ""}`);
      node.dataset.placeIdx = String(idx);
      node.style.setProperty("--ink", colorOf(p.signer));
      const extra = p.label?.trim() ? ` (${p.label.trim()})` : "";
      node.title = p.kind === "date"
        ? `Today's date (${todayDateLabel()}). This fills in when you sign.`
        : `${name}: ${SIGNER_KINDS[p.kind]}${extra}${p.required ? " · required" : ""} (drag to move, corner to resize)`;

      const labelText = placeCaption(p, name);
      node.append(el("span", "fe-place-text", labelText));

      const rm = el("button", "fe-place-x", "×");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove ${name} ${SIGNER_KINDS[p.kind]}`);
      rm.addEventListener("pointerdown", (e) => e.stopPropagation());
      rm.addEventListener("click", (e) => {
        e.stopPropagation();
        snapshot();
        state.places.splice(idx, 1);
        state.selected = null;
        refresh();
      });
      node.append(rm);

      attachBoxInteractions({
        node,
        box: p,
        sheetObj: s,
        rm,
        type: "place",
        idx,
        onSimpleClick: () => {
          if (!state.brush.kind.startsWith("fill_") && p.signer !== state.brush.signer) {
            snapshot();
            p.signer = state.brush.signer;
          }
          refresh();
        },
      });
    });
  }

  if (!self) renderSigners();
  refresh();
  if (!self && !isReviseMode && sourceNames.length === 1) void suggestDetails();
}
