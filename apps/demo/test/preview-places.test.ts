import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { PREVIEW_HTML, type Preview } from "../src/preview-view.ts";

const signature = { signer: "buyer", kind: "signature", page: 1, x: 60, y: 80, w: 150, h: 30 } as const;
const date = { ...signature, kind: "date", x: 325 } as const;
function proposal(id: string, replaces?: string) {
  const reviewUrl = "https://example.test/business/proposed/" + id;
  const preview: Preview = {
    title: "Fence quote", from: "Sample Fencing", sub: "For Pat Reed", blocks: [], footer: "", reviewUrl,
    form: {
      fills: [
        { kind: "text", page: 1, x: 40, y: 340, w: 160, h: 18, text: "Unit 43B <West>", lines: ["Unit 43B <West>"], size: 12 },
        { kind: "check", page: 1, x: 205, y: 340, w: 18, h: 18 },
      ],
      proposalId: id, signers: [{ id: "buyer", name: "Pat Reed" }],
      pages: [{ page: 1, width: 612, height: 792 }], places: replaces ? [signature] : [signature, date], spots: [],
      pdfUrl: "https://example.test/form/quote.pdf", pdfjs: "data:text/javascript,", worker: "data:text/javascript,",
    },
  };
  return { proposalId: id, replaces, sent: false, reviewUrl, preview };
}

async function edit(t: TestContext) {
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
  page.setDefaultTimeout(3000);
  await page.route("**/*", (route: any) => route.abort());
  await page.setContent(PREVIEW_HTML);
  await page.evaluate((initial: unknown) => {
    window.addEventListener("message", ({ data }) => {
      if (data.method === "tools/call") (window as any).saveRequest = data;
    });
    window.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: initial } }, "*");
  }, proposal("first"));
  await page.getByTitle("Pat Reed: date").click();
  assert.deepEqual(await page.locator(".entries text").allTextContents(), ["Unit 43B <West>", "✓"]);
  const save = page.getByRole("button", { name: "Save places" });
  const review = page.getByRole("button", { name: "Review and send" });
  assert.equal(await review.isVisible(), false);
  const reply = async (body: object) => {
    await page.waitForFunction(() => (window as any).saveRequest);
    return page.evaluate((body: object) => {
      const { id, params } = (window as any).saveRequest;
      delete (window as any).saveRequest;
      window.postMessage({ jsonrpc: "2.0", id, ...body }, "*");
      return params;
    }, body);
  };
  return { page, save, review, reply };
}

test("the sender keeps unsaved signature places until the host confirms the replacement proposal", async t => {
  const card = await edit(t);
  if (!card) return;
  const { page, save, review, reply } = card;
  const stale = proposal("second", "first");
  stale.preview.form!.places = [date];
  for (const failure of [
    { error: { code: -32603, message: "Host denied the call." } },
    { result: {} },
    { result: { isError: true, structuredContent: proposal("second", "first") } },
    { result: { structuredContent: proposal("second", "different") } },
    { result: { structuredContent: stale } },
  ]) {
    await save.click();
    const params = await reply(failure);
    assert.deepEqual(params, { name: "set_places", arguments: { proposalId: "first", places: [signature] } });
    await page.getByText(/couldn’t confirm/i).waitFor();
    assert.ok(await save.isEnabled());
    assert.equal(await review.isVisible(), false);
  }
  await save.click();
  await reply({ result: { structuredContent: proposal("second", "first") } });
  await review.waitFor();
  assert.equal(await save.isVisible(), false);
});

test("a missing host reply unlocks edits and a late reply cannot replace them", async t => {
  const card = await edit(t);
  if (!card) return;
  const { page, save, review, reply } = card;
  await page.clock.install();
  await save.click();
  await page.waitForFunction(() => (window as any).saveRequest);
  assert.ok(await save.isDisabled());
  await page.clock.fastForward(31000);
  await page.getByText(/couldn’t confirm/i).waitFor();
  assert.ok(await save.isEnabled());
  await page.getByTitle("Pat Reed: signature").click();
  await reply({ result: { structuredContent: proposal("second", "first") } });
  await page.getByText(/nowhere to sign/).waitFor();
  assert.ok(await save.isVisible());
  assert.equal(await review.isVisible(), false);
});

test("the native host can retry a failed save and replay globals without losing edits or restoring a retired proposal", async t => {
  const card = await edit(t);
  if (!card) return;
  const { page, save, review } = card;
  await page.evaluate((initial: unknown) => {
    (window as any).openai = { toolOutput: initial, callTool() { throw new Error("Host unavailable"); } };
    window.dispatchEvent(new Event("openai:set_globals"));
  }, proposal("first"));
  assert.ok(await save.isVisible());
  await save.click();
  await page.getByText(/couldn’t confirm/i).waitFor();
  await page.evaluate((updated: unknown) => {
    (window as any).openai.callTool = async () => ({ structuredContent: updated });
    (window as any).openai.openExternal = ({ href }: { href: string }) => { (window as any).opened = href; };
  }, proposal("second", "first"));
  await save.click();
  await review.waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event("openai:set_globals")));
  await review.click();
  assert.equal(await page.evaluate(() => (window as any).opened), proposal("second").reviewUrl);
});
