// Libraries only some requests need (drawing, reading and sealing PDFs, sending mail) are most of
// the function, and reading them in was most of a cold start (about 250 ms of 300 locally). They
// go in a second file, later.js, read the first time something of them is used: a page or a tool
// call that draws no PDF and sends no mail starts without them. One file, so they share one pdf-lib.
//
// Nothing of them may be used while modules load (a colour made with pdf-lib's rgb() at the top of
// a file, a class that extends one of theirs): that would read later.js at every start again.
// test/bundle.test.ts checks both that it isn't read at start and that PDFs still draw and seal.

import { createRequire } from "node:module";

import { build, type Plugin } from "esbuild";

export const LATER = [
  "pdf-lib",
  "@pdf-lib/fontkit",
  "node-forge",
  "nodemailer",
  "@signpdf/signpdf",
  "@signpdf/placeholder-pdf-lib",
  "@signpdf/utils",
  "pdfjs-dist/legacy/build/pdf.mjs",
  "pdfjs-dist/legacy/build/pdf.worker.mjs",
];

const core = new URL("../../packages/core/src/", import.meta.url).pathname;
const filter = new RegExp(`^(${LATER.map((name) => name.replace(/[/.]/g, "\\$&")).join("|")})$`);

/** Bundles the libraries into one file, each behind a function that reads it. */
export async function buildLater(outfile: string) {
  await build({
    stdin: { contents: `module.exports = {\n${LATER.map((name) => `  ${JSON.stringify(name)}: () => require(${JSON.stringify(name)}),`).join("\n")}\n};`, resolveDir: core, loader: "js" },
    outfile,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    minifyWhitespace: true,
    minifySyntax: true,
    legalComments: "none",
    define: { "import.meta.url": "undefined", "import.meta.resolve": "undefined" },
    logLevel: "warning",
  });
}

/** A library's names, read here at build time. */
async function namesOf(name: string) {
  const real = createRequire(`${core}x.js`).resolve(name);
  const mod = name.endsWith(".mjs") ? await import(real) : createRequire(real)(real);
  return Object.keys(mod).filter((key) => key !== "__esModule" && key !== "default");
}

/** In the main file, each library is a stand-in with its names, each handed over from later.js when first used.
 * The main build marks "./later.js" external, and later.js goes beside it. */
export const loadLater: Plugin = {
  name: "load-later",
  setup(on) {
    // Named .cjs whatever the library's own name, so the stand-in is always read as CommonJS.
    on.onResolve({ filter }, (args) => ({ path: `${args.path}.cjs`, namespace: "later" }));
    on.onLoad({ filter: /.*/, namespace: "later" }, async (args) => {
      const name = args.path.slice(0, -".cjs".length);
      return { loader: "js", contents: standIn(name, await namesOf(name)) };
    });
  },
};

function standIn(library: string, exported: string[]) {
  return `let real;
const load = () => (real ??= require("./later.js")[${JSON.stringify(library)}]());
const names = {};
for (const name of ${JSON.stringify(exported)}) Object.defineProperty(names, name, { enumerable: true, get: () => load()[name] });
Object.defineProperty(names, "default", { enumerable: true, get: () => { const mod = load(); return mod && mod.__esModule && "default" in mod ? mod.default : mod; } });
module.exports = names;`;
}
