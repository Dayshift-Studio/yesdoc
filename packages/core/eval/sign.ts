// The second half of the eval: sign each form for real and look at the PDF
// that comes out. The form's own words must all still be there, each place
// must hold what belongs in it, and the seal must be intact.

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PDFDocument } from "pdf-lib";

import { fileSealKey, readForm, SigningService, SqliteStore, type CodeMessage, type Place, type Spot } from "../src/index.ts";
import type { EvalForm } from "./forms.ts";

export type Signed = { name: string; places: number; problems: string[] };

const SIGNERS = [
  { id: "pat", name: "Pat Olson", email: "pat@example.com", initials: "PO" },
  { id: "jo", name: "Jo Rivera", email: "jo@example.com", initials: "JR" },
];
const MARK = [[[10, 10], [200, 120], [400, 40]]];

type Item = { str: string; x: number; y: number };

async function itemsOf(bytes: Uint8Array): Promise<Item[][]> {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = lib.getDocument({ data: bytes.slice(), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  const pages: Item[][] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const page = await doc.getPage(n);
    const [x0, y0] = page.view as [number, number, number, number];
    const items: Item[] = [];
    for (const item of (await page.getTextContent()).items) if ("str" in item && item.str.trim()) items.push({ str: item.str, x: item.transform[4] - x0, y: item.transform[5] - y0 });
    pages.push(items);
  }
  await task.destroy();
  return pages;
}

/** What poppler complains about in a file, if anything. */
function strictErrors(path: string): string {
  try {
    const out = spawnSync("pdfinfo", [path], { encoding: "utf8" });
    return (out.stderr ?? "").split("\n").filter((line) => /error/i.test(line)).slice(0, 2).join("; ");
  } catch {
    return "";
  }
}

/** Signs the form at the spots found on it, two signers taking turns, and checks the signed PDF. */
export async function signAndCheck(form: EvalForm): Promise<Signed> {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-eval-"));
  const problems: string[] = [];
  try {
    const sent: CodeMessage[] = [];
    const service = new SigningService({ store: new SqliteStore(":memory:"), sealKey: fileSealKey({ dir }), sender: { send: async (m) => void sent.push(m) }, sealedBy: "the eval", verifyUrl: "https://example.com/check", now: () => new Date("2026-12-01T18:00:00Z") });
    const up = await service.upload(form.bytes);
    const spots = up.spots.filter((spot: Spot) => !spot.suggested);
    // Signatures first, so each signer has one; the rest take turns.
    const ordered = [...spots.filter((spot) => spot.kind === "signature"), ...spots.filter((spot) => spot.kind !== "signature")];
    const places: Place[] = ordered.map((spot, i) => ({ signer: SIGNERS[i % 2]!.id, kind: spot.kind, page: spot.page, x: spot.x, y: spot.y, w: spot.w, h: spot.h }));
    const signers = SIGNERS.filter((one) => places.some((place) => place.signer === one.id && place.kind === "signature"));
    if (!signers.length) return { name: form.name, places: 0, problems: [] };
    const mine = places.filter((place) => signers.some((one) => one.id === place.signer));
    const { docId } = await service.create({
      yesdoc: 1,
      title: form.name,
      from: { name: "Northwind Realty" },
      to: { name: "Pat and Jo" },
      date: "2026-12-01",
      currency: "CAD",
      parts: [{ kind: "text", id: "what", text: "What this form agrees to, in plain words." }],
      signers: signers.map(({ id, name, email }) => ({ id, name, email })),
      form: { pdf: up.pdf, name: form.name, places: mine },
    });
    await service.freeze(docId, 1, {});
    for (const signer of signers) {
      const request = await service.requestCode(docId, 1, signer.id);
      await service.sign(docId, { challengeId: request.challengeId, code: sent.at(-1)!.code, typedName: signer.name, mark: MARK, agree: true });
    }
    const sealed = await service.sealedPdf(docId);
    if (process.env.YESDOC_EVAL_KEEP) writeFileSync(join(process.env.YESDOC_EVAL_KEEP, `${form.name}.signed.pdf`), sealed);
    if ((await service.check(sealed)).seal !== "intact") problems.push("the seal is not intact");
    // A second, stricter reader finds nothing wrong with the file. Left out where poppler is not installed.
    try {
      writeFileSync(join(dir, "signed.pdf"), sealed);
      const said = execFileSync("pdfinfo", [join(dir, "signed.pdf")], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
      if (!/Pages:/.test(said)) problems.push("pdfinfo could not read the signed PDF");
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") problems.push("pdfinfo could not read the signed PDF");
    }
    const complaints = strictErrors(join(dir, "signed.pdf"));
    if (complaints) problems.push(`a strict reader reports the signed PDF as damaged: ${complaints}`);
    const before = (await PDFDocument.load(form.bytes)).getPageCount();
    const after = (await PDFDocument.load(sealed)).getPageCount();
    if (after <= before) problems.push(`no certificate page: ${before} pages before, ${after} after`);
    // Every word printed on the form is still on its page.
    const was = await readForm(form.bytes);
    const now = await itemsOf(sealed);
    for (const page of was.pages) {
      const text = now[page.page - 1]!.map((item) => item.str).join(" ").replace(/\s+/g, "");
      for (const line of page.text.split("\n")) {
        // A line of only blanks to fill may be covered by what is written there.
        const words = line.replace(/_{2,}/g, " ").trim();
        if (words && !words.split(/\s+/).every((word) => text.includes(word))) problems.push(`page ${page.page} lost "${line.slice(0, 60)}"`);
      }
    }
    // Each place holds what belongs in it.
    for (const place of mine) {
      const signer = signers.find((one) => one.id === place.signer)!;
      const want = place.kind === "signature" ? `${signer.name} · signed with yesdoc` : place.kind === "initials" ? signer.initials : place.kind === "name" ? signer.name : "2026";
      const near = now[place.page - 1]!.filter((item) => item.x >= place.x - 4 && item.x <= place.x + place.w + 4 && item.y >= place.y - 4 && item.y <= place.y + Math.max(place.h, 28) + 14);
      if (!near.some((item) => item.str.includes(want))) problems.push(`${place.kind} for ${signer.name} on page ${place.page} at (${place.x},${place.y}) is not there`);
    }
    return { name: form.name, places: mine.length, problems };
  } catch (error) {
    return { name: form.name, places: 0, problems: [`could not be signed: ${error instanceof Error ? error.message : String(error)}`] };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
