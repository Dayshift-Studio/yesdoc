// This is deliberately a CLI, never a route on the host. Report aggregates
// only. Suppress exceptions which could include private agreement links.
import { ConvexHttpClient } from "convex/browser";
import { SqliteStore } from "@yesdoc/core";
import { sqliteDocIndex } from "@yesdoc/demo/src/docs.ts";
import { ConvexStore } from "./src/convex-store.ts";
import { launchReport } from "./src/launch-report.ts";

async function main() {
  const args = process.argv.slice(2);
  const restore = args.includes("--verify-restore");
  if (args[0] === "--sqlite" && args[1]) {
    const store = new SqliteStore(args[1], { readOnly: true });
    try {
      store.db.exec("BEGIN");
      const result = store.db.prepare("PRAGMA quick_check").get();
      if (result?.quick_check !== "ok") throw Error();
      return await launchReport(store, sqliteDocIndex(store.db, { readOnly: true }), Date.now(), restore);
    } finally {
      store.close();
    }
  }
  const { CONVEX_URL, YESDOC_STORE_KEY } = process.env;
  if (args[0] === "--cloud" && CONVEX_URL && YESDOC_STORE_KEY) {
    const store = new ConvexStore(new ConvexHttpClient(CONVEX_URL, { logger: false }), YESDOC_STORE_KEY);
    return launchReport(store, store.docIndex(), Date.now(), restore);
  }
  console.error("Use --sqlite <database file> or --cloud with CONVEX_URL and YESDOC_STORE_KEY. Add --verify-restore on a restored copy.");
  process.exitCode = 2;
}

try {
  const summary = await main();
  if (summary) {
    console.log(JSON.stringify(summary, null, 2));
    if (process.argv.includes("--alert") && summary.activity.needsRetry) process.exitCode = 1;
  }
} catch {
  console.error(
    "Report unavailable. Check the source, schema, pilot limit (1,000 documents), log chains, versions and sealed files. No private data was printed.",
  );
  process.exitCode = 2;
}
