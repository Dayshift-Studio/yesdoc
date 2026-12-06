import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { fileSealKey, FORM_BYTES, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";

import { memoryAccounts } from "../src/accounts.ts";
import { createApp } from "../src/app.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { memoryOAuth } from "../src/oauth.ts";
import { memoryScreens } from "../src/screens.ts";

const KEY = "a-long-business-key";
const CONNECTOR_KEY = "a-connector-key-of-24-chars-or-more";
const home = mkdtempSync(join(tmpdir(), "yesdoc-sec-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });

async function serve(t: { after(fn: () => unknown): void }, publicUrl: string, extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const service = new SigningService({ store, sealKey, demo: true, sealedBy: "test" });
  const app = createApp({
    service,
    store,
    docs: memoryDocIndex(),
    businessKey: KEY,
    connectorKey: CONNECTOR_KEY,
    accounts: memoryAccounts(),
    oauth: memoryOAuth(),
    screens: memoryScreens(),
    links: { mailer, from: "YesDoc <sign@example.com>" },
    publicUrl,
    demo: true,
    ...extra,
  });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = (server.address() as AddressInfo).port;
  return { base: `http://127.0.0.1:${port}`, mailer };
}

test("HTTPS installs send HSTS and __Host- cookies, while browser MCP and OAuth preflights work cross-origin", async (t) => {
  const { base } = await serve(t, "https://yesdoc.dev");

  // HSTS and __Host- cookies on HTTPS installs.
  const redirectToSign = await fetch(`${base}/business/upload`, { redirect: "manual" });
  assert.match(redirectToSign.headers.get("strict-transport-security") ?? "", /max-age=63072000/);
  assert.match(redirectToSign.headers.get("set-cookie") ?? "", /^__Host-yesdoc_next=%2Fbusiness%2Fupload;.*Secure/);

  const signedIn = await fetch(`${base}/business/signin`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", cookie: redirectToSign.headers.get("set-cookie")!.split(";")[0]! },
    body: new URLSearchParams({ key: KEY }),
  });
  assert.equal(signedIn.headers.get("location"), "/business/upload");
  const session = signedIn.headers.getSetCookie().find((c) => c.startsWith("__Host-yesdoc_business="))!;
  assert.ok(session, "sets __Host-yesdoc_business");
  assert.equal((await fetch(`${base}/business`, { headers: { cookie: session.split(";")[0]! } })).status, 200);

  // Sandboxed cross-site iframe POST (Origin: null + Sec-Fetch-Site: cross-site) is refused on browser routes.
  const sandboxedCsrf = await fetch(`${base}/business/signout`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: "null", "sec-fetch-site": "cross-site", cookie: session.split(";")[0]! },
    body: "",
  });
  assert.equal(sandboxedCsrf.status, 403);

  // Browser MCP client preflights and cross-origin POSTs to /mcp and /oauth/* succeed and expose WWW-Authenticate.
  for (const path of ["/mcp", "/oauth/register", "/oauth/token", "/.well-known/oauth-protected-resource/mcp"]) {
    const opt = await fetch(`${base}${path}`, { method: "OPTIONS", headers: { origin: "https://claude.ai" } });
    assert.equal(opt.status, 204, path);
    assert.equal(opt.headers.get("access-control-allow-origin"), "*", path);
  }
  const unauthMcp = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://claude.ai", "sec-fetch-site": "cross-site" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
  });
  assert.equal(unauthMcp.status, 401);
  assert.equal(unauthMcp.headers.get("access-control-allow-origin"), "*");
  assert.match(unauthMcp.headers.get("access-control-expose-headers") ?? "", /WWW-Authenticate/);

  const reg = await fetch(`${base}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost:6274", "sec-fetch-site": "cross-site" },
    body: JSON.stringify({ client_name: "Inspector", redirect_uris: ["http://localhost:6274/callback"] }),
  });
  assert.equal(reg.status, 201);
});

test("upload_form refuses unsafe redirects and streams within FORM_BYTES", async (t) => {
  const { base } = await serve(t, "https://yesdoc.dev", {
    fetch: (async (input: string | URL | Request) => {
      const u = String(input instanceof Request ? input.url : input);
      if (u === "https://files.example.com/to-http")
        return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data/" } });
      if (u === "https://files.example.com/huge") {
        // Chunked response with no Content-Length exceeding FORM_BYTES.
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024));
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "application/pdf" } });
      }
      return new Response("missing", { status: 404 });
    }) as typeof fetch,
  });

  const callUpload = async (url: string) => {
    const res = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${CONNECTOR_KEY}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "upload_form", arguments: { url } } }),
    });
    return ((await res.json()) as any).result;
  };

  const redir = await callUpload("https://files.example.com/to-http");
  assert.equal(redir.isError, true);
  assert.match(redir.content[0].text, /unsafe address/i);

  const localNip = await callUpload("https://127.0.0.1.nip.io/form.pdf");
  assert.equal(localNip.isError, true);

  const huge = await callUpload("https://files.example.com/huge");
  assert.equal(huge.isError, true);
  assert.match(huge.content[0].text, new RegExp(`${FORM_BYTES / 1024 / 1024} MB`));
});
