// Called by tools/rehearse-pdf-storage.py --with-app before its export.
// The only database, inbox and signing identity are local to that rehearsal.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileSealKey, SigningService } from "@yesdoc/core";
import { copyHistory } from "@yesdoc/demo/src/copy-delivery.ts";
import { verifyPdf } from "@yesdoc/verify";
import { smtpServer } from "../../../packages/core/test/smtp.ts";
import { convexCalls } from "../src/app.ts";
import { ConvexStore } from "../src/convex-store.ts";

const { CONVEX_URL, YESDOC_STORE_KEY, YESDOC_REHEARSAL_TMP } = process.env;
assert.ok(YESDOC_REHEARSAL_TMP && YESDOC_REHEARSAL_TMP === process.env.HOME && YESDOC_REHEARSAL_TMP === process.env.TMPDIR);
assert.ok(CONVEX_URL && /^http:\/\/127\.0\.0\.1:\d+$/.test(CONVEX_URL) && YESDOC_STORE_KEY);
const sealKey = fileSealKey({ dir: YESDOC_REHEARSAL_TMP });
await sealKey.identity();
const store = new ConvexStore(convexCalls(CONVEX_URL), YESDOC_STORE_KEY);
const service = new SigningService({ store, sealKey, demo: true });
assert.equal((await store.docIndex().list(1)).length, 0, "This check needs an empty database.");

const require = createRequire(import.meta.url);
const entry = require.resolve("../.vercel/output/functions/index.func/index.js");
function newHandler(): RequestListener {
  // Reload the function's module-level app, including its request caches.
  delete require.cache[entry];
  return require(entry).default;
}

const inbox = await smtpServer();
let handlers: RequestListener[] = [], next = 0;
const server = createServer((req, res) => handlers[next++ % handlers.length]!(req, res));
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const key = randomBytes(24).toString("hex");
  process.env = {
    CONVEX_URL, YESDOC_STORE_KEY, YESDOC_PUBLIC_URL: base, YESDOC_BUSINESS_KEY: key,
    YESDOC_MAIL_FROM: "YesDoc Test <service@example.test>", YESDOC_SMTP_URL: "smtp://127.0.0.1:" + inbox.port,
    YESDOC_SEAL_PEM: readFileSync(join(YESDOC_REHEARSAL_TMP, "seal.pem"), "utf8"),
    YESDOC_TIMESTAMP_URL: "off", YESDOC_PDF_STORAGE: "files",
  };
  handlers = [newHandler(), newHandler()];
  let cookie = "";
  const post = (path: string, fields: Record<string, string>, business = false) => fetch(base + path, {
    method: "POST", redirect: "manual", headers: { origin: base, ...(business ? { cookie } : {}) },
    body: new URLSearchParams(fields),
  });
  const get = (path: string, business = false) => fetch(base + path, { redirect: "manual", headers: business ? { cookie } : {} });
  const read = async (path: string, business = false) => {
    assert.ok(path.startsWith("/"));
    const page = await get(path, business);
    assert.equal(page.status, 200);
    return page.text();
  };
  const lastMessage = () => {
    const message = inbox.got.at(-1);
    assert.ok(message && message.to.length === 1 && /<sam@example\.test>$/.test(message.to[0]!));
    return message.data;
  };

  const login = await post("/business/signin", { key });
  assert.equal(login.status, 303);
  cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const editor = await read("/business/new?parts=1", true);
  const sendId = /name="sendId" value="([a-f0-9]{32})"/.exec(editor)?.[1];
  assert.ok(sendId);
  const job = {
    yesdoc: 1, title: "Balcony repair", date: new Date().toISOString().slice(0, 10), currency: "CAD",
    from: { name: "North Test", email: "office@example.test" }, to: { name: "Sam Park" },
    signers: [{ id: "sam", name: "Sam Park", email: "sam@example.test" }],
    parts: [
      { kind: "lines", id: "work", items: [{ id: "labour", text: "Railing", qty: 1, unitCents: 10001 }] },
      { kind: "schedule", id: "terms", steps: [
        { id: "deposit", text: "Deposit", percent: 5000, due: { afterSigning: 0 } },
        { id: "balance", text: "Balance", rest: true, due: { afterSigning: 14 } },
      ] },
    ],
  };
  const send = (doc = job) => post("/business/new", { sendId, json: JSON.stringify(doc), send: "1" }, true);
  const sent = await Promise.all([send(), send(), send(), send()]);
  assert.ok(sent.every(r => r.status === 303));
  const locations = sent.map(r => r.headers.get("location")!);
  const ids = await store.docIndex().list(10);
  assert.equal(ids.length, 1);
  const id = ids[0]!, link = "/d/" + id, path = "/business" + link;
  assert.ok(locations.every(location => location.startsWith(path + "?")));
  assert.equal(locations.filter(location => location.endsWith("did=sent-mailed")).length, 1);
  handlers = [newHandler()];
  assert.ok((await send()).headers.get("location")?.startsWith(path + "?"));
  assert.equal((await send({ ...job, title: "Different terms" })).status, 409);
  assert.equal(inbox.got.length, 1);
  assert.ok(lastMessage().includes("Balcony repair"));
  console.log("Four concurrent sends and a retry after reload produced one agreement and one invitation.");

  assert.equal((await get(path)).status, 303);
  assert.equal((await post(link + "/freeze", { rev: "1" })).status, 303);
  const request = await post(link + "/code", { n: "1" });
  assert.equal(request.status, 303);
  const page = await read(request.headers.get("location")!);
  assert.equal(inbox.got.length, 2);
  const code = /Subject: (\d{6}) is your code to sign/.exec(lastMessage())?.[1];
  const challenge = /name="challenge" value="([\w-]+)"/.exec(page)?.[1];
  assert.ok(code && challenge && !page.includes('class="code">'));
  handlers = [newHandler(), newHandler()];
  const mark = JSON.stringify([[[10, 10], [200, 120], [400, 40]]]);
  const signed = await post(link + "/sign", { challenge, code, name: "Sam Park", mark, agree: "1" });
  assert.equal(signed.status, 303);
  assert.ok(signed.headers.get("location")?.endsWith("?signed=1"));
  assert.deepEqual((await service.obligations(id))?.steps.map(s => s.cents), [5001, 5000]);
  const copies = inbox.got.slice(2);
  assert.equal(copies.length, 2);
  assert.deepEqual(copies.flatMap(message => message.to).sort(), ["RCPT TO:<office@example.test>", "RCPT TO:<sam@example.test>"]);
  assert.deepEqual((await copyHistory(store, id)).map(line => line.kind), ["accepted", "accepted"]);

  const payment = path + "/step/deposit/paid";
  const form = (await read(path, true)).split('action="' + payment + '"')[1]?.split("</form>")[0];
  const billingHead = /name="billingHead" value="([a-f0-9]{64})"/.exec(form ?? "")?.[1];
  assert.ok(billingHead);
  const pay = (business = true) => post(payment, { method: "e-transfer", billingHead }, business);
  assert.ok(!(await read(link)).includes('name="billingHead"'));
  assert.equal((await pay(false)).status, 403);
  const count = inbox.got.length;
  const payments = await Promise.all([pay(), pay()]);
  assert.deepEqual(payments.map(r => r.status).sort(), [303, 409]);
  assert.equal((await pay()).status, 409);
  assert.equal(inbox.got.length, count + 1);
  assert.ok(lastMessage().replace(/=\r?\n/g, "").includes("/receipt/1.pdf"));
  assert.deepEqual((await service.state(id)).stepPayments.map(p => p.amountCents), [5001]);
  assert.equal((await get(link + "/receipt/2.pdf")).status, 404);
  console.log("Two deposit submissions produced one payment and one receipt notification to the signer.");

  const copy = async (part: string) => {
    const response = await get(link + "/" + part + ".pdf");
    assert.equal(response.status, 200);
    const data = new Uint8Array(await response.arrayBuffer());
    assert.equal((await verifyPdf(data)).status, "intact");
    return data;
  };
  const agreement = await copy("sealed"), receipt = await copy("receipt/1");
  const attachment = Buffer.from(agreement).toString("base64");
  assert.ok(copies.every(message => message.data.replace(/\s/g, "").includes(attachment)));
  process.env.YESDOC_PDF_STORAGE = "database";
  handlers = [newHandler()];
  assert.ok(Buffer.from(agreement).equals(await copy("sealed")));
  assert.ok(Buffer.from(receipt).equals(await copy("receipt/1")));
  assert.equal((await service.obligations(id))?.steps[0]?.status, "paid");
  console.log("Both sealed PDFs remained intact and identical after switching write modes.");
} finally {
  server.close();
  server.closeAllConnections();
  await inbox.close();
}
