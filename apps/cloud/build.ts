// Builds what Vercel deploys, as its Build Output: static files served straight
// from Vercel's edge CDN, and one Node function for dynamic routes.
// Run with `npm run build` in apps/cloud.

import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";

import { build, transform } from "esbuild";

import { BINARY, readAssets } from "@yesdoc/demo/src/app.ts";

import { buildLater, loadLater } from "./later.ts";

const here = (path: string) => new URL(path, import.meta.url);
const out = here(".vercel/output/");
const fn = new URL("functions/index.func/", out);
const stat = new URL("static/static/", out);
const pub = new URL("../demo/public/", import.meta.url);

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await mkdir(new URL("pdfjs/", stat), { recursive: true });
await mkdir(new URL("verify/", stat), { recursive: true });
await mkdir(here(".build/"), { recursive: true });

const assets = await readAssets();

// Every file in apps/demo/public/ (styles, scripts, icons, fonts, OG image) goes to Vercel's static CDN.
// The front page's styles and scripts are minified on the way (whitespace and syntax
// only: names are kept, since classic scripts share globals). The function's copies
// stay as written. The app's two stylesheets are minified too; its scripts could join once checked.
const SITE = new Set(["navigation.css", "navigation.js", "site.css", "home.css", "review-demo.js", "review-demo.css", "site.js", "home.js", "style.css", "app.css"]);
for (const entry of await readdir(pub)) {
  if (entry.endsWith(".txt")) continue;
  const loader = !SITE.has(entry) ? undefined : entry.endsWith(".css") ? "css" : "js";
  const bytes = await readFile(new URL(entry, pub));
  if (!loader) {
    await writeFile(new URL(entry, stat), bytes);
    continue;
  }
  const { code } = await transform(bytes.toString("utf8"), { loader, minifyWhitespace: true, minifySyntax: true, legalComments: "none", target: loader === "css" ? ["chrome111", "safari16.4", "firefox128"] : "es2022", logLevel: "warning" });
  await writeFile(new URL(entry, stat), code);
}
for (const [name, source] of Object.entries(assets.pdfjs ?? {})) await writeFile(new URL(`pdfjs/${name}`, stat), source);
for (const [name, source] of Object.entries(assets.verify)) await writeFile(new URL(`verify/${name}`, stat), source);

// Keep only small text fallbacks in the function bundle; the sample card needs one inline font. Other fonts, og.png and pdf.js (~4 MB) live on the CDN.
await writeFile(here(".build/assets.json"), JSON.stringify({ static: assets.static, binary: { "signature.woff2": assets.binary!["signature.woff2"] }, verify: assets.verify, schema: assets.schema }));
await writeFile(here(".build/entry.ts"), 'import assets from "./assets.json";\nimport { vercelHandler } from "../src/vercel.ts";\n\nexport default vercelHandler(assets);\n');

// PDF and mail libraries go in a second file, read only when first used (see later.ts).
await buildLater(new URL("later.js", fn).pathname);

await build({
  entryPoints: [here(".build/entry.ts").pathname],
  plugins: [loadLater],
  external: ["./later.js"],
  outfile: new URL("index.js", fn).pathname,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  minifyWhitespace: true,
  minifySyntax: true,
  legalComments: "none",
  // The app only reads files when it is not handed them; here it always is.
  define: { "import.meta.url": "undefined", "import.meta.resolve": "undefined" },
  logLevel: "warning",
});

const binaryExt = [...new Set(Object.keys(BINARY).map((name) => name.split(".").pop()!))].join("|");
const baseSec = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };

// The bundle is CommonJS, whatever a package.json further up says.
await writeFile(new URL("package.json", fn), JSON.stringify({ type: "commonjs" }));
// Long enough for a summary: two model calls of up to a minute each (READ_TIMEOUT_MS), and the reads around them.
await writeFile(new URL(".vc-config.json", fn), JSON.stringify({ runtime: "nodejs22.x", handler: "index.js", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 150 }, null, 2));
await writeFile(
  new URL("config.json", out),
  JSON.stringify(
    {
      version: 3,
      // Reminders. Once a day works on every Vercel plan. The second run picks up what the first missed.
      crons: ["0 15 * * *", "0 17 * * *"].map((schedule) => ({ path: "/scheduled/reminders", schedule })),
      // Where several routes match, the last one's headers win, so the general rule goes first.
      routes: [
        { src: "^/static/(.*)$", headers: { ...baseSec, "Cache-Control": "public, max-age=300, stale-while-revalidate=86400" }, continue: true },
        { src: "^/static/pdfjs/(.*)$", headers: { ...baseSec, "Cache-Control": "public, max-age=86400", "Access-Control-Allow-Origin": "*" }, continue: true },
        { src: `^/static/.*\\.(${binaryExt})$`, headers: { ...baseSec, "Cache-Control": "public, max-age=604800" }, continue: true },
        // App pages link to their styles and scripts as /static/<name>?v=<hash of the file>: that link always names the same bytes.
        { src: "^/static/[a-z-]+\\.(css|js)$", has: [{ type: "query", key: "v" }], headers: { ...baseSec, "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
        { handle: "filesystem" },
        { src: "/(.*)", dest: "/index" },
      ],
    },
    null,
    2,
  ),
);
console.log("Built .vercel/output: static files on CDN, dynamic routes on one function.");
