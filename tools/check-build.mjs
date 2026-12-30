// Exercise the actual Vercel output on loopback. Run after the cloud build.
// This process has no live mail, database or signing provider configuration.
import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import { READ_TIMEOUT_MS } from "../apps/demo/src/plain-read.ts";

const cloud = new URL("../apps/cloud/", import.meta.url);
const output = new URL(".vercel/output/", cloud);
const temporaryKey = execFileSync(process.execPath, ["--no-warnings", fileURLToPath(new URL("make-seal-key.ts", cloud))], {
  // Keep the scratch location chosen for signing tests. Some hosts mount /tmp inside a Git tree.
  env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR },
  encoding: "utf8",
});
process.env = {
  CONVEX_URL: "http://127.0.0.1:1",
  YESDOC_PUBLIC_URL: "https://yesdoc.test",
  YESDOC_DEMO_SHOW_CODE: "1",
  YESDOC_TIMESTAMP_URL: "off",
  YESDOC_BUSINESS_KEY: randomBytes(24).toString("hex"),
  YESDOC_CONNECTOR_KEY: randomBytes(24).toString("hex"),
  YESDOC_STORE_KEY: randomBytes(24).toString("hex"),
  YESDOC_SEAL_PEM: temporaryKey,
};

// A summary is two model calls in a row. If the platform stops the function first,
// nothing is kept and the same agreement times out on every visit.
const { maxDuration } = JSON.parse(readFileSync(new URL("functions/index.func/.vc-config.json", output), "utf8"));
assert.ok(maxDuration * 1000 > READ_TIMEOUT_MS * 2, `The function stops after ${maxDuration}s, before a slow summary can finish or fail cleanly.`);

const handler = createRequire(import.meta.url)(fileURLToPath(new URL("functions/index.func/index.js", output))).default;
const assets = new Map([
  ["review-demo.js", "text/javascript"], ["review-demo.css", "text/css"],
  ["home.js", "text/javascript"], ["upload.js", "text/javascript"],
  ["og.png", "image/png"], ["sample.pdf", "application/pdf"],
].map(([name, type]) =>
  [`/static/${name}`, { type, bytes: readFileSync(new URL(`static/static/${name}`, output)) }]));
const server = createServer((req, res) => {
  if (req.url === "/mcp" && req.method === "POST") return handler(req, res);
  if (req.method !== "GET") return res.writeHead(405).end();
  const asset = assets.get(req.url.split("?")[0]);
  if (asset) return res.writeHead(200, { "Content-Type": asset.type }).end(asset.bytes);
  return handler(req, res);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const origin = `http://127.0.0.1:${server.address().port}`;
  // Check the compiled function's discovery response without touching a real
  // agreement, database, or signing account.
  async function mcp(method, params = {}) {
    const response = await fetch(origin + "/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + process.env.YESDOC_CONNECTOR_KEY },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).result;
  }
  for (const path of ["/agents.md", "/skill.md"]) {
    const guide = await fetch(origin + path);
    assert.equal(guide.status, 200);
    const text = await guide.text();
    assert.match(text, /signs on the YesDoc page/);
    assert.doesNotMatch(text, /sign right in it|sign in the agreement card|on the page or in a supported chat|in the agreement as their chat draws it/);
  }
  const { tools } = await mcp("tools/list");
  const names = new Set(tools.map(t => t.name));
  assert.equal(names.size, tools.length);
  for (const name of ["card_start_signing", "card_send_code", "card_sign"]) {
    assert.ok(!names.has(name), name + " must stay outside hosted MCP");
  }
  for (const name of ["get_document", "read_agreement", "leave_notes", "try_answers"]) assert.ok(names.has(name), name);
  assert.ok(tools.find(t => t.name === "ask_sender").inputSchema.properties.requestId);
  for (const name of ["propose_document", "send_document"])
    assert.ok(tools.find(t => t.name === name).inputSchema.properties.rev);
  // The submission portal checks every ChatGPT attachment descriptor in tools/list.
  assert.deepEqual(tools.find(t => t.name === "upload_form")._meta["openai/fileParams"], ["file"]);
  for (const tool of tools) {
    for (const param of tool._meta?.["openai/fileParams"] ?? []) {
      const file = tool.inputSchema.properties[param];
      assert.equal(file.type, "object");
      assert.deepEqual([...file.required].sort(), ["download_url", "file_id"]);
      for (const key of ["download_url", "file_id", "file_name", "mime_type"])
        assert.equal(file.properties[key]?.type, "string", tool.name + "." + param + "." + key);
    }
  }
  const read = tools.find(t => t.name === "read_agreement");
  assert.equal(read.annotations.readOnlyHint, true);
  const uri = read._meta.ui.resourceUri;
  assert.equal(read._meta["openai/outputTemplate"], uri);
  assert.equal(tools.find(t => t.name === "leave_notes")._meta.ui.resourceUri, uri);
  const { contents } = await mcp("resources/read", { uri });
  assert.match(contents[0].text, /floatNotes/);
  assert.deepEqual(contents[0]._meta.ui.csp.connectDomains, ["https://yesdoc.test"]);
  console.log("Combined sender and reader tools and inline notes verified.");
  const check = spawn(process.execPath, [fileURLToPath(new URL("check-public.mjs", import.meta.url)), origin, "--demo"], {
    env: {}, stdio: "inherit",
  });
  const [status] = await once(check, "exit");
  process.exitCode = status ?? 1;
} finally {
  server.close();
}
