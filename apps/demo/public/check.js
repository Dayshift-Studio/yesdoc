// The check page. The seal is checked here, in the browser, by
// @yesdoc/verify: the file is never uploaded. Only its SHA-256 is sent, to
// ask whether this install has a record of sealing it.

import { verifyPdf } from "/static/verify/index.js";

const root = document.getElementById("check");
const input = root.querySelector("[data-file]");
const drop = root.querySelector(".drop");
const result = document.getElementById("result");

const SEAL = {
  intact: ["ok", "The seal is intact", "This file is byte for byte what was sealed. Nothing was changed or added afterwards."],
  appended: ["error", "Something was added after sealing", "The seal itself checks out, but the file has extra content after it. Don't rely on what was added."],
  broken: ["error", "The seal is broken", "This file was changed after it was sealed, or its seal is damaged."],
  unsealed: ["info", "No seal found", "This PDF has no seal. It may be the version shown before signing, or not a yesdoc file."],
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

async function check(file) {
  result.replaceChildren(el("p", { class: "hint" }, `Checking ${file.name}…`));
  let checked;
  try {
    checked = await verifyPdf(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    result.replaceChildren(el("p", { class: "notice error", role: "alert" }, `This file could not be read as a PDF: ${error.message}`));
    return;
  }
  const [kind, title, meaning] = SEAL[checked.status];
  const seal = checked.signatures.at(-1);
  const out = [
    el("h2", {}, "1. The seal in the file"),
    el("p", { class: `notice ${kind}` }, el("strong", {}, `${title}. `), meaning),
  ];
  const problems = checked.signatures.flatMap((signature) => signature.problems);
  if (problems.length) out.push(el("ul", {}, ...problems.map((problem) => el("li", {}, problem))));
  // Ask the install first: a file it recorded sealing is its own, even under a certificate it has since replaced.
  let host;
  try {
    const response = await fetch(`/check/lookup?sha256=${checked.sha256}`);
    if (!response.ok) throw new Error(String(response.status));
    host = await response.json();
  } catch {
    host = undefined;
  }
  if (seal?.certificate) {
    const ours = seal.certificate.sha256 === root.dataset.certificate;
    out.push(
      el(
        "p",
        {},
        ours
          ? "The seal was made with this install's certificate."
          : host?.found
            ? "The seal was made with an earlier certificate of this install."
            : "The seal was made with a certificate that is not this install's. Another yesdoc install, or someone else, sealed this file.",
      ),
    );
    if (seal.signedAt) out.push(el("p", { class: "hint" }, "The seal says it was made ", localTime(seal.signedAt), ". That time is the sealer's own claim."));
  }

  out.push(el("h2", {}, "2. What this install says"));
  out.push(
    !host
      ? el("p", { class: "notice error" }, "This install could not be asked just now. The answer above does not depend on it.")
      : host.found
        ? el("p", { class: "notice ok" }, el("strong", {}, "This install sealed this exact file. "), `It is version ${host.n}, sealed `, localTime(host.sealedAt), ".")
        : el("p", { class: "notice info" }, el("strong", {}, "This install has no record of this file. "), "It was sealed somewhere else, changed since, or never sealed."),
  );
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
  out.push(el("p", { class: "hint" }, "File fingerprint (SHA-256): ", el("code", { class: "hash" }, checked.sha256), " · ", copy));
  result.replaceChildren(...out);
}

input.addEventListener("change", () => input.files[0] && check(input.files[0]));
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
