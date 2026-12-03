// The upload page: sends the chosen PDF as it is, and shows the form's id
// and the places found on it. Everything shown is set as text.
const form = document.querySelector("[data-upload]");
const out = document.querySelector("[data-result]");
if (form && out) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const file = form.querySelector("input[type=file]").files[0];
    if (!file) return;
    out.textContent = "Reading the form…";
    try {
      const response = await fetch("/business/upload", { method: "POST", headers: { "Content-Type": "application/pdf", "X-File-Name": encodeURIComponent(file.name) }, body: file });
      const body = await response.json();
      out.textContent = "";
      if (!response.ok) {
        out.append(Object.assign(document.createElement("p"), { className: "notice error", textContent: body.error ?? "That didn't work." }));
        return;
      }
      const say = (tag, text, className) => out.append(Object.assign(document.createElement(tag), { textContent: text, ...(className ? { className } : {}) }));
      say("p", `Uploaded ${file.name}: ${body.pageCount} ${body.pageCount === 1 ? "page" : "pages"}.`, "notice ok");
      say("p", "Tell your assistant this, and who signs (names and emails):");
      const line = `I uploaded the form "${file.name}" to yesdoc. Its form id is ${body.pdf}. Read it with upload_form and propose it for signing.`;
      const copy = Object.assign(document.createElement("textarea"), { readOnly: true, rows: 3, value: line, className: "copy" });
      out.append(copy);
      const found = body.spots.filter((spot) => !spot.suggested);
      say("p", found.length ? `Places found to sign, initial or date: ${found.length}.` : "No printed places to sign were found. Your assistant will ask where each person signs.");
      const list = document.createElement("ul");
      for (const spot of found) list.append(Object.assign(document.createElement("li"), { textContent: `Page ${spot.page}: ${spot.kind}, “${spot.label}”` }));
      out.append(list);
    } catch {
      out.textContent = "The upload failed. Check your connection and try again.";
    }
  });
}
