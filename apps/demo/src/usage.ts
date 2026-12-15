import { html } from "./html.ts";

type Counts = {
  agreements: number; changes: number; interim: number; invoices: number; receipts: number; paid: number; bytes: number; fileBytes?: number;
};
export type Activity = {
  totals: Counts; month: Counts; first: string | null;
  pdfStorage?: boolean;
  term?: { start: string; limit: number | null; attempted: number; returned: number; errors: number };
};

const number = (n: number) => n.toLocaleString("en-CA");
const size = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : n < 1e6 ? number(Math.ceil(n / 1000)) + " KB" : (n / 1e6).toFixed(2) + " MB";

export function usagePage({ totals, month, first, term, pdfStorage }: Activity, roster: boolean) {
  const end = term ? new Date(term.start) : undefined;
  if (end) end.setUTCFullYear(end.getUTCFullYear() + 1);
  const counts = (r: Counts) => r.agreements + r.changes + r.interim + r.invoices + r.receipts;
  const line = (title: string, value: (row: Counts) => string | number) => {
    const render = (n: number | string) => typeof n === "string" ? n : number(n);
    return html`<tr><th scope="row">${title}</th><td>${render(value(month))}</td><td>${render(value(totals))}</td></tr>`;
  };
  return html`<section class="card">
    <h1>Seal usage</h1>
    <p class="hint">Owner only · <a href="/business">Agreements</a>${roster ? html` · <a href="/business/analytics">Founder analytics</a> · <a href="/business/pilots">Pilot signups</a>` : ""}</p>
    <h2>Annual certificate allowance</h2>
    ${term ? html`
      <p>From ${term.start} until ${end!.toISOString().slice(0, 10)} UTC</p>
      ${Date.now() < Date.parse(term.start) || Date.now() >= +end! ? html`<p class="notice">Paid signing is paused outside the configured period. Check the provider’s dates before enabling it.</p>` : ""}
      <p><strong>${number(term.attempted)}${term.limit ? " of " + number(term.limit) : ""} attempts</strong>
      · ${term.limit ? number(Math.max(0, term.limit - term.attempted)) + " attempts left" : "Unlimited"}</p>
      <p>${number(term.returned)} successful · ${number(term.errors)} errors · ${number(term.attempted - term.returned - term.errors)} unresolved</p>
      ${term.limit && term.attempted >= term.limit * 0.8 ? html`<p class="notice">Check the provider’s usage before raising the limit. At the limit, affected agreements wait for a retry.</p>` : ""}
      <p class="hint">Each attempt reserves capacity, even if the provider times out or a signed copy fails to save. Check the provider’s records for billable use.</p>
    ` : html`<p><strong>Paid sealing is off.</strong> YesDoc still seals each copy so recipients can check for changes. Selecting a plan during the pilot doesn’t enable a paid certificate.</p>`}
  </section>
  <section class="card">
    <h2>Saved copies and storage</h2>
    ${pdfStorage === undefined ? "" : html`<p>New PDFs go to <strong>${pdfStorage ? "private file storage" : "database rows"}</strong>. Earlier files stay where they were saved.</p>`}
    <p class="hint">${first ? "First activity in this window · " + first + " UTC" : "No new files recorded yet."} · Totals cover new data since monitoring began.</p>
    <table class="usage"><thead><tr><th scope="col">Activity</th><th scope="col">30 days</th><th scope="col">365 days</th></tr></thead><tbody>
      ${line("Completed agreements", r => r.agreements)}
      ${line("Approved changes", r => r.changes)}
      ${line("Interim signatures", r => r.interim)}
      ${line("Invoices", r => r.invoices)}
      ${line("Receipts", r => r.receipts)}
      ${line("Total sealed PDFs", counts)}
      ${line("Of those, paid seals", r => r.paid)}
      ${line("New file data", r => size(r.bytes))}
      ${line("Of that, in file storage", r => size(r.fileBytes ?? 0))}
      ${line("In database rows", r => size(r.bytes - (r.fileBytes ?? 0)))}
    </tbody></table>
    <p class="hint">These figures show unique file data added during each period. Downloads add nothing. The figures exclude older data, metadata, indexes and backups.</p>
  </section>`;
}
