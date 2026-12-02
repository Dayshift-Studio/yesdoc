// Makes a seal key for an install with no disk and prints it, to be kept as
// the secret setting YESDOC_SEAL_PEM. Run it once per install:
//
//   node --no-warnings apps/cloud/make-seal-key.ts > seal.pem
//
// Whoever holds this text can seal PDFs as this install. Losing it means
// PDFs sealed from then on carry a new certificate; ones already sealed
// still check as intact.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fileSealKey } from "@yesdoc/core";

const dir = mkdtempSync(join(tmpdir(), "yesdoc-seal-"));
try {
  await fileSealKey({ dir, commonName: process.argv[2] ?? "yesdoc seal", organization: process.argv[3] }).identity();
  process.stdout.write(readFileSync(join(dir, "seal.pem"), "utf8"));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
