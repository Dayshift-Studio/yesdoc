// Builds what Vercel deploys, as its Build Output: one Node function that
// takes every request. Run with `npm run build` in apps/cloud.
//
// The app reads no files as it runs there, so the pages' files (styles,
// scripts, the browser verifier, the schema) are read here and bundled in.

import { mkdir, rm, writeFile } from "node:fs/promises";

import { build } from "esbuild";

import { readAssets } from "@yesdoc/demo/src/app.ts";

const here = (path: string) => new URL(path, import.meta.url);
const out = here(".vercel/output/");
const fn = new URL("functions/index.func/", out);

await rm(out, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await mkdir(here(".build/"), { recursive: true });
await writeFile(here(".build/assets.json"), JSON.stringify(await readAssets()));
await writeFile(here(".build/entry.ts"), 'import assets from "./assets.json";\nimport { vercelHandler } from "../src/vercel.ts";\n\nexport default vercelHandler(assets);\n');

await build({
  entryPoints: [here(".build/entry.ts").pathname],
  outfile: new URL("index.js", fn).pathname,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  // The app only reads files when it is not handed them; here it always is.
  define: { "import.meta.url": "undefined", "import.meta.resolve": "undefined" },
  logLevel: "warning",
});

// The bundle is CommonJS, whatever a package.json further up says.
await writeFile(new URL("package.json", fn), JSON.stringify({ type: "commonjs" }));
await writeFile(new URL(".vc-config.json", fn), JSON.stringify({ runtime: "nodejs22.x", handler: "index.js", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 30 }, null, 2));
await writeFile(new URL("config.json", out), JSON.stringify({ version: 3, routes: [{ src: "/(.*)", dest: "/index" }] }, null, 2));
console.log("Built .vercel/output: one function, every route.");
