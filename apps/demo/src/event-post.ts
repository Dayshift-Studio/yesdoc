// Posts to a callback address an assistant gave, signed as Standard Webhooks.
// The address is a stranger's, so the connection itself is held to public
// addresses: the one looked up is the one dialled, and no redirect is followed.

import { createHmac } from "node:crypto";
import { lookup } from "node:dns";
import https from "node:https";
import type { LookupFunction } from "node:net";

import { publicIp } from "./public-ip.ts";

export type Callback = { url: string; secret: string; sub: string };

const TIMEOUT_MS = 10_000;
/** A callback only has to echo a short challenge. */
const REPLY_BYTES = 4096;

/** An address a callback may have: https, a named host, the usual port, no sign-in in it. */
export function callbackUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > 2048 || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  const named = /\.[a-z][a-z0-9-]*\.?$/i.test(url.hostname);
  return url.protocol === "https:" && named && !url.port && !url.username && !url.password ? url.href : undefined;
}

/** The key inside a `whsec_` secret, if it is one of 24 to 64 bytes. */
export function secretKey(secret: unknown): Buffer | undefined {
  const text = typeof secret === "string" ? /^whsec_([A-Za-z0-9+/]+={0,2})$/.exec(secret)?.[1] : undefined;
  const key = text ? Buffer.from(text, "base64") : undefined;
  return key && key.length >= 24 && key.length <= 64 ? key : undefined;
}

/** Looks a host up for the connection, and gives nothing if any of its addresses is private. */
export const publicOnly = (resolve: typeof lookup = lookup): LookupFunction => (host, options, done) =>
  resolve(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error, "", 0);
    if (!found.length || !found.every((one) => publicIp(one.address))) return done(new Error("The callback is not at a public address."), "", 0);
    if (options.all) return done(null, found);
    done(null, found[0]!.address, found[0]!.family);
  });

export async function postSigned(to: Callback, id: string, body: string, options: { lookup?: LookupFunction } = {}): Promise<{ status: number; text: string }> {
  const at = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secretKey(to.secret)!).update(`${id}.${at}.${body}`).digest("base64");
  return new Promise((done, fail) => {
    const request = https.request(to.url, {
      method: "POST",
      agent: false,
      lookup: options.lookup ?? publicOnly(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        "webhook-id": id,
        "webhook-timestamp": at,
        "webhook-signature": `v1,${signature}`,
        "x-mcp-subscription-id": to.sub,
      },
    }, (response) => {
      let text = "";
      const finish = () => done({ status: response.statusCode ?? 0, text });
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        text += chunk;
        if (text.length <= REPLY_BYTES) return;
        text = "";
        finish();
        response.destroy();
      });
      response.on("end", finish);
      response.on("error", fail);
    });
    request.on("error", fail);
    request.end(body);
  });
}
