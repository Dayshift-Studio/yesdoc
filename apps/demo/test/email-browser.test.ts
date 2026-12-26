import assert from "node:assert/strict";
import test from "node:test";

import { letterHtml, plainLook, type Letter } from "../src/email.ts";

test("agreement emails keep long job references, quoted links, totals and actions on screen", async t => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch (error) {
    if (process.env.PLAYWRIGHT_MODULE) throw error;
    return t.skip("no browser here");
  }
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route("**/*", (route: any) => route.abort());

  const href = "https://yesdoc.example/d/3iyxRhQt4jqa4QmPUEAkpUrpFPx6ygWLMm";
  const title = "InteriorPainting_2ndFloor_2026_12_09_Complete_REV02";
  const total = "$1,234,567.89";
  const button = { label: "Open the signed agreement", href };
  const letter: Letter = {
    lead: ["Hi Max,", "Please review your agreement."],
    quote: "Have a look at the job photos here\n" + href,
    card: {
      title, from: "North End Painting", total, totalLabel: "As it starts",
      rows: [
        { label: "Left on this step", value: "$123,456.78 CAD" },
        { label: "Next", value: "Balance, $708.75 CAD, due Jan 9, 2027" },
      ],
    },
    sections: [{ title: "Work", items: [title] }],
    button,
    chips: { intro: "Want your own AI to read it first?", links: [{ label: "Open in Claude", href }] },
    after: [{ link: { label: href, href } }],
  };
  for (const width of [320, 360, 390, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    await page.setContent(letterHtml(plainLook(), letter));
    const renderedWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.equal(renderedWidth, width, `email is ${renderedWidth}px on a ${width}px screen`);
    for (const label of ["Next", "$123,456.78 CAD"]) {
      const lines = await page.getByText(label, { exact: true }).evaluate((el: HTMLElement) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return text.getClientRects().length;
      });
      assert.equal(lines, 1, `${label} split across lines at ${width}px`);
    }
    const price = await page.getByText(total, { exact: true }).boundingBox();
    assert.ok(price && price.x >= 0 && price.x + price.width <= width);
    assert.equal(await page.getByRole("link", { name: button.label }).getAttribute("href"), href);
    assert.equal(await page.getByRole("heading", { level: 1, name: title }).count(), 1);
    assert.equal(await page.getByRole("heading", { level: 2, name: "Work" }).count(), 1);
    for (const name of [button.label, "Open in Claude"]) {
      const target = await page.getByRole("link", { name }).boundingBox();
      assert.ok(target && target.height >= 44 && target.x + target.width <= width, `${name} needs a tappable target`);
    }
  }
});
