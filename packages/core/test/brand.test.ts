import assert from "node:assert/strict";
import test from "node:test";

import { brandCss, contrast, keepBrand, luminance, parseColor, pdfLook, readBrand, settleBrand, SqliteStore } from "../src/index.ts";

test("a brand stays readable whatever colours it is given", () => {
  // Pale ink and dark paper are pulled back: dark text on light paper, always.
  const brand = settleBrand({ name: "Night Owl", ink: "#9a9a9a", paper: "#101010", accent: "#fff6a0" });
  assert.ok(luminance(brand.paper) >= 0.82);
  assert.ok(contrast(brand.ink, brand.paper) >= 13);
  assert.ok(contrast(brand.accent, "#ffffff") >= 3);
  assert.equal(brand.letterhead, "plain");
  assert.equal(brand.type, "grotesk");
  // Colours are read in the usual spellings; see-through ones are not colours.
  assert.equal(parseColor("rgb(15, 76, 58)"), "#0f4c3a");
  assert.equal(parseColor("#0F4C3A"), "#0f4c3a");
  assert.equal(parseColor("rgba(0,0,0,0.1)"), undefined);
  // A brand always has a name to show.
  assert.equal(settleBrand({}).name, "Your business");
});

test("a brand is kept by its content, drawn as one stylesheet, and printed on the PDF", async () => {
  const store = new SqliteStore(":memory:");
  const { sha, brand } = await keepBrand(store, { name: "Harbour & Pine", accent: "#0f4c3a", type: "serif", letterhead: "band" });
  assert.match(sha, /^[0-9a-f]{64}$/);
  assert.equal((await keepBrand(store, brand)).sha, sha);
  assert.deepEqual(await readBrand(store, sha), brand);
  assert.equal(await readBrand(store, "0".repeat(64)), undefined);

  const css = brandCss(brand, `/brand/${sha}`);
  assert.match(css, /--letterhead: #0f4c3a/);
  // It dresses the signer's page, the paper on the business's pages and the brand page's own swatches, nothing else.
  assert.ok(css.split("}").filter((rule) => rule.includes("{")).every((rule) => /\.branded|@font-face|\.brand-swatch|\.face-aa/.test(rule)));
  // No way out of the stylesheet: nothing from another host.
  assert.ok(!/url\((?!["']?\/brand\/)/.test(css));

  const look = await pdfLook(store, sha);
  assert.equal(look?.serif, true);
  assert.ok(look?.band);
  assert.equal(await pdfLook(store, undefined), undefined);
});

test("a brand goes only on agreements from its own business", async () => {
  const { brandFits } = await import("../src/brand.ts");
  const harbour = { name: "Harbour & Pine Realty", source: { kind: "website" as const, ref: "https://www.harbourpine.com/" } };
  assert.equal(brandFits(harbour, { name: "Harbour and Pine" }), true);
  assert.equal(brandFits(harbour, { name: "Harbourpine Homes" }), true);
  assert.equal(brandFits(harbour, { name: "HarbourPine" }), true);
  assert.equal(brandFits({ name: "Northfield Realty" }, { name: "East Realty" }), false);
  assert.equal(brandFits({ name: "Northfield Real Estate" }, { name: "East Real Estate" }), false);
  assert.equal(brandFits({ name: "Northfield Realty" }, { name: "Northfield Real Estate" }), true);
  assert.equal(brandFits({ name: "Dayshift Studio", source: { kind: "website", ref: "dayshift.studio" } }, { name: "Park Loop Walks", email: "zach@dayshift.studio" }), false);
  assert.equal(brandFits({ name: "Dayshift Studio" }, { name: "Park Loop Walks" }), false);
  assert.equal(brandFits({ name: "Dayshift Studio" }, { name: "Dana Okafor", email: "dana@gmail.com" }), false);
});
