// Sender exports only. The host authenticates the owner. Check the index
// again here, before reading a job. Never use a document ID as a filename.
import { checkLog, fingerprint, sha256, updateStepFunds, type FrozenDoc, type LogLine, type StepFunds, type Store } from "@yesdoc/core";
import { verifyPdf } from "@yesdoc/verify";
import { localZone } from "./bookkeeping.ts";
import type { DocIndex, IndexedDoc } from "./docs.ts";
import { checkSize, ExportError, JobArchive } from "./job-archive.ts";

export { ExportError };
type Owner = { store: Store; docs: DocIndex; owner: string };
type Job = Owner & { docId: string };

const invalidRecord = () => new ExportError(409, "The saved records could not be verified. No partial export was created.");

function requireRecord(valid: unknown): asserts valid {
  if (!valid) throw invalidRecord();
}

// Malformed JSON can include a snippet of private text in the exception.
// Store errors can include a private document identifier. Keep both local.
async function safe<T>(make: () => Promise<T>) {
  try {
    return await make();
  } catch (error) {
    if (error instanceof ExportError) throw error;
    if (error instanceof SyntaxError) throw invalidRecord();
    throw new ExportError(500, "These records are unavailable right now. Please try again.");
  }
}

async function history({ store, docs, owner, docId }: Job) {
  if (!owner || await docs.ownerOf(docId) !== owner) throw new ExportError(404, "Agreement not found.");
  const lines = await store.readLog(docId);
  if (lines.length > 5000) throw new ExportError(413, "Too many events. Download individual PDFs from the agreement history.");
  requireRecord(lines[0]?.kind === "sent" && lines.every(line =>
    line.docId === docId && /^\d{4}-\d\d-\d\dT/.test(line.at) && Number.isFinite(Date.parse(line.at))
  ) && checkLog(lines).ok);
  return lines;
}

async function signedVersion(job: Job, line: LogLine) {
  const n = Number(line.data.n);
  requireRecord(Number.isSafeInteger(n) && n > 0);
  const record = await job.store.getVersion(job.docId, n);
  requireRecord(record && record.docId === job.docId && record.n === n && record.fingerprint === line.data.fingerprint);
  const frozen = JSON.parse(record.bytes) as FrozenDoc;
  requireRecord(frozen.docId === job.docId && frozen.n === n && fingerprint(frozen) === record.fingerprint);
  return frozen;
}

export const jobIdFor = (id: string) => "job-" + sha256("yesdoc-job-v1/" + id).slice(0, 24);

const instructions = `YesDoc job records

Keep this folder private. It includes customer details and may contain original
uploaded documents. Do not open an unfamiliar upload outside a trusted reader.

agreements contains completed versions. A later signed change order replaces
the previous version. Any files in undone are withdrawn signatures kept only
for history. source contains the pages before signing, plus the
original upload if the sender filled in any fields before sending the form.
invoices and receipts contain issued PDFs. Keep voided invoices with the ledger.
Use ledger.csv to see voids, payments, refunds and amounts held in trust.
Check the Warning column before reconciling. An unallocated refund needs
review to determine how much came from trust or the business.
An empty tax cell means unknown or not applicable. Do not add cash to invoices.

manifest.json lists SHA-256 checksums. Use them to compare copies. This index
and ledger are summaries, not separately signed records. Check the seals on
the signed PDFs themselves. A seal checks file integrity, not signer identity.
`;

export function jobRecordsZip(job: Job): Promise<Buffer> {
  return safe(() => archiveFor(job));
}

async function archiveFor(job: Job) {
  const lines = await history(job);
  const archive = new JobArchive();
  const versions = [];
  const files: { path: string; sha256: string; certificateSha256?: string; version?: number; invoice?: string }[] = [];
  async function pdf(path: string, digest: unknown, version?: number, invoice?: { number: string; version: number }) {
    requireRecord(typeof digest === "string" && /^[a-f0-9]{64}$/.test(digest));
    const bytes = await job.store.getBlob(digest);
    requireRecord(bytes);
    checkSize(bytes.length);
    requireRecord(sha256(bytes) === digest);
    let certificateSha256;
    if (version !== undefined) {
      const seal = await job.store.findSealByHash(digest);
      // Older receipts used the then-current version. Newer ones stay
      // with the invoice's original version, even after a signed change.
      requireRecord(seal?.docId === job.docId && (seal.n === version || seal.n === invoice?.version));
      version = seal.n;
      const verified = await verifyPdf(bytes);
      certificateSha256 = verified.signatures.at(-1)?.certificate?.sha256;
      requireRecord(verified.status === "intact" && certificateSha256);
    }
    archive.add(path, bytes);
    files.push({ path, sha256: digest, certificateSha256, version, invoice: invoice?.number });
  }

  let reviewed: LogLine | undefined;
  let active: number | undefined;
  const undone = new Map(lines.filter(line => line.kind === "agent.undone").map(line => [line.data.n, line.at]));
  const bills = new Map<number, { number: string; version: number }>();
  for (const line of lines) {
    if (line.kind === "frozen") reviewed = line;
    if (line.kind === "agent.undone") {
      requireRecord(active && active === line.data.n);
      active = undefined;
    }
    if (line.kind === "invoice.sent") {
      requireRecord(active && active === line.data.n);
      const bill = { number: text(line.data.number ?? String(line.data.i), job.docId), version: active };
      bills.set(Number(line.data.i), bill);
      await pdf(`invoices/invoice-${line.data.i}.pdf`, line.data.sealed, active, bill);
    }
    if (line.kind === "payment.received" || (line.kind === "step.paid" && line.data.sealed)) {
      requireRecord(active);
      await pdf(`receipts/receipt-${line.data.p}.pdf`, line.data.sealed, active, bills.get(Number(line.data.i)));
    }
    if (line.kind !== "signed") continue;
    const frozen = await signedVersion(job, line);
    const n = frozen.n;
    active = n;
    requireRecord(reviewed && reviewed.data.n === n && reviewed.data.fingerprint === line.data.fingerprint);
    const undoneAt = undone.get(n);
    await pdf(`${undoneAt ? "undone" : "agreements"}/version-${n}.pdf`, line.data.sealed, n);
    await pdf(`source/version-${n}-reviewed.pdf`, reviewed.data.pdf);
    if (frozen.form && frozen.form.pdf !== reviewed.data.pdf) {
      await pdf(`source/version-${n}-uploaded.pdf`, frozen.form.pdf);
    }
    versions.push({
      version: n, fingerprint: line.data.fingerprint, signedSha256: line.data.sealed, reviewedSha256: reviewed.data.pdf,
      recordedAt: line.at, undoneAt, currency: frozen.currency, uploadedSha256: frozen.form?.pdf,
      ...(frozen.change ? { changeOrder: frozen.change.k, replaces: frozen.change.since } : {}),
      ...(frozen.parts.some(p => p.kind === "lines") ? { totalCents: frozen.totalCents, taxCents: frozen.taxCents } : {}),
    });
  }
  if (!active) throw new ExportError(409, "This agreement has no completed signed version yet.");
  const ledger = new Ledger(localZone);
  await ledger.add(job, lines);
  const csv = ledger.csv();
  archive.add("ledger.csv", csv);
  files.push({ path: "ledger.csv", sha256: sha256(csv) });
  archive.add("README.txt", instructions);
  archive.add("manifest.json", JSON.stringify({
    format: 1, jobId: jobIdFor(job.docId), currentVersion: active, ledgerTimeZone: localZone,
    logHead: lines.at(-1)!.hash, versions, files,
  }, null, 2));
  return archive.finish();
}

const headers = [
  "Date", "Recorded UTC", "Event ID", "Job ID", "Customer", "Job", "Version", "Currency", "Event",
  "Invoice", "Invoice version", "Due date", "Step", "Payment", "Method", "Source",
  "Invoiced", "Invoice tax", "Received", "Payment tax", "Held in trust", "PDF SHA-256",
  "Unallocated refund", "Warning",
];
const csvHeader = headers.map(quote).join(",") + "\r\n";

function quote(value: string) {
  return '"' + value.replaceAll('"', '""') + '"';
}

function text(value: unknown, docId: string) {
  if (value === undefined) return "";
  requireRecord(typeof value === "string");
  const cleaned = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ").trim()
    .replace(/https?:\/\/\S+|\/(?:d|live|confirm|business\/signin|mcp\/k)\/\S+/gi, "[link]")
    .replaceAll(docId, "[job]");
  return /^[=+@-]/.test(cleaned.normalize("NFKC").trimStart()) ? "'" + cleaned : cleaned;
}

// Only integers from the transaction can generate a negative numeric cell.
function amount(cents: unknown, reverse = false) {
  if (cents === undefined) return "";
  requireRecord(typeof cents === "number" && Number.isSafeInteger(cents) && cents >= 0);
  return (reverse && cents ? "-" : "") + Math.floor(cents / 100) + "." + String(cents % 100).padStart(2, "0");
}

function calendar(timeZone: string) {
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    return (at: string) => {
      const parts = formatter.formatToParts(new Date(at));
      return ["year", "month", "day"].map(key => parts.find(p => p.type === key)?.value).join("-");
    };
  } catch {
    throw new ExportError(400, "Choose a valid time zone.");
  }
}

const kinds = new Set(["invoice.sent", "invoice.voided", "payment.received", "step.paid", "step.refunded"]);

function validDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function stepFunds(funds: Map<string, StepFunds>, { kind, data }: LogLine) {
  const { step, amountCents: cents } = data;
  requireRecord(typeof step === "string" && typeof cents === "number" && Number.isSafeInteger(cents) && cents > 0);
  const pool = funds.get(step) ?? { business: 0, trust: 0, remaining: 0 };
  funds.set(step, pool);
  if (kind === "step.refunded") requireRecord(cents <= pool.remaining);
  return updateStepFunds(pool, {
    kind: kind === "step.paid" ? "payment" : "refund", amountCents: cents,
    method: data.method, source: data.source, refundFrom: data.refundFrom,
  });
}

class Ledger {
  private readonly rows: { date: string; at: string; value: string }[] = [];
  private bytes = 0;
  private lines = 0;
  private readonly day: (at: string) => string;
  constructor(zone: string) {
    this.day = calendar(zone);
  }

  async addJobs(input: Month, rows: IndexedDoc[]) {
    // A job created years ago can have a payment this month. Read complete
    // histories a few at a time, retaining only the verified ledger rows.
    for (let i = 0; i < rows.length; i += 6) {
      const jobs = rows.slice(i, i + 6).map(({ docId }) => ({ ...input, docId }));
      const histories = await Promise.all(jobs.map(history));
      for (const [index, job] of jobs.entries()) await this.add(job, histories[index]!, input.month);
    }
  }

  async add(job: Job, lines: LogLine[], month?: string) {
    this.lines += lines.length;
    if (this.lines > 25000) throw new ExportError(413, "Too much activity for one export. Download each job separately.");
    const jobId = jobIdFor(job.docId);
    const clean = (value: unknown) => text(value, job.docId);
    const invoices = new Map<number, LogLine>();
    const funds = new Map<string, StepFunds>();
    let signed: LogLine | undefined;
    let frozen: FrozenDoc | undefined;
    for (const line of lines) {
      const { kind, data, at } = line;
      if (kind === "signed" || kind === "agent.undone") {
        signed = kind === "signed" ? line : undefined;
        frozen = undefined;
      }
      if (!kinds.has(kind)) continue;
      requireRecord(signed);
      const step = kind === "step.paid" || kind === "step.refunded";
      // Earlier months can establish the source of a refund this month.
      const source = step ? stepFunds(funds, line) : "business";
      const warnings: string[] = [];
      if (source === "unknown") warnings.push("Refund source unclear. Reconcile with trust and business records.");
      // Older clients allowed impossible dates such as 2026-11-31. Use the
      // recorded day exactly once without altering the historical entry.
      const date = step && validDay(data.paidOn) ? data.paidOn : this.day(at);
      if (step && date !== data.paidOn) warnings.push("Invalid payment date. Used recorded date.");
      if (kind === "invoice.sent") {
        requireRecord(Number.isSafeInteger(data.i) && data.n === signed.data.n && !invoices.has(Number(data.i)));
        invoices.set(Number(data.i), line);
      }
      if (month && !date.startsWith(month + "-")) continue;
      frozen ??= await signedVersion(job, signed);
      const invoice = step ? undefined : invoices.get(Number(data.i))?.data;
      requireRecord(step || (invoice && invoice.i === data.i));
      requireRecord(data.p === undefined || Number.isSafeInteger(data.p));
      const billed = kind === "invoice.sent" || kind === "invoice.voided";
      const reverse = kind === "invoice.voided" || kind === "step.refunded";
      const cents = amount(billed ? invoice!.amountCents : data.amountCents, reverse);
      requireRecord(cents);
      const tax = amount(billed ? invoice!.taxCents : data.taxCents, reverse);
      const value = [
        date, at, jobId + "-" + line.seq, jobId, clean(frozen.to.name), clean(frozen.title), String(frozen.n),
        clean(frozen.currency), kind, invoice ? clean(invoice.number ?? String(invoice.i)) : "",
        invoice ? String(invoice.n) : "", clean(invoice?.due), clean(data.step), data.p ? String(data.p) : "",
        clean(data.method), billed ? "" : clean(data.source ?? "recorded"),
        billed ? cents : "", billed ? tax : "", !billed && source === "business" ? cents : "",
        !billed && source === "business" ? tax : "", source === "trust" ? cents : "", clean(data.sealed),
        source === "unknown" ? cents : "", warnings.join(" "),
      ].map(quote).join(",") + "\r\n";
      this.bytes += Buffer.byteLength(value);
      checkSize(this.bytes);
      this.rows.push({ date, at, value });
    }
  }

  csv() {
    this.rows.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
    const csv = csvHeader + this.rows.map(row => row.value).join("");
    checkSize(Buffer.byteLength(csv));
    return csv;
  }

  batch() {
    return { header: csvHeader, rows: this.rows };
  }
}

type Month = Owner & { month: string; timeZone?: string };
export function bookkeepingCsv(input: Month): Promise<string> {
  return safe(() => csvFor(input));
}

/** The browser joins batches after the final response. Only the server
 * verifies the history, resolves taxes and prepares escaped CSV cells. */
export function bookkeepingBatch(input: Month, page: { rows: IndexedDoc[]; next?: string }): Promise<string> {
  return safe(async () => {
    const ledger = monthlyLedger(input);
    await ledger.addJobs(input, page.rows);
    const body = JSON.stringify({ month: input.month, ...ledger.batch(), count: page.rows.length, next: page.next ?? null });
    checkSize(Buffer.byteLength(body));
    return body;
  });
}

function monthlyLedger({ owner, month, timeZone }: Month) {
  if (!owner) throw new ExportError(403, "Sign in to export job records.");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ExportError(400, "Choose a month in YYYY-MM format.");
  return new Ledger(timeZone ?? localZone);
}

async function csvFor(input: Month) {
  const ledger = monthlyLedger(input);
  let cursor: string | undefined;
  do {
    const page = await input.docs.page({ owner: input.owner, cursor, limit: 100 });
    await ledger.addJobs(input, page.rows);
    cursor = page.cursor;
  } while (cursor !== undefined);
  return ledger.csv();
}
