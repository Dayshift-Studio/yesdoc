// Let long histories span several short requests. The server checks each
// record and quotes every cell. Never offer an incomplete file.
const form = document.querySelector("[data-activity]");
const field = form.querySelector("[name=month]");
const button = form.querySelector("button");
const cancel = form.querySelector("button[type=button]");
const status = document.querySelector("[data-export-status]");

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (button.disabled) return;
  const month = field.value;
  const url = new URL("/business/bookkeeping/activity.json", location.origin);
  url.searchParams.set("month", month);
  const controller = new AbortController();
  cancel.onclick = () => controller.abort();
  cancel.hidden = false;
  button.disabled = field.disabled = true;
  status.textContent = "Checking job records…";
  const rows = [];
  let header;
  let jobs = 0;
  let reason = "Try again from Bookkeeping.";
  try {
    for (;;) {
      const res = await fetch(url, { cache: "no-store", redirect: "error", signal: controller.signal });
      if (res.status === 409) reason = "Some records could not be verified. Contact support.";
      if (res.status === 413) reason = "This export is too large. Download individual job records.";
      if (!res.ok) throw Error();
      const batch = await res.json();
      if (batch.month !== month || !batch.header || header && header !== batch.header ||
          !Array.isArray(batch.rows) || !Number.isSafeInteger(batch.count) ||
          batch.next !== null && (!batch.count || typeof batch.next !== "string" || !batch.next)) throw Error();
      header = batch.header;
      jobs += batch.count;
      for (const row of batch.rows) {
        if (!row.date || !row.at || !row.value) throw Error();
        rows.push(row);
      }
      if (batch.next === null) break;
      status.textContent = "Checked " + jobs + " jobs. Gathering older records…";
      url.searchParams.set("after", batch.next);
    }
    if (controller.signal.aborted) throw Error();
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
    const blob = new Blob([header, ...rows.map(row => row.value)], { type: "text/csv;charset=utf-8" });
    const download = document.createElement("a");
    download.href = URL.createObjectURL(blob);
    download.download = "yesdoc-" + month + ".csv";
    download.click();
    setTimeout(() => URL.revokeObjectURL(download.href), 30_000);
    status.textContent = rows.length ? "CSV ready for " + month + "." : "No activity for " + month + ". The CSV contains headings only.";
  } catch {
    status.textContent = "No file downloaded. " + (controller.signal.aborted ? "Export cancelled." : reason);
  } finally {
    cancel.hidden = true;
    cancel.onclick = null;
    button.disabled = field.disabled = false;
  }
});
