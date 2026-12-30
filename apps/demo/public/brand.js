// The brand page: a file (a document you like, or your logo) goes up as it is,
// and any change to the brand is kept at once, so the agreement beside it
// shows the look in use.
for (const input of document.querySelectorAll("input[type=file][data-kind]")) {
  input.addEventListener("change", async () => {
    const file = input.files[0];
    const status = input.closest("form, .logo-upload")?.querySelector("[data-brand-file-status]");
    if (!file) return;
    const say = (text) => status && (status.textContent = text);
    say(input.dataset.kind === "document" ? "Reading it…" : "Adding it…");
    input.disabled = true;
    try {
      const type = file.type || (file.name.endsWith(".pdf") ? "application/pdf" : "application/octet-stream");
      const response = await fetch("/business/brand/file", { method: "POST", signal: AbortSignal.timeout(90000), redirect: "error", headers: { "Content-Type": type, "X-File-Name": encodeURIComponent(file.name) }, body: file });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) return say(body.error ?? "That didn't work. Try another file.");
      if (typeof body.go !== "string" || !body.go.startsWith("/business/brand")) throw new Error();
      location.assign(body.go);
    } catch {
      say("Couldn’t confirm the upload. Check your brand before trying again.");
    } finally {
      input.value = "";
      input.disabled = false;
    }
  });
}

const tune = document.querySelector("[data-brand-tune]");
if (tune) {
  // Picking your own colour sets it over the swatches beside it.
  for (const own of tune.querySelectorAll("[data-own-color]")) {
    own.addEventListener("input", () => {
      const name = own.dataset.ownColor === "spine" ? "spine" : "accent";
      for (const radio of tune.querySelectorAll(`input[name=${name}]`)) {
        radio.checked = false;
        radio.closest("label")?.classList.remove("on");
      }
    });
  }
  let timer;
  tune.addEventListener("change", (event) => {
    if (event.target.type === "file") return;
    if (["accent", "spine", "logo", "face", "type", "letterhead"].includes(event.target.name)) {
      for (const label of tune.querySelectorAll(`input[name=${event.target.name}]`)) label.closest("label")?.classList.toggle("on", label.checked);
    }
    clearTimeout(timer);
    timer = setTimeout(() => tune.requestSubmit(), event.target.name === "name" ? 400 : 0);
  });
}
