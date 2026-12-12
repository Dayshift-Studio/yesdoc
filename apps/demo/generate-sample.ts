// Regenerate the two paired public proof assets with:
// node --no-warnings apps/demo/generate-sample.ts
// The private demo key, agreement, signing code and log exist only in memory.
// This deliberately never reads installation keys, configures a mailer or
// submits a timestamp request. Each run creates a new certificate and digest.
import { generateKeyPairSync } from "node:crypto";
import { writeFile } from "node:fs/promises";

import { keepBrand, SigningService, SqliteStore } from "@yesdoc/core";
import { verifyPdf } from "@yesdoc/verify";
import { createSelfSignedSealIdentity } from "../../packages/core/src/seal/pdf-seal.ts";
import { sampleForSelf } from "./src/home-examples.ts";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 3072,
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
});
const identity = createSelfSignedSealIdentity({
  commonName: "YesDoc sample only", privateKeyPem: privateKey, publicKeyPem: publicKey,
});
const store = new SqliteStore(":memory:");
const service = new SigningService({
  store, sealKey: { identity: async () => identity }, demo: true,
  sealedBy: "the YesDoc sample certificate", verifyUrl: "https://yesdoc.app/check",
});
const fence = sampleForSelf("fence", "2026-12-11", "plus1")!;
const { sha } = await keepBrand(store, {
  name: fence.from.name, type: "serif", letterhead: "band", accent: "#226454",
  ink: "#183d34", band: "#183d34", stage: "#183d34", paper: "#ffffff",
});
fence.brand = sha;
fence.parts.unshift({ id: "sample", kind: "notice", text: "Fictional example. No work or payment is due." });
const { docId } = await service.create(fence);
await service.freeze(docId, 1, { group: { Scope: "plus" }, on: { extra: true }, ack: { "ack-terms": true } });
const { challengeId, demoCode } = await service.requestCode(docId, 1);
await service.sign(docId, {
  challengeId, code: demoCode!, agree: true, typedName: fence.signers[0]!.name,
  // Hand-drawn sample lettering, matching the fictional signature in the tour.
  mark: [
    [[350,62],[300,155],[232,233]],
    [[204,127],[215,40],[433,9],[415,102],[397,127],[302,149],[461,102],[474,161],[353,238],[249,244],[229,207]],
    [[450,166],[411,138],[364,240],[414,204],[455,165],[405,252],[491,177],[509,153],[482,181],[539,165],[475,274],[610,125],[618,54],[559,93],[536,213],[573,148],[612,169],[562,212],[588,211],[634,168]],
    [[605,223],[681,93],[727,58],[663,203],[730,105],[815,56],[700,263],[834,177]],
  ],
});
const pdf = await service.sealedPdf(docId);
const result = await verifyPdf(pdf);
if (result.status !== "intact" || result.signatures.length !== 1) throw Error("Sample did not pass seal verification");
await writeFile(new URL("public/sample.pdf", import.meta.url), pdf);
await writeFile(new URL("src/sample-proof.ts", import.meta.url), [
  "// Generated with apps/demo/generate-sample.ts alongside public/sample.pdf.",
  'export const SAMPLE_PDF_SHA256 = "' + result.sha256 + '";',
  "",
].join("\n"));
