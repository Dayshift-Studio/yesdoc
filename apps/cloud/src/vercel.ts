// The one function Vercel runs: every request goes to the demo host's app.
// build.ts bundles this file, with the pages' files read in beside it.

import type { IncomingMessage, ServerResponse } from "node:http";

import type { Assets } from "@yesdoc/demo/src/app.ts";

import { cloudApp, SettingError } from "./app.ts";

/** The function, given the pages' files. build.ts writes the entry that hands them over. */
export function vercelHandler(assets: Assets) {
  let app: ReturnType<typeof cloudApp> | undefined;
  return async function handler(req: IncomingMessage, res: ServerResponse) {
    try {
      app ??= cloudApp(process.env, assets);
    } catch (problem) {
      // Log the full setting error for the operator without exposing secret setting names on the public page.
      console.error(problem);
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end(problem instanceof SettingError ? "yesdoc is not set up yet. Check the deployment log for the missing setting." : "yesdoc could not start. The log says why.");
      return;
    }
    await app(req, res);
  };
}
