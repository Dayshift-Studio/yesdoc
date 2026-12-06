// Builds what npm publishes: one file for the library, one for the command,
// both with no dependencies, plus types, the schema file and the Agent Skill.
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const here = (p) => new URL(p, import.meta.url).pathname;
rmSync(here("dist"), { recursive: true, force: true });
const common = { bundle: true, format: "esm", target: "es2022", legalComments: "none", logLevel: "warning" };
await build({ ...common, entryPoints: [here("src/index.ts")], outfile: here("dist/index.js"), platform: "neutral" });
await build({ ...common, entryPoints: [here("src/bin.ts")], outfile: here("dist/cli.js"), platform: "node" });
copyFileSync(here("../schema/yesdoc.schema.json"), here("dist/yesdoc.schema.json"));
copyFileSync(here("../../skills/yesdoc/SKILL.md"), here("dist/SKILL.md"));
execFileSync("npx", ["tsc", "-p", here("tsconfig.build.json")], { stdio: "inherit" });

// Declarations keep the source's ".ts" imports; point them at the ".js" names npm users resolve.
for (const file of readdirSync(here("dist/types"), { recursive: true })) {
  if (!String(file).endsWith(".d.ts")) continue;
  const path = here(`dist/types/${file}`);
  writeFileSync(path, readFileSync(path, "utf8").replace(/(from\s+"\.{1,2}\/[^"]+)\.ts"/g, '$1.js"'));
}
