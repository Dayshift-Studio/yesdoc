// The chat card for the business's assistant, drawn while the model is still
// writing the call: from the arguments as they grow, then from the result.

import assert from "node:assert/strict";
import test from "node:test";

import { PREVIEW_HTML } from "../src/preview-view.ts";

/** The arguments of a call as a host hands them over while they stream: each a longer piece, mended into JSON. */
const growing = [
  { document: { title: "Kitchen renovation" } },
  { document: { title: "Kitchen renovation", from: { name: "Birch & Line" }, to: { name: "Priya Shah" }, currency: "CAD", parts: [{ kind: "text", id: "scope", text: "Take out the old kitchen" }] } },
  {
    document: {
      title: "Kitchen renovation",
      from: { name: "Birch & Line" },
      to: { name: "Priya Shah" },
      currency: "CAD",
      parts: [
        { kind: "text", id: "scope", text: "Take out the old kitchen and fit a new one." },
        { kind: "lines", id: "price", items: [{ id: "lam", text: "Laminate counters", qty: 1, unitCents: 1850000, kind: "choice", group: "counters" }, { id: "quartz", text: "Quartz" }] },
        { kind: "choice", id: "start", ask: "When should we start?", options: [{ id: "jan", text: "Early January" }] },
        { kind: "text", id: "x", text: "<img src=x onerror=alert(1)>" },
      ],
    },
  },
];

test("in a browser, the card draws the agreement as the model writes it, then the server's drawing replaces it", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<iframe id="app" style="width:640px;height:900px"></iframe><script>
    const frame = document.getElementById("app");
    window.ready = false;
    window.tell = (method, params) => frame.contentWindow.postMessage({ jsonrpc: "2.0", method, params }, "*");
    window.addEventListener("message", (event) => {
      const m = event.data; if (!m || m.jsonrpc !== "2.0") return;
      if (m.method === "ui/initialize") frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, result: { hostContext: { theme: "light" } } }, "*");
      else if (m.method === "ui/notifications/initialized") window.ready = true;
    });
  </script>`);
  await page.evaluate((html: string) => ((document.getElementById("app") as HTMLIFrameElement).srcdoc = html), PREVIEW_HTML);
  await page.waitForFunction(() => (window as any).ready);
  const app = page.frameLocator("#app");
  const tell = (method: string, params: unknown) => page.evaluate(([m, p]: readonly [string, unknown]) => (window as any).tell(m, p), [method, params] as const);

  await tell("ui/notifications/tool-input-partial", { arguments: growing[0] });
  await app.locator("h1").filter({ hasText: "Kitchen renovation" }).waitFor();
  assert.match(await app.locator(".status").innerText(), /Writing/);

  await tell("ui/notifications/tool-input-partial", { arguments: growing[1] });
  await app.getByText("Take out the old kitchen").waitFor();
  await tell("ui/notifications/tool-input-partial", { arguments: growing[2] });
  await app.getByText("When should we start?").waitFor();
  assert.match(await app.locator("table.lines").innerText(), /Laminate counters[\s\S]*\$18,500\.00/);
  // A line still being written, with no price yet, is drawn without one.
  assert.match(await app.locator("table.lines").innerText(), /Quartz/);
  // Nothing is added up while it is written.
  assert.equal(await app.locator(".totals").count(), 0);
  // What the model writes is text, never markup.
  assert.equal(await app.locator("#root img, #root script").count(), 0);

  // The result replaces the sketch, and a late piece of input doesn't undo it.
  await tell("ui/notifications/tool-result", { structuredContent: { preview: { title: "Kitchen renovation", from: "Birch & Line", sub: "for Priya Shah", status: "A check only.", blocks: [{ kind: "text", text: "Checked." }], totals: [{ label: "Total as it starts", value: "$19,425.00", total: true }], footer: "Done." } } });
  await app.getByText("Checked.").waitFor();
  await tell("ui/notifications/tool-input", { arguments: growing[2] });
  await page.waitForTimeout(150);
  assert.equal(await app.getByText("When should we start?").count(), 0);
  assert.match(await app.locator(".totals").innerText(), /\$19,425\.00/);

  // Missing details belong to the sender. The draft can't look like a signed agreement.
  await page.locator("iframe").evaluate((frame: HTMLIFrameElement) => { frame.style.width = "310px"; });
  await tell("ui/notifications/tool-result", { structuredContent: { preview: {
    title: "Cedar fence", from: "West End Fence", sub: "For Alex", needs: ["Signer name and email"], omitted: 1,
    blocks: [{ kind: "lines", items: [{ text: "Cedar".repeat(28), amount: "$4,600.00", detail: "80 ft × $57.50", tags: [] }] }],
    currency: "CAD", totals: [{ label: "Partial total", value: "$4,600.00", total: true }],
    liveUrl: "https://example.test/live/draft", footer: "Add the missing details in chat.",
  } } });
  await app.getByText("Cedar fence").waitFor();
  const draft = await app.locator("body").innerText();
  assert.equal(await app.locator(".letter-state").innerText(), "Incomplete draft");
  assert.doesNotMatch(draft, /Not sent|Signed/i);
  assert.match(draft, /Signer name and email/);
  assert.match(draft, /1 section omitted/);
  assert.match(draft, /80 ft × \$57.50/);
  assert.match(draft, /CAD/);
  assert.ok(await app.getByRole("button", { name: "Open draft" }).isVisible());
  assert.equal(await app.locator("#review").count(), 0);
  assert.ok(await app.locator("html").evaluate((node: HTMLElement) => node.scrollWidth <= node.clientWidth));
});

test("in a browser, an edit to a live draft shows its moves as they are written", async (t) => {
  let chromium;
  try {
    const found = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    ({ chromium } = found.default ?? found);
  } catch {
    return t.skip("no browser here");
  }
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<iframe id="app" style="width:640px;height:700px"></iframe><script>
    const frame = document.getElementById("app");
    window.ready = false;
    window.tell = (method, params) => frame.contentWindow.postMessage({ jsonrpc: "2.0", method, params }, "*");
    window.addEventListener("message", (event) => {
      const m = event.data; if (!m || m.jsonrpc !== "2.0") return;
      if (m.method === "ui/initialize") frame.contentWindow.postMessage({ jsonrpc: "2.0", id: m.id, result: { hostContext: {} } }, "*");
      else if (m.method === "ui/notifications/initialized") window.ready = true;
    });
  </script>`);
  await page.evaluate((html: string) => ((document.getElementById("app") as HTMLIFrameElement).srcdoc = html), PREVIEW_HTML);
  await page.waitForFunction(() => (window as any).ready);
  const app = page.frameLocator("#app");
  await page.evaluate((args: unknown) => (window as any).tell("ui/notifications/tool-input-partial", { arguments: args }), {
    draftId: "q9XRcYjNOggMYDb1bm1HKA",
    moves: [
      { op: "set", id: "dep", fields: { percent: 2500 } },
      { op: "set", id: "quartz", fields: { unitCents: 2390000 } },
      { op: "add_line", to: "price", line: { id: "lights", text: "Under-cabinet lighting", qty: 1, unitCents: 120000, kind: "optional" } },
      { op: "remove", id: "rush" },
    ],
  });
  await app.getByText("Under-cabinet lighting").waitFor();
  const changing = await app.locator(".changes").innerText();
  assert.match(changing, /quartz: price to \$23,900\.00/);
  assert.match(changing, /dep: share to 25%/);
  assert.match(changing, /Taking out rush/);
  assert.match(await app.locator(".status").innerText(), /Editing the live agreement/);
  await page.evaluate(() => (window as any).tell("ui/notifications/tool-result", { isError: true, content: [{ type: "text", text: "internal.error" }] }));
  await app.getByRole("alert").waitFor({ timeout: 1500 });
  assert.doesNotMatch(await app.locator("body").innerText(), /internal.error|Editing the live agreement|Under-cabinet/);
});
