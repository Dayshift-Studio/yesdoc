// The check page. The seal is checked here, in the browser, by
// @yesdoc/verify: the file is never uploaded. Only its SHA-256 is sent, to
// ask whether this install has a record of sealing it.

import { verifyPdf } from "/static/verify/index.js";

const root = document.getElementById("check");
const input = root.querySelector("[data-file]");
const drop = root.querySelector(".drop");
const result = document.getElementById("result");
// A previously downloaded fictional example should still verify locally.
const samples = new Set([
  root.dataset.sampleSha256,
  "1bad691a0a3cbea1a5fd4f4cfff77ba6dcaf1e634e25b1f99e6b2098ab32b4f7",
]);

const SEAL = {
  intact: ["ok", "The seal is intact", "The file matches the sealed copy. Nothing has been changed or added since."],
  appended: ["error", "Something was added after sealing", "The seal itself checks out, but the file has extra content after it. Don't rely on what was added."],
  broken: ["error", "The seal is broken", "This file was changed after it was sealed, or its seal is damaged."],
  unsealed: ["info", "No seal found", "This PDF has no seal. It may be the version shown before signing, or it may come from outside YesDoc."],
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function localTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const node = el("time", { datetime: date.toISOString(), title: date.toUTCString() }, date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }));
  return node;
}

function certificateMessage(fingerprint, recorded) {
  const { certificate, finalCertificate } = root.dataset;
  if (fingerprint === certificate) return finalCertificate === undefined
    ? "The seal uses this site’s current certificate."
    : "The seal uses this site’s current standard certificate.";
  // An empty attribute means the host could not read the second fingerprint.
  if (finalCertificate === "") return "The certificate for completed agreements is temporarily unavailable for comparison.";
  if (finalCertificate && fingerprint === finalCertificate) return "The seal uses this site’s current certificate for completed agreements.";
  return recorded ? "The seal uses an earlier certificate from this site."
    : "The seal uses a different certificate. Check the source of this file with the sender.";
}

// A slower check must never overwrite the result for a more recent file.
let latest = 0;
async function check(file, id = ++latest) {
  result.replaceChildren(el("p", { class: "hint" }, `Checking ${file.name}…`));
  let checked;
  try {
    checked = await verifyPdf(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    if (id !== latest) return;
    result.replaceChildren(el("p", { class: "notice error", role: "alert" }, `This file could not be read as a PDF: ${error.message}`));
    return;
  }
  if (id !== latest) return;
  const [kind, title, meaning] = SEAL[checked.status];
  const seal = checked.signatures.at(-1);
  const out = [
    el("h2", {}, file.name),
    el("p", { class: `notice ${kind}` }, el("strong", {}, `${title}. `), meaning),
  ];
  const problems = checked.signatures.flatMap((signature) => signature.problems);
  if (problems.length) out.push(el("ul", {}, ...problems.map((problem) => el("li", {}, problem))));
  const sample = checked.status === "intact" && samples.has(checked.sha256);
  if (sample) {
    out.push(el("p", {}, "This fictional agreement uses a sample certificate. It has no live signing record."));
  } else {
    result.replaceChildren(...out, el("p", { class: "hint" }, "Looking up signing record…"));
    let host;
    try {
      const response = await fetch(`/check/lookup?sha256=${checked.sha256}`, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(String(response.status));
      host = await response.json();
    } catch {
      host = undefined;
    }
    if (id !== latest) return;
    if (seal?.certificate) {
      out.push(el("p", {}, certificateMessage(seal.certificate.sha256, host?.found)));
      if (seal.signedAt) out.push(el("p", { class: "hint" }, "Time recorded in the seal: ", localTime(seal.signedAt), "."));
    }
    out.push(el("h2", {}, "Signing record"));
    out.push(!host ? el("p", { class: "notice error" }, "The record is unavailable right now. The seal result above was checked locally.")
      : host.found ? el("p", { class: "notice ok" }, el("strong", {}, "YesDoc recorded this exact file. "), `Version ${host.n}, sealed `, localTime(host.sealedAt), ".")
      : el("p", { class: "notice info" }, "No matching file here. It may have been sealed elsewhere, changed since sealing or never sealed."));
  }
  const copy = el("button", { type: "button", class: "link" }, "Copy");
  let reset = 0;
  copy.addEventListener("click", async () => {
    clearTimeout(reset);
    try {
      await navigator.clipboard.writeText(checked.sha256);
      copy.textContent = "Copied";
    } catch {
      copy.textContent = "Copy failed";
    }
    reset = setTimeout(() => (copy.textContent = "Copy"), 1800);
  });
  out.push(el("details", {}, el("summary", {}, "File fingerprint (SHA-256)"), el("code", { class: "hash" }, checked.sha256), " ", copy));
  result.replaceChildren(...out);
}

async function checkSample() {
  const id = ++latest;
  input.value = "";
  result.replaceChildren(el("p", { class: "hint" }, "Opening the sample agreement…"));
  try {
    const response = await fetch(root.querySelector(".checkSample a").href, { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error();
    const file = new File([await response.blob()], "Sample fence agreement.pdf", { type: "application/pdf" });
    if (id === latest) await check(file, id);
  } catch {
    if (id === latest) result.replaceChildren(el("p", { class: "notice error", role: "alert" }, "Couldn’t open the sample. Check your connection and try again."));
  }
}

root.querySelector("[data-verify-sample]")?.addEventListener("click", checkSample);
const url = new URL(location.href);
if (url.searchParams.get("sample") === "1") {
  url.searchParams.delete("sample");
  history.replaceState(history.state, "", url);
  checkSample();
}

input.addEventListener("change", () => {
  const file = input.files[0];
  input.value = "";
  if (file) check(file);
});
for (const name of ["dragenter", "dragover"])
  drop.addEventListener(name, (event) => {
    event.preventDefault();
    drop.classList.add("over");
  });
for (const name of ["dragleave", "drop"]) drop.addEventListener(name, () => drop.classList.remove("over"));
drop.addEventListener("drop", (event) => {
  event.preventDefault();
  const file = event.dataTransfer?.files[0];
  if (file) check(file);
});
