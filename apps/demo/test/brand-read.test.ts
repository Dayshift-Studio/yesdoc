import assert from "node:assert/strict";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { brandCss, brandLook, checkDoc, drawVersion, freezeDoc, keepBrand, pdfLook, settleBrand, wordmarkSvg } from "@yesdoc/core";
import { browserEndpoint, brandFromReading, cdpReader, drawnMarks, pullSite, type Reading } from "../src/brand-read.ts";
import { Html, sheeted } from "../src/html.ts";

/** Dayshift Studio's site as the browser drew it on 2026-12-05: a text wordmark with a blue dot, navy bands. */
const dayshift: Reading = {
  url: "https://dayshift.studio/",
  name: "dayshift.studio",
  page: "#fbfbf7",
  ink: "#1b2130",
  muted: "#5b6170",
  accent: "#2342c9",
  stage: "#1b2130",
  radius: 8,
  display: { family: "Schibsted Grotesk", weight: 800, tracking: -0.045 },
  body: { family: "Inter" },
  logo: {
    kind: "text",
    parts: [
      { text: "dayshift", color: "#1b2130", weight: 800 },
      { text: ".", color: "#2342c9", weight: 800 },
      { text: "studio", color: "#1b2130", weight: 400 },
    ],
    family: "Schibsted Grotesk",
    tracking: -0.045,
    w: 224,
    h: 42,
  },
};

const blobs = new Map<string, Uint8Array>();
const put = async (bytes: Uint8Array) => {
  const sha = createHash("sha256").update(bytes).digest("hex");
  blobs.set(sha, bytes);
  return sha;
};
const offline: typeof fetch = async () => new Response("", { status: 404 });

test("a reading becomes a brand: the drawn wordmark, the dark band, the headline face", async () => {
  const pulled = await brandFromReading(dayshift, { fetch: offline, put });
  const brand = pulled.brand;
  assert.equal(brand.name, "dayshift.studio");
  assert.equal(brand.accent, "#2342c9");
  assert.equal(brand.stage, "#1b2130");
  assert.equal(brand.radius, 8);
  assert.equal(brand.font?.family, "Schibsted Grotesk");
  assert.equal(brand.font?.weight, 800);
  assert.deepEqual(
    brand.wordmark?.parts.map((p) => p.text),
    ["dayshift", ".", "studio"],
  );
  assert.ok(pulled.found.includes("logo"));
});

test("the wordmark is drawn on the cover in light type, its coloured dot kept", async () => {
  const brand = settleBrand((await brandFromReading(dayshift, { fetch: offline, put })).brand);
  const svg = wordmarkSvg(brand, undefined, brand.stage) ?? "";
  assert.match(svg, /<svg[^>]+viewBox/);
  assert.match(svg, /dayshift/);
  const fills = [...svg.matchAll(/fill="(#[0-9a-f]{6})"/gi)].map((m) => m[1]);
  assert.equal(fills.length, 3);
  assert.equal(fills[0], fills[2], "the letters share one light colour");
  assert.notEqual(fills[1], fills[0], "the dot keeps its own colour");
  assert.doesNotMatch(svg, /fill="#1b2130"/i, "dark letters turn light on the dark cover");
});

test("a brand is worn as letterhead: its wordmark and one rule in its colour, never the page, the buttons or the answers", async () => {
  const brand = settleBrand((await brandFromReading(dayshift, { fetch: offline, put })).brand);
  const css = brandCss(brand, "/brand/x");
  assert.match(css, /--letterhead: /);
  assert.match(css, /url\("\/brand\/x\/wordmark"\)/);
  assert.doesNotMatch(css, /--stage|\.next|button|--paper|--bg|accent-color/);
});

test("a light logo sits on a slim band of the brand's colour, and nothing else turns over", () => {
  const brand = settleBrand({ name: "Blue Co", ink: "#0a1a3a", accent: "#003da6", paper: "#ffffff", letterhead: "band", band: "#003da6", logo: { blob: "a".repeat(64), type: "image/png", w: 400, h: 100 } });
  const css = brandCss(brand, "/brand/x");
  assert.match(css, /\.doc-head \.from \{[^}]*background-color: #003da6/);
  assert.doesNotMatch(css, /\.next|button/);
});

test("sheeted wraps everything after the title in the sheet, and nothing else", () => {
  const page = `<main><article class="paper"><header class="doc-head"><h1>T</h1></header><p>one</p><form>two</form></article></main>`;
  assert.equal(sheeted(new Html(page)).text, `<main><article class="paper"><header class="doc-head"><h1>T</h1></header><div class="sheet"><p>one</p><form>two</form></div></article></main>`);
  assert.equal(sheeted(new Html("<main>nothing here</main>")).text, "<main>nothing here</main>");
});

test("without a browser, or when it fails, the brand still comes from the HTML", async () => {
  const html = `<html><head><title>Acme Plumbing</title><meta name="theme-color" content="#0b5"></head><body><h1>Acme</h1></body></html>`;
  const site: typeof fetch = async () => new Response(html, { headers: { "content-type": "text/html" } });
  const broken = async () => {
    throw new Error("down");
  };
  const pulled = await pullSite("acme-plumbing.com", { reader: broken, fetch: site, put });
  assert.equal(pulled.brand.name, "Acme Plumbing");
  assert.equal(pulled.via, "html");
  assert.equal(pulled.browserError, "Error: down");
});

/** The names in these tests resolve to a public address, without asking real DNS. */
const publicName = async () => [{ address: "93.184.216.34" }];

test("a browser that can't be reached fails at once, saying so, with no key in what it says", async () => {
  const reader = cdpReader("ws://127.0.0.1:9/?token=secret123", { timeoutMs: 5000, lookup: publicName });
  const html = `<html><head><title>Acme Plumbing</title></head><body><h1>Acme</h1></body></html>`;
  const site: typeof fetch = async () => new Response(html, { headers: { "content-type": "text/html" } });
  const started = Date.now();
  const pulled = await pullSite("acme-plumbing.com", { reader, fetch: site, put });
  assert.ok(Date.now() - started < 4000);
  assert.equal(pulled.via, "html");
  assert.match(pulled.browserError ?? "", /isn't answering|closed the connection/);
  assert.doesNotMatch(pulled.browserError ?? "", /secret123/);
});

/** A real browser reading a page served here, as the hosted one reads a business's site. */
const chrome = [process.env.CHROME, "/opt/pw-browsers/chromium", "/usr/bin/google-chrome"].find((path) => path && existsSync(path));

test("a browser reads the site as drawn: header wordmark, band, headline face, filled button", { skip: !chrome && "no Chrome here" }, async () => {
  const page = `<!doctype html><html><head><title>Home | Northwind Roofing</title><style>
    body { margin: 0; background: #fbf8f1; color: #222; font-family: Georgia, serif; }
    header { display: flex; justify-content: space-between; padding: 20px 40px; background: #fbf8f1; }
    header a.home { text-decoration: none; font: 700 26px/1 Arial, sans-serif; color: #14213d; letter-spacing: -0.5px; }
    header a.home b { color: #e4572e; }
    .hero { background: #14213d; color: #fff; padding: 80px 40px; }
    h1 { font: 800 56px/1.05 Arial, sans-serif; letter-spacing: -1.6px; margin: 0; }
    h2 { font: 700 32px/1.1 Arial, sans-serif; color: #14213d; }
    p { color: #555; max-width: 40em; }
    .cta { display: inline-block; padding: 14px 28px; background: #e4572e; color: #fff; border-radius: 6px; text-decoration: none; }
  </style></head><body>
    <header><a class="home" href="/">northwind<b>.</b>roofing</a><nav><a href="/work">Work</a></nav></header>
    <section class="hero"><h1>Roofs that outlast the mortgage.</h1><p style="color:#ccd">Since 1998.</p><a class="cta" href="/quote">Get a quote</a></section>
    <main style="padding: 40px"><h2>What we do</h2><p>Asphalt, cedar and metal roofs for homes across the valley, installed by our own crews and backed for twenty-five years.</p></main>
  </body></html>`;
  const server: Server = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(page));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const port = (server.address() as { port: number }).port;
  let browser: ChildProcess | undefined;
  try {
    browser = spawn(chrome!, [
      "--headless=new",
      "--no-sandbox",
      "--remote-debugging-port=0",
      // The page here is plain http; keep Chrome from trying https first.
      "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeV2",
      `--user-data-dir=${mkdtempSync(join(tmpdir(), "yesdoc-chrome-"))}`,
      // The page is served here, under a public-looking name.
      `--host-resolver-rules=MAP northwind-roofing.com 127.0.0.1:${port}`,
      "about:blank",
    ]);
    const endpoint = await new Promise<string>((done, fail) => {
      let seen = "";
      browser!.stderr!.on("data", (chunk) => {
        seen += String(chunk);
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
        if (m) done(m[1]!);
      });
      setTimeout(() => fail(new Error("Chrome didn't start: " + seen.slice(0, 400))), 15_000);
    });
    const reading = await cdpReader(endpoint, { lookup: publicName })(new URL("http://northwind-roofing.com/"));
    assert.equal(reading.url, "http://northwind-roofing.com/");
    assert.equal(reading.page, "#fbf8f1");
    assert.equal(reading.accent, "#e4572e");
    assert.equal(reading.stage, "#14213d");
    assert.equal(reading.radius, 6);
    assert.equal(reading.display?.family, "Arial");
    assert.equal(reading.display?.weight, 800);
    assert.equal(reading.name, "northwind.roofing");
    assert.equal(reading.ink, "#14213d", "ink comes from type set on the page, not the white headline on the band");
    assert.equal(reading.logo?.kind, "text");
    if (reading.logo?.kind === "text") {
      assert.deepEqual(
        reading.logo.parts.map((p) => [p.text, p.color]),
        [
          ["northwind", "#14213d"],
          [".", "#e4572e"],
          ["roofing", "#14213d"],
        ],
      );
    }
    // Every mark is tagged and drawn alone, on nothing: the name set in type comes back as a picture of itself.
    assert.equal(reading.marks?.[0]?.how, "home");
    assert.equal(reading.marks?.[0]?.kind, "text");
    assert.ok(reading.shots?.screen, "the first screen, for a judge with eyes");
    const drawn = drawnMarks(reading);
    assert.equal(drawn.length, 1);
    assert.ok(drawn[0]!.pw > 200 && drawn[0]!.ph > 40, "drawn at more than its size");
    assert.ok(reading.colors?.some((one) => one.role === "logo" && one.color === "#e4572e"), "its orange dot is seen as the logo's");
    assert.ok(reading.colors?.some((one) => one.role === "button" && one.color === "#e4572e"));
    assert.ok(reading.faces?.some((one) => one.role === "display" && one.family === "Arial"));
    const pulled = await brandFromReading(reading, { fetch: offline, put });
    assert.equal(pulled.brand.logo?.type, "image/png");
    assert.equal(pulled.brand.stage, "#14213d");
    assert.equal(pulled.brand.accent, "#e4572e");
    assert.ok(pulled.brand.logoOnDark, "a light version of the dark wordmark for the spine");
  } finally {
    browser?.kill();
    server.close();
  }
});

test("the chat card gets the same spine as the page: its colour and the wordmark drawn for it", async () => {
  const brand = settleBrand((await brandFromReading(dayshift, { fetch: offline, put })).brand);
  const look = brandLook(brand, "https://yesdoc.dev/brand/x");
  assert.equal(look.stage, "#1b2130");
  assert.equal(look.onStage, "#ffffff");
  assert.equal(look.logo, "https://yesdoc.dev/brand/x/wordmark-on-stage");
  assert.equal(look.logoWide, true);
});

test("the PDF opens on the same letterhead: the wordmark, the title and who it is for", async () => {
  const blobs = new Map<string, Uint8Array>();
  const store = {
    putBlob: async (bytes: Uint8Array) => {
      const sha = createHash("sha256").update(bytes).digest("hex");
      blobs.set(sha, bytes);
      return sha;
    },
    getBlob: async (sha: string) => blobs.get(sha),
  };
  const { brand } = await brandFromReading(dayshift, { fetch: offline, put: store.putBlob });
  const { sha } = await keepBrand(store as never, brand);
  const look = await pdfLook(store as never, sha);
  assert.ok(look?.wordmark);
  const doc = checkDoc({
    yesdoc: 1,
    id: "pdf-cover",
    title: "Kitchen refresh",
    date: "2026-12-05",
    from: { name: "Dayshift Studio" },
    to: { name: "Dana Harris" },
    currency: "CAD",
    parts: [{ kind: "lines", id: "work", items: [{ id: "cabinets", text: "Cabinet refacing", qty: 1, unitCents: 480000 }] }],
    signers: [{ id: "s1", name: "Dana Harris", email: "dana@example.com" }],
  } as never);
  const made = freezeDoc(doc, {}, 1);
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-pdf-"));
  writeFileSync(join(dir, "v.pdf"), await drawVersion(made.frozen, made.fingerprint, undefined, look));
  const { stdout } = await promisify(execFile)("pdftotext", ["-layout", join(dir, "v.pdf"), "-"]);
  assert.match(stdout, /dayshift\s*\.\s*studio/);
  assert.match(stdout, /Kitchen refresh/);
  assert.match(stdout, /Prepared for Dana Harris by Dayshift Studio/);
  assert.match(stdout, /Dana Harris/);
});

test("the browser's address is taken however it was pasted", () => {
  const want = "wss://production-sfo.browserless.io/?token=abc123def456ghi789";
  assert.equal(browserEndpoint("wss://production-sfo.browserless.io?token=abc123def456ghi789"), want);
  assert.equal(browserEndpoint(" 'wss://production-sfo.browserless.io?token=abc123def456ghi789' "), want);
  assert.equal(browserEndpoint("YESDOC_BROWSER_WS=wss://production-sfo.browserless.io?token=abc123def456ghi789"), want);
  assert.equal(browserEndpoint("https://production-sfo.browserless.io?token=abc123def456ghi789"), want);
  assert.equal(browserEndpoint("production-sfo.browserless.io?token=abc123def456ghi789"), want);
  assert.equal(browserEndpoint("abc123def456ghi789"), want);
  assert.equal(browserEndpoint("ws://127.0.0.1:9222/devtools/browser/x"), "ws://127.0.0.1:9222/devtools/browser/x");
  assert.equal(browserEndpoint("not a url"), undefined);
});
