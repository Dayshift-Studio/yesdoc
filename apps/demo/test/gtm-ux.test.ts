import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { fileSealKey, memoryMailer, SigningService, SqliteStore } from "@yesdoc/core";

import { createApp } from "../src/app.ts";
import { memoryAccounts, sqliteAccounts } from "../src/accounts.ts";
import { memoryDocIndex } from "../src/docs.ts";
import { sampleDoc } from "../src/draft-form.ts";
import { memoryDrafts, sqliteDrafts } from "../src/drafts.ts";
import { memoryProposals } from "../src/proposals.ts";
import { joinPilot, PILOT_LIMIT } from "../src/pilot.ts";
import { memoryWaitingSends } from "../src/sends.ts";

const KEY = "a-long-business-key";
const home = mkdtempSync(join(tmpdir(), "yesdoc-gtm-ux-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });

async function start(t: { after(fn: () => unknown): void }, extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  const store = new SqliteStore(":memory:");
  const mailer = memoryMailer();
  const docs = memoryDocIndex();
  const drafts = memoryDrafts();
  const proposals = memoryProposals();
  const service = new SigningService({ store, sealKey, demo: true, sealedBy: "test", now: extra.now });
  const app = createApp({
    service,
    store,
    docs,
    drafts,
    proposals,
    businessKey: KEY,
    links: { mailer, from: "YesDoc <sign@yesdoc.test>" },
    publicUrl: "https://yesdoc.test",
    demo: true,
    ...extra,
  });
  const server = createServer((req, res) => void app(req, res));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  const origin = "https://yesdoc.test";
  const signIn = await fetch(`${base}/business/signin`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ key: KEY }),
  });
  const cookie = signIn.headers.getSetCookie()[0]!.split(";")[0]!;
  return { base, origin, cookie, mailer, service, docs, drafts, proposals, store };
}

test("a legacy form previews the exact frozen pages or explains why a revision is needed", async (t) => {
  const { base, store } = await start(t);
  const { appendLog, fillForm, readForm, sampleListingPdf } = await import("@yesdoc/core");
  const original = await sampleListingPdf();
  const pdf = await store.putBlob(original);
  const docId = "legacy".padEnd(22, "0");
  const box = { kind: "text" as const, page: 1, x: 72, y: 650, w: 120, h: 18 };
  // An old renderer accepted a longer value than today's renderer can print.
  const doc = {
    ...sampleDoc("2026-12-01"),
    form: { pdf, places: [], fills: [{ ...box, text: "Private seller instructions ".repeat(6) }] },
  };
  const draft = await store.putBlob(Buffer.from(JSON.stringify(doc)));
  await appendLog(store, docId, { kind: "sent", data: { draft, rev: 1 } });
  const url = `${base}/d/${docId}/form.pdf`;
  const open = await fetch(url);
  assert.equal(open.status, 409);
  const html = await open.text();
  assert.match(html, /revise.*page 1/i);
  assert.doesNotMatch(html, /Private seller instructions/);

  // The archived preview is evidence of what was actually shown, even after
  // the text layout algorithm changes. Render guides over that copy.
  const snapshot = await fillForm(original, [{ ...box, text: "Archived pages" }]);
  const saved = await store.putBlob(snapshot);
  await appendLog(store, docId, { kind: "frozen", data: { pdf: saved, rev: 1, n: 1, fingerprint: "a".repeat(64) } });
  const frozen = await fetch(url);
  assert.equal(frozen.status, 200);
  const preview = await readForm(new Uint8Array(await frozen.arrayBuffer()));
  assert.match(preview.pages[0]!.text, /Archived pages/);
});

test("agreement, billing and signed emails set Reply-To to the sender, link YesDoc in HTML footers, and show a post-sign CTA", async (t) => {
  const { base, origin, cookie, mailer } = await start(t);

  // Send a document with a sender email.
  const doc = {
    yesdoc: 1,
    title: "Listing proposal: 12 Elm Street",
    from: { name: "Dana Okafor Realty", email: "dana@okafor.example" },
    to: { name: "Sam Rivera" },
    date: "2026-12-05",
    currency: "CAD",
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@client.example" }],
    parts: [{ kind: "lines", id: "work", items: [{ id: "w1", text: "Photography", qty: 1, unitCents: 45000 }] }],
  };
  const created = await fetch(`${base}/business/new`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ json: JSON.stringify(doc), note: "" }),
  });
  assert.equal(created.status, 303);
  const docId = /\/business\/d\/([^?]+)/.exec(created.headers.get("location")!)![1]!;

  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0]!.to, "sam@client.example");
  assert.equal(mailer.sent[0]!.replyTo, "dana@okafor.example");
  assert.match(mailer.sent[0]!.html ?? "", /Sent with <a href="https:\/\/yesdoc\.test"[^>]*>YesDoc<\/a>/);

  // Freeze and sign as Sam.
  const frozenRes = await fetch(`${base}/d/${docId}/freeze`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ rev: "1" }),
  });
  assert.equal(frozenRes.status, 303);

  const codeRes = await fetch(`${base}/d/${docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const codeLoc = codeRes.headers.get("location")!.replace(/#.*$/, "");
  const signCookies = codeRes.headers.getSetCookie().map((c) => c.split(";")[0]!).join("; ");
  const signHtml = await (await fetch(`${base}${codeLoc}`, { headers: signCookies ? { cookie: signCookies } : {} })).text();
  const demoCode = /class="code">(\d{6})<\/strong>/.exec(signHtml)![1]!;
  const challenge = /name="challenge" value="([^"]+)"/.exec(signHtml)![1]!;

  const signedRes = await fetch(`${base}/d/${docId}/sign`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, ...(signCookies ? { cookie: signCookies } : {}) },
    body: new URLSearchParams({
      challenge,
      code: demoCode,
      name: "Sam Rivera",
      mark: JSON.stringify([[[20, 40], [180, 120]]]),
      agree: "1",
    }),
  });
  assert.equal(signedRes.status, 303);
  assert.equal(signedRes.headers.get("location"), `/d/${docId}?signed=1`);

  // Right after signing (?signed=1), the subtle viral link appears; on plain visits it stays quiet.
  const justSignedHtml = await (await fetch(`${base}/d/${docId}?signed=1`)).text();
  assert.match(justSignedHtml, /Try YesDoc<\/a>/);
  const laterHtml = await (await fetch(`${base}/d/${docId}`)).text();
  assert.doesNotMatch(laterHtml, /Try YesDoc<\/a>/);

  // Wait a tick for async onSigned mail delivery.
  await new Promise((resolve) => setTimeout(resolve, 40));
  const toSigner = mailer.sent.find((one) => one.to === "sam@client.example" && one.subject.startsWith("Signed:"));
  const toSender = mailer.sent.find((one) => one.to === "dana@okafor.example" && one.subject.startsWith("Signed:"));
  assert.ok(toSigner);
  assert.ok(toSender);
  assert.equal(toSigner.replyTo, "dana@okafor.example");
  assert.equal(toSender.replyTo, undefined);
  assert.match(toSigner.html ?? "", /<a href="https:\/\/yesdoc\.test"[^>]*>YesDoc<\/a>/);

  // Sending an invoice also sets Reply-To to the sender's email.
  const job = await (await fetch(`${base}/business/d/${docId}`, { headers: { cookie } })).text();
  const billingHead = /name="billingHead" value="([a-f0-9]{64})"/.exec(job)![1]!;
  const invoiced = await fetch(`${base}/business/d/${docId}/invoice`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ amount: "100.00", note: "Deposit", billingHead }),
  });
  assert.equal(invoiced.status, 303);
  const billMail = mailer.sent.find((one) => one.subject.includes("Invoice INV-000001"));
  assert.ok(billMail);
  assert.equal(billMail.replyTo, "dana@okafor.example");
});

test("unfinished drafts appear on /business, and blocked proposals can be opened as a draft to fix", async (t) => {
  // Verify sqliteDrafts.recent ordering alongside memoryDrafts.
  const sqlite = sqliteDrafts(new DatabaseSync(":memory:"));
  await sqlite.add({ id: "d-old", owner: "acct", rev: 1, input: { title: "Older quote", parts: [] }, lit: [], answers: {}, at: "2026-12-01T10:00:00Z" });
  await sqlite.add({ id: "d-new", owner: "acct", rev: 1, input: { title: "Newer quote", parts: [] }, lit: [], answers: {}, at: "2026-12-02T10:00:00Z" });
  assert.deepEqual((await sqlite.recent!("acct", 5)).map((d) => d.id), ["d-new", "d-old"]);

  const { base, origin, cookie, drafts, proposals } = await start(t, {
    assistant: {
      say: async () => ({ say: "Ready.", moves: [] }),
    } as any,
  });

  await drafts.add({
    id: "draft_kitchen_12345678",
    owner: "owner",
    rev: 2,
    input: { title: "Kitchen cabinets quote", to: { name: "Priya Shah" }, parts: [] },
    lit: [],
    answers: {},
    at: "2026-12-05T12:00:00Z",
  });

  const listHtml = await (await fetch(`${base}/business`, { headers: { cookie } })).text();
  assert.match(listHtml, /Drafts in progress/);
  assert.match(listHtml, /href="\/business\/build\/draft_kitchen_12345678"/);
  assert.match(listHtml, /Kitchen cabinets quote/);

  // Create a blocked proposal (missing required parts/signers) and verify recovery into a live draft.
  await proposals.add({
    id: "prop_blocked_123456789",
    owner: "owner",
    kind: "new",
    note: "",
    at: "2026-12-05T12:05:00Z",
    status: "waiting",
    input: {
      yesdoc: 1,
      title: "Half-finished roof estimate",
      from: { name: "Northwind Roofing" },
      to: { name: "Alex Kim" },
      date: "2026-12-05",
      currency: "CAD",
      signers: [],
      parts: [],
    } as any,
  });

  const proposedHtml = await (await fetch(`${base}/business/proposed/prop_blocked_123456789`, { headers: { cookie } })).text();
  assert.match(proposedHtml, /Open as a draft to fix/);

  const reopened = await fetch(`${base}/business/build`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ proposal: "prop_blocked_123456789" }),
  });
  assert.equal(reopened.status, 303);
  const buildPath = reopened.headers.get("location")!;
  assert.match(buildPath, /^\/business\/build\//);
  const buildHtml = await (await fetch(`${base}${buildPath}`, { headers: { cookie } })).text();
  assert.match(buildHtml, /Half-finished roof estimate/);
});

test("UX polish: ETag 304 on static assets, local-time on /record, singular units, signed-out home link, and check nav", async (t) => {
  const { base, origin, cookie } = await start(t);

  // Static CSS returns an ETag and answers 304 Not Modified on matching If-None-Match.
  const firstCss = await fetch(`${base}/static/style.css`);
  assert.equal(firstCss.status, 200);
  const etag = firstCss.headers.get("etag");
  assert.ok(etag, "style.css includes an ETag");
  const cachedCss = await fetch(`${base}/static/style.css`, { headers: { "if-none-match": etag } });
  assert.equal(cachedCss.status, 304);

  // Signed-out sign-in page logo points to / instead of looping back to /business.
  const signInHtml = await (await fetch(`${base}/business/signin`)).text();
  assert.match(signInHtml, /<a class="brand" href="\/" aria-label="YesDoc home">YesDoc<\/a>/);

  // /check avoids self-referential header/footer links and uses the polished dropzone.
  const checkHtml = await (await fetch(`${base}/check`)).text();
  assert.doesNotMatch(checkHtml, /<nav><a href="\/check">/);
  assert.match(checkHtml, /class="drop-icon"/);

  // /try uses .field labels and natural singular unit ("1 hour", not "1 hours").
  const { base: openBase } = await start(t, { openSend: { sends: { add: async () => {}, byConfirm: async () => undefined, byStatus: async () => undefined, sent: async () => false, claimMail: async () => false, recordMail: async () => {}, countSince: async () => 0, clear: async () => {} } } });
  const tryHtml = await (await fetch(`${openBase}/try?example=photography-booking`)).text();
  assert.match(tryHtml, /<label class="field"><span>Your email<\/span>/);
  assert.match(tryHtml, /Extra hours: 1 hour at \$350\.00/);
  assert.doesNotMatch(tryHtml, /1 hours/);

  // Create a document with a schedule and verify /record, /d/<id>, sign pad, and signed SVG signature.
  const doc = {
    yesdoc: 1,
    title: "UX check quote",
    from: { name: "Dayshift Studio", email: "hello@dayshift.example" },
    to: { name: "Sam Rivera" },
    date: "2026-12-09",
    currency: "CAD",
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
    parts: [
      { kind: "lines", id: "work", items: [{ id: "w1", text: "Extra support", qty: 1, unit: "hours", unitCents: 15000 }] },
      { kind: "schedule", id: "payments", steps: [{ id: "deposit", text: "Deposit", percent: 5000, due: { afterSigning: 0 } }, { id: "final", text: "Final balance", rest: true, due: { afterSigning: 30 } }] },
    ],
  };
  const created = await fetch(`${base}/business/new`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ json: JSON.stringify(doc), note: "" }),
  });
  const docId = /\/business\/d\/([^?]+)/.exec(created.headers.get("location")!)![1]!;

  const recordHtml = await (await fetch(`${base}/d/${docId}/record`)).text();
  assert.match(recordHtml, /\/static\/local-time\.js/);
  assert.match(recordHtml, /<time datetime="[^"]+" data-local>/);
  assert.match(recordHtml, /← UX check quote/);

  const liveHtml = await (await fetch(`${base}/d/${docId}`)).text();
  assert.match(liveHtml, /1 hour at \$150\.00 each/);

  // Freeze, request a code, check the sign pad hint, sign with strokes, and verify SVG signature + numbered steps.
  const froze = await fetch(`${base}/d/${docId}/freeze`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ rev: "1" }),
  });
  assert.equal(froze.status, 303);
  const coded = await fetch(`${base}/d/${docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const signUrl = coded.headers.get("location")!;
  const signHtml = await (await fetch(`${base}${signUrl}`)).text();
  assert.match(signHtml, /class="pad-wrap"/);
  assert.match(signHtml, /class="pad-hint"[^>]*>Sign here</);
  const challenge = /name="challenge" value="([^"]+)"/.exec(signHtml)![1]!;
  const demoCode = /class="code">([^<]+)</.exec(signHtml)![1]!;

  const signedRes = await fetch(`${base}/d/${docId}/sign`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({
      challenge,
      code: demoCode,
      name: "Sam Rivera",
      mark: JSON.stringify([[[40, 180], [180, 90], [340, 190], [520, 120]]]),
      agree: "1",
    }),
  });
  assert.equal(signedRes.status, 303);
  const signedHtml = await (await fetch(`${base}${signedRes.headers.get("location")!}`)).text();
  assert.match(signedHtml, /class="sig sig-drawn"/);
  assert.match(signedHtml, /<svg viewBox="0 0 1000 300"[^>]*aria-label="Signature of Sam Rivera"/);
  assert.match(signedHtml, />Download PDF<\/a>/);
  assert.match(signedHtml, /<span class="due-mark" aria-hidden="true">1<\/span>/);
  assert.match(signedHtml, /<span class="due-mark" aria-hidden="true">2<\/span>/);
});

test("realtor direct PDF upload flow: upload -> place & send without external AI -> sign -> inline sealed form & intact seal", async (t) => {
  const { sampleForm } = await import("../../../packages/core/test/form-fixture.ts");
  const { verifyPdf } = await import("@yesdoc/verify");
  const { base, origin, cookie, mailer, service, store } = await start(t);

  // /business/upload shows the Form Studio with accurate 4 MB limit (the web upload goes through Vercel, 4.5 MB at most) and one-click sample button.
  const uploadPageHtml = await (await fetch(`${base}/business/upload`, { headers: { cookie } })).text();
  assert.match(uploadPageHtml, /data-form-studio/);
  assert.match(uploadPageHtml, /up to 4 MB, 60 pages/);
  assert.match(uploadPageHtml, /data-upload-sample/);

  // One-click sample endpoint returns a 2-page listing agreement ready for the Form Studio.
  const sampleRes = await fetch(`${base}/business/upload/sample`, { method: "POST", headers: { origin, cookie } });
  assert.equal(sampleRes.status, 200);
  const sample = (await sampleRes.json()) as { pdf: string; pageCount: number; pages: unknown[]; spots: { kind: string; suggested?: true }[] };
  assert.equal(sample.pageCount, 2);
  assert.equal(sample.pages.length, 2);
  assert.ok(sample.spots.filter((s) => s.kind === "signature" && !s.suggested).length >= 2);

  // Upload a 2-page listing agreement PDF; response returns page dimensions, pdfUrl, and detected spots.
  const original = await sampleForm();
  const upRes = await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(original),
  });
  assert.equal(upRes.status, 200);
  const up = (await upRes.json()) as {
    pdf: string;
    pageCount: number;
    pages: { page: number; width: number; height: number }[];
    spots: { page: number; kind: string; x: number; y: number; w: number; h: number; suggested?: true }[];
    pdfUrl: string;
  };
  assert.equal(up.pageCount, 2);
  assert.equal(up.pages.length, 2);
  assert.equal(up.pdfUrl, `/form/${up.pdf}.pdf`);
  const sigs = up.spots.filter((s) => s.kind === "signature" && !s.suggested);
  assert.ok(sigs.length >= 2);

  // Send directly from the Form Studio with two signers.
  const places = [
    { signer: "s1", kind: "signature", page: sigs[0]!.page, x: sigs[0]!.x, y: sigs[0]!.y, w: sigs[0]!.w, h: sigs[0]!.h },
    { signer: "s2", kind: "signature", page: sigs[1]!.page, x: sigs[1]!.x, y: sigs[1]!.y, w: sigs[1]!.w, h: sigs[1]!.h },
  ];
  const submit = () => fetch(`${base}/business/upload/send`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      sendId: "aa".repeat(16),
      pdf: up.pdf,
      formName: "Exclusive Seller Listing Agreement",
      title: "Listing agreement — 40 Sample Ave",
      fromName: "Northwind Realty",
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat@example.com" },
        { id: "s2", name: "Jo Olson", email: "jo@example.com" },
      ],
      places,
    }),
  });
  const sentRes = await submit();
  assert.equal(sentRes.status, 200);
  const sent = (await sentRes.json()) as { ok: boolean; docId: string; url: string };
  assert.equal(sent.ok, true);
  assert.match(sent.url, new RegExp(`^/business/d/${sent.docId}\\?did=`));

  const outbox = mailer.sent.length;
  const retry = await submit();
  assert.equal(retry.status, 200);
  assert.equal((await retry.json() as { docId: string }).docId, sent.docId);
  assert.equal(mailer.sent.length, outbox);
  for (const path of ["send", "revise/" + sent.docId]) {
    const invalid = await fetch(`${base}/business/upload/${path}`, {
      method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: "null",
    });
    assert.equal(invalid.status, 400);
  }

  // Business dashboard shows the uploaded form inline right after sending.
  const bizUnsignedHtml = await (await fetch(`${base}/business/d/${sent.docId}`, { headers: { cookie } })).text();
  assert.match(bizUnsignedHtml, /The form they sign/);
  assert.match(bizUnsignedHtml, /\/static\/form\.js/);
  assert.match(bizUnsignedHtml, new RegExp(`data-form="/d/${sent.docId}/form\\.pdf"`));

  // Signer page shows CSP-safe color-coded signer dots and jump-to-page metadata.
  const liveHtml = await (await fetch(`${base}/d/${sent.docId}`)).text();
  assert.match(liveHtml, /class="signer-dot c0"/);
  assert.doesNotMatch(liveHtml, /class="signer-dot" style=/);
  assert.match(liveHtml, /data-mark-pages="[12](?:,2)?"/);

  // Freeze and have both sellers sign; after Seller 1 signs, /form.pdf stamps Seller 1 live while keeping Seller 2 marked.
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/freeze`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ rev: "1" }),
    })).status,
    303,
  );
  for (const [idx, [id, name]] of ([["s1", "Pat Olson"], ["s2", "Jo Olson"]] as const).entries()) {
    const coded = await fetch(`${base}/d/${sent.docId}/code`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ n: "1", signer: id }),
    });
    const signHtml = await (await fetch(`${base}${coded.headers.get("location")!}`)).text();
    const challenge = /name="challenge" value="([^"]+)"/.exec(signHtml)![1]!;
    const code = /class="code">([^<]+)</.exec(signHtml)![1]!;
    const signedRes = await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge,
        code,
        name,
        mark: JSON.stringify([[[20, 170], [180, 90], [340, 180]]]),
        agree: "1",
      }),
    });
    assert.equal(signedRes.status, 303);

    if (idx === 0) {
      // Between Seller 1 and Seller 2: sign page shows Pat signed and /form.pdf stamps Pat while still marking Jo.
      const midHtml = await (await fetch(`${base}/d/${sent.docId}`)).text();
      assert.match(midHtml, /Pat Olson: 1 place <span class="signer-done">signed<\/span>/);
      const mark = (await service.state(sent.docId)).version!.signatures[0]!.mark!;
      const getBlob = store.getBlob.bind(store);
      try {
        for (const bad of [undefined, new TextEncoder().encode("[[[12,20],[200,40]]]")]) {
          store.getBlob = async id => id === mark ? bad : getBlob(id);
          const broken = await fetch(`${base}/d/${sent.docId}/form.pdf`);
          assert.equal(broken.status, 503);
          const warning = await broken.text();
          assert.match(warning, /saved signature could not be verified/);
          assert.equal(warning.includes(mark), false);
        }
      } finally {
        store.getBlob = getBlob;
      }
      const midPdf = new Uint8Array(await (await fetch(`${base}/d/${sent.docId}/form.pdf`)).arrayBuffer());
      const { readForm } = await import("@yesdoc/core");
      const midText = (await readForm(midPdf)).pages.map((p) => p.text).join("\n");
      assert.match(midText, /Pat Olson · signed with yesdoc/);
      assert.match(midText, /Jo Olson signs here/);
    }
  }

  // Signed HTML page and business dashboard both render the sealed form inline with form.js + Certificate jump metadata.
  const signedPageHtml = await (await fetch(`${base}/d/${sent.docId}?signed=1`)).text();
  assert.match(signedPageHtml, /The signed form/);
  assert.match(signedPageHtml, /\/static\/form\.js/);
  assert.match(signedPageHtml, /data-signed="1"/);
  assert.match(signedPageHtml, new RegExp(`data-form="/d/${sent.docId}/signed/1\\.pdf"`));
  const bizSignedHtml = await (await fetch(`${base}/business/d/${sent.docId}`, { headers: { cookie } })).text();
  assert.match(bizSignedHtml, /The signed form/);
  assert.match(bizSignedHtml, /\/static\/form\.js/);
  assert.match(bizSignedHtml, /data-signed="1"/);
  assert.match(bizSignedHtml, new RegExp(`data-form="/d/${sent.docId}/signed/1\\.pdf"`));
  const sealedBytes = new Uint8Array(await (await fetch(`${base}/d/${sent.docId}/signed/1.pdf`)).arrayBuffer());
  assert.equal((await verifyPdf(sealedBytes)).status, "intact");
});

test("Form Studio refuses incomplete packets, invalid page lists and silently dropped recipient or fill details", async t => {
  const { base, origin, cookie, mailer, service } = await start(t);
  const sample = await fetch(base + "/business/upload/sample", { method: "POST", headers: { origin, cookie } });
  const { pdf } = await sample.json() as { pdf: string };
  const attempt = async (action: string, data: unknown) => {
    const result = await fetch(base + "/business/upload/" + action, {
      method: "POST", headers: { "content-type": "application/json", origin, cookie }, body: JSON.stringify(data),
    });
    assert.equal(result.status, 400, action + " " + JSON.stringify(data));
    assert.ok((await result.json()).error);
  };
  for (const action of ["merge", "pages", "send"]) await attempt(action, null);
  await attempt("merge", { pdfs: [pdf, null, pdf] });
  await attempt("merge", { pdfs: [pdf, "bad"] });
  await attempt("pages", { pdf, pages: [1, "2"] });
  await attempt("pages", { pdf, pages: [null, 2] });
  const signer = { id: "s1", name: "Sam Rivera", email: "sam@example.com" };
  const form = {
    pdf, signers: [signer],
    places: [{ signer: "s1", kind: "signature", page: 1, x: 72, y: 150, w: 160, h: 22 }],
  };
  for (const change of [
    { pdf: pdf + "oops" }, { cc: [{ name: "Office" }] }, { signers: [signer, {}] },
    { signers: [{ ...signer, order: "2" }] }, { signers: [{ ...signer, name: "a".repeat(121) }] },
    { fromName: false }, { fromName: "a".repeat(121) }, { fills: [null] }, { fills: [{ kind: "text", page: 1, text: 12 }] },
  ]) await attempt("send", { ...form, ...change });
  assert.equal(mailer.sent.length, 0);
  const valid = await fetch(base + "/business/upload/send", {
    method: "POST", headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ ...form, fromName: "", fromEmail: "", fills: [] }),
  });
  assert.equal(valid.status, 200);
  const { docId } = await valid.json() as { docId: string };
  assert.ok((await service.doc(docId)).doc.from.name);
  assert.deepEqual(mailer.sent.map(mail => mail.to), [signer.email]);
});

test("realtor Form Studio v2: multi-PDF merge, sender text/check fills, guided data-places, and saved layout reuse", async (t) => {
  const { base, cookie, origin } = await start(t);
  const { readForm, sampleListingPdf } = await import("@yesdoc/core");
  const { verifyPdf } = await import("@yesdoc/verify");
  const sampleBytes = await sampleListingPdf();

  // Upload two PDFs and combine them into one 4-page signing packet via /business/upload/merge.
  const up1 = (await (await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(sampleBytes),
  })).json()) as { pdf: string; pageCount: number };
  const up2 = (await (await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(sampleBytes),
  })).json()) as { pdf: string; pageCount: number };

  const mergeRes = await fetch(`${base}/business/upload/merge`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ pdfs: [up1.pdf, up2.pdf] }),
  });
  assert.equal(mergeRes.status, 200);
  const merged = (await mergeRes.json()) as {
    pdf: string;
    pageCount: number;
    pages: { page: number; width: number; height: number }[];
    spots: { page: number; kind: string; x: number; y: number; w: number; h: number; suggested?: true }[];
  };
  assert.equal(merged.pageCount, 4);
  assert.equal(merged.pages.length, 4);

  const sig = merged.spots.find((s) => s.kind === "signature" && !s.suggested)!;
  const sentRes = await fetch(`${base}/business/upload/send`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: merged.pdf,
      formName: "Combined Listing Packet",
      title: "Combined Listing Packet — 42 Cedar Lane",
      fromName: "Northwind Realty",
      signers: [{ id: "s1", name: "Pat Olson", email: "pat@example.com" }],
      places: [{ signer: "s1", kind: "signature", page: sig.page, x: sig.x, y: sig.y, w: sig.w, h: sig.h }],
      fills: [
        { kind: "text", text: "$849,000 — 42 Cedar Lane", page: 1, x: 72, y: 650, w: 220, h: 18 },
        { kind: "check", page: 1, x: 54, y: 650, w: 14, h: 14 },
      ],
    }),
  });
  assert.equal(sentRes.status, 200);
  const sent = (await sentRes.json()) as { ok: boolean; docId: string };
  assert.equal(sent.ok, true);

  // Live signer page carries CSP-safe data-places JSON for the guided walkthrough, and /form.pdf already renders the filled text.
  const liveHtml = await (await fetch(`${base}/d/${sent.docId}`)).text();
  assert.match(liveHtml, /data-places="/);
  const formPdfBytes = new Uint8Array(await (await fetch(`${base}/d/${sent.docId}/form.pdf`)).arrayBuffer());
  const formText = (await readForm(formPdfBytes)).pages.map((p) => p.text).join("\n");
  assert.match(formText, /\$849,000/);

  // Freeze & sign: sealed PDF retains both sender fills and stamped signature, and verifies intact.
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/freeze`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ rev: "1" }),
    })).status,
    303,
  );
  const coded = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const signHtml = await (await fetch(`${base}${coded.headers.get("location")!}`)).text();
  const challenge = /name="challenge" value="([^"]+)"/.exec(signHtml)![1]!;
  const code = /class="code">([^<]+)</.exec(signHtml)![1]!;
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge,
        code,
        name: "Pat Olson",
        mark: JSON.stringify([[[20, 170], [180, 90], [340, 180]]]),
        agree: "1",
      }),
    })).status,
    303,
  );

  const sealedBytes = new Uint8Array(await (await fetch(`${base}/d/${sent.docId}/signed/1.pdf`)).arrayBuffer());
  assert.equal((await verifyPdf(sealedBytes)).status, "intact");
  const sealedText = (await readForm(sealedBytes)).pages.map((p) => p.text).join("\n");
  assert.match(sealedText, /\$849,000/);
  assert.match(sealedText, /Pat Olson · signed with yesdoc/);

  // Saved layouts API immediately exposes the sent form's spot layout for reuse on future deals.
  const layoutsRes = await fetch(`${base}/business/upload/layouts.json`, { headers: { cookie } });
  assert.equal(layoutsRes.status, 200);
  const { layouts } = (await layoutsRes.json()) as { layouts: { name: string; signerCount: number; maxPage: number; places: unknown[] }[] };
  assert.equal(layouts.length, 1);
  assert.equal(layouts[0]!.name, "Combined Listing Packet");
  assert.equal(layouts[0]!.signerCount, 1);
  assert.equal(layouts[0]!.places.length, 1);
});

test("realtor deal routing: sequential signing order + handoff email, CC copies, offer expiry and Copy SMS", async (t) => {
  let clock = Date.parse("2026-12-01T12:00:00Z");
  const { base, cookie, origin, mailer, docs, service } = await start(t, { now: () => new Date(clock) });
  const { sampleListingPdf } = await import("@yesdoc/core");
  const { verifyPdf } = await import("@yesdoc/verify");
  const sampleBytes = await sampleListingPdf();

  const up = (await (await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(sampleBytes),
  })).json()) as { pdf: string; spots: { page: number; kind: string; x: number; y: number; w: number; h: number; suggested?: true }[] };
  const sigs = up.spots.filter((s) => s.kind === "signature" && !s.suggested);
  assert.ok(sigs.length >= 2);

  const futureExpiry = new Date(clock + 48 * 3600_000).toISOString();
  const sentRes = await fetch(`${base}/business/upload/send`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Sequential Listing Agreement",
      title: "Offer to Purchase — 88 Maple Ave",
      fromName: "Northwind Realty",
      expiresAt: futureExpiry,
      cc: [{ name: "Brokerage Desk", email: "deals@northwind.example" }],
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat@example.com", order: 1 },
        { id: "s2", name: "Jo Olson", email: "jo@example.com", order: 2 },
      ],
      places: [
        { signer: "s1", kind: "signature", page: sigs[0]!.page, x: sigs[0]!.x, y: sigs[0]!.y, w: sigs[0]!.w, h: sigs[0]!.h },
        { signer: "s2", kind: "signature", page: sigs[1]!.page, x: sigs[1]!.x, y: sigs[1]!.y, w: sigs[1]!.w, h: sigs[1]!.h },
      ],
    }),
  });
  assert.equal(sentRes.status, 200);
  const sent = (await sentRes.json()) as { ok: boolean; docId: string };
  assert.equal(sent.ok, true);

  // Initial link email goes ONLY to Step 1 (Pat), NOT Step 2 (Jo) or CC.
  const initialRecipients = mailer.sent.map((m) => m.to);
  assert.deepEqual(initialRecipients, ["pat@example.com"]);

  // Business view: Expires pill, Step 1 Up next, Step 2 Waiting, CC line, and Copy SMS.
  const bizBefore = await (await fetch(`${base}/business/d/${sent.docId}`, { headers: { cookie } })).text();
  assert.match(bizBefore, /Expires /);
  assert.match(bizBefore, /Step 1/);
  assert.match(bizBefore, /Up next/);
  assert.match(bizBefore, /Step 2/);
  assert.match(bizBefore, /Waiting for step 1/);
  assert.match(bizBefore, /Brokerage Desk/);
  assert.match(bizBefore, /Copy SMS/);

  // The client's page says the deadline in the header's one status line, with nothing stacked above the agreement.
  const liveHtml = await (await fetch(`${base}/d/${sent.docId}`)).text();
  assert.match(liveHtml, /class="doc-state">Not signed yet, open until <time/);
  assert.doesNotMatch(liveHtml, /deadline-banner/);

  // Freeze revision 1. Step 2 (Jo) cannot request a code yet.
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/freeze`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ rev: "1" }),
    })).status,
    303,
  );
  const joTooEarly = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s2" }),
  });
  assert.equal(joTooEarly.status, 400);
  assert.match(await joTooEarly.text(), /Waiting on Pat Olson to sign first/);

  // Opening Jo's personal link (?as=s2) before Pat signs shows a waiting message rather than Pat's OTP button.
  const joWaitingHtml = await (await fetch(`${base}/d/${sent.docId}?as=s2`)).text();
  assert.match(joWaitingHtml, /This link is for <strong>Jo Olson<\/strong>/);
  assert.match(joWaitingHtml, /Are you Pat Olson\? Sign now/);
  assert.doesNotMatch(joWaitingHtml, /Send me a code/);

  // Step 1 (Pat) signs -> Jo automatically receives a "Your turn to sign:" handoff email.
  const patCodeRes = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const patSignHtml = await (await fetch(`${base}${patCodeRes.headers.get("location")!}`)).text();
  const patChallenge = /name="challenge" value="([^"]+)"/.exec(patSignHtml)![1]!;
  const patCode = /class="code">([^<]+)</.exec(patSignHtml)![1]!;
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge: patChallenge,
        code: patCode,
        name: "Pat Olson",
        mark: JSON.stringify([[[20, 170], [180, 90], [340, 180]]]),
        agree: "1",
      }),
    })).status,
    303,
  );
  const handoffMail = mailer.sent.find((m) => m.to === "jo@example.com" && /Your turn to sign/.test(m.subject));
  assert.ok(handoffMail, `expected handoff email to jo@example.com, got: ${JSON.stringify(mailer.sent.map((m) => [m.to, m.subject]))}`);
  const patAgain = await (await fetch(`${base}/d/${sent.docId}?as=s1`)).text();
  assert.match(patAgain, /Pat Olson has already signed this agreement/);
  assert.match(patAgain, /Still to sign: Jo Olson/);
  assert.doesNotMatch(patAgain, /data-places=|data-active-signer=|The form you sign|Ready to sign/);
  assert.doesNotMatch(patAgain, /Send me a code|id="sign-form"|Request a change|Send verification code/);

  // Step 2 (Jo) can now sign -> completes deal and emails sealed PDF to signers + CC recipient.
  const joCodeRes = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s2" }),
  });
  const joSignHtml = await (await fetch(`${base}${joCodeRes.headers.get("location")!}`)).text();
  const joChallenge = /name="challenge" value="([^"]+)"/.exec(joSignHtml)![1]!;
  const joCode = /class="code">([^<]+)</.exec(joSignHtml)![1]!;
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge: joChallenge,
        code: joCode,
        name: "Jo Olson",
        mark: JSON.stringify([[[30, 160], [190, 80], [350, 170]]]),
        agree: "1",
      }),
    })).status,
    303,
  );
  const ccMail = mailer.sent.find((m) => m.to === "deals@northwind.example" && /^Signed:/.test(m.subject));
  assert.ok(ccMail, "expected completed sealed PDF email to CC recipient");
  assert.ok(ccMail.attachments?.length === 1, "expected sealed PDF attachment on CC email");
  assert.equal((await verifyPdf(ccMail.attachments![0]!.content)).status, "intact");

  // An expired deadline must not create a document, alter a signed job or send an invitation.
  const offer = (path: string, expiresAt: string) => fetch(`${base}/business/upload/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Expired Offer",
      title: "Expired Offer — 99 Oak St",
      fromName: "Northwind Realty",
      expiresAt,
      baseRev: 1,
      revisionNote: "Update closing date",
      signers: [{ id: "s1", name: "Pat Olson", email: "pat@example.com" }],
      places: [{ signer: "s1", kind: "signature", page: sigs[0]!.page, x: sigs[0]!.x, y: sigs[0]!.y, w: sigs[0]!.w, h: sigs[0]!.h }],
    }),
  });
  const past = new Date(clock - 60_000).toISOString();
  const count = mailer.sent.length;
  for (const path of ["send", `change/${sent.docId}`]) {
    const rejected = await offer(path, past);
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /future|later/i);
  }
  assert.equal(mailer.sent.length, count);
  assert.deepEqual(await docs.list(10), [sent.docId]);
  assert.equal((await service.state(sent.docId)).status, "signed");

  // A valid offer can expire naturally. Its deadline is enforced even if the editor stayed open.
  const sentOffer = await offer("send", futureExpiry);
  assert.equal(sentOffer.status, 200);
  const expiredDoc = (await sentOffer.json()) as { docId: string };
  clock = Date.parse(futureExpiry) + 60_000;
  const update = await offer(`revise/${expiredDoc.docId}`, futureExpiry);
  assert.equal(update.status, 400);
  assert.match((await update.json()).error, /future|later/i);
  assert.equal((await service.state(expiredDoc.docId)).rev, 1);
  assert.equal(mailer.sent.length, count + 1);
  const expiredLiveHtml = await (await fetch(`${base}/d/${expiredDoc.docId}`)).text();
  assert.match(expiredLiveHtml, /class="doc-state">Expired</);
  assert.match(expiredLiveHtml, /Offer expired/);
  const expiredFreeze = await fetch(`${base}/d/${expiredDoc.docId}/freeze`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ rev: "1" }),
  });
  assert.equal(expiredFreeze.status, 400);
  assert.match(await expiredFreeze.text(), /expired/i);
  const renewed = await offer(`revise/${expiredDoc.docId}`, new Date(clock + 60_000).toISOString());
  assert.equal(renewed.status, 200);
  assert.equal((await service.state(expiredDoc.docId)).rev, 2);
  assert.equal(mailer.sent.length, count + 2);
});

test("signer-fillable PDF fields: interactive fields per signer, validation preserves values & code, live partial stamping, and /business list visibility", async (t) => {
  let clock = Date.parse("2026-12-01T12:00:00Z");
  const { base, cookie, origin } = await start(t, { now: () => new Date(clock) });
  const { readForm, sampleListingPdf } = await import("@yesdoc/core");
  const { verifyPdf } = await import("@yesdoc/verify");
  const sampleBytes = await sampleListingPdf();

  const up = (await (await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(sampleBytes),
  })).json()) as { pdf: string; spots: { page: number; kind: string; x: number; y: number; w: number; h: number; suggested?: true }[] };
  const sigs = up.spots.filter((s) => s.kind === "signature" && !s.suggested);

  const sentRes = await fetch(`${base}/business/upload/send`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Property Disclosure Statement",
      title: "SPDS — 42 Cedar Lane",
      fromName: "Northwind Realty",
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat@example.com", order: 1 },
        { id: "s2", name: "Jo Olson", email: "jo@example.com", order: 2 },
      ],
      places: [
        { signer: "s1", kind: "signature", page: sigs[0]!.page, x: sigs[0]!.x, y: sigs[0]!.y, w: sigs[0]!.w, h: sigs[0]!.h },
        { signer: "s1", kind: "text", id: "lawyer", label: "Buyer lawyer", required: true, page: 1, x: 72, y: 200, w: 180, h: 18 },
        { signer: "s1", kind: "check", id: "inspection", label: "Home inspection condition", required: true, page: 1, x: 54, y: 200, w: 14, h: 14 },
        { signer: "s2", kind: "signature", page: sigs[1]!.page, x: sigs[1]!.x, y: sigs[1]!.y, w: sigs[1]!.w, h: sigs[1]!.h },
        { signer: "s2", kind: "text", id: "forwarding", label: "Forwarding address", required: true, page: 1, x: 72, y: 168, w: 200, h: 18 },
      ],
    }),
  });
  assert.equal(sentRes.status, 200);
  const sent = (await sentRes.json()) as { docId: string };

  // /business list surfaces persisted multi-signer progress and Up next right from the log.
  const listBefore = await (await fetch(`${base}/business`, { headers: { cookie } })).text();
  assert.match(listBefore, /0\/2 signed/);
  assert.match(listBefore, /Up next: Pat Olson/);

  // Freeze and request code for Step 1 (Pat Olson).
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/freeze`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ rev: "1" }),
    })).status,
    303,
  );
  const c1Res = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const signHtml1 = await (await fetch(`${base}${c1Res.headers.get("location")!}`)).text();
  assert.match(signHtml1, /data-active-signer="s1"/);
  assert.match(signHtml1, /name="field_t_lawyer"/);
  assert.match(signHtml1, /name="field_c_inspection"/);
  assert.doesNotMatch(signHtml1, /name="field_t_forwarding"/);
  const ch1 = /name="challenge" value="([^"]+)"/.exec(signHtml1)![1]!;
  const code1 = /class="code">([^<]+)</.exec(signHtml1)![1]!;

  // Missing required text field returns 400, preserves checkbox, and keeps the code valid.
  const missingField = await fetch(`${base}/d/${sent.docId}/sign`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({
      challenge: ch1,
      code: code1,
      name: "Pat Olson",
      mark: JSON.stringify([[[20, 170], [180, 90], [340, 180]]]),
      field_c_inspection: "1",
      agree: "1",
    }),
  });
  assert.equal(missingField.status, 400);
  const errHtml = await missingField.text();
  assert.match(errHtml, /Fill in &quot;Buyer lawyer&quot; before signing/);
  assert.match(errHtml, /name="field_c_inspection" value="1" data-pdf-field="inspection" checked/);

  // A code that expires while Pat fills the PDF keeps only Pat's inputs for an inline retry.
  clock += 11 * 60_000;
  const expired = await fetch(`${base}/d/${sent.docId}/sign`, {
    method: "POST", headers: { origin },
    body: new URLSearchParams({
      challenge: ch1, code: code1, name: "Pat Olson", mark: JSON.stringify([[[20, 170], [180, 90], [340, 180]]]),
      field_t_lawyer: "Sarah Chen LLP", field_c_inspection: "1", agree: "1",
    }),
  });
  assert.equal(expired.status, 400);
  const retry = await expired.text();
  assert.match(retry, /That code has expired/);
  assert.match(retry, /name="field_t_lawyer" value="Sarah Chen LLP"/);
  assert.match(retry, /name="field_c_inspection" value="1" data-pdf-field="inspection" checked/);
  assert.doesNotMatch(retry, /name="field_t_forwarding"/);
  const renewed = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST", headers: { origin, accept: "application/json" },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const fresh = await renewed.json() as { challengeId: string; demoCode: string };
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge: fresh.challengeId,
        code: fresh.demoCode,
        name: "Pat Olson",
        mark: JSON.stringify([[[20, 170], [180, 90], [340, 180]]]),
        field_t_lawyer: "Sarah Chen LLP",
        field_c_inspection: "1",
        agree: "1",
      }),
    })).status,
    303,
  );

  // Between Step 1 and Step 2: /form.pdf already stamps Pat's text live, and /business shows 1/2 signed · Up next: Jo Olson.
  const midPdf = new Uint8Array(await (await fetch(`${base}/d/${sent.docId}/form.pdf`)).arrayBuffer());
  assert.match((await readForm(midPdf)).pages.map((p) => p.text).join("\n"), /Sarah Chen LLP/);
  const listMid = await (await fetch(`${base}/business`, { headers: { cookie } })).text();
  assert.match(listMid, /1\/2 signed/);
  assert.match(listMid, /Up next: Jo Olson/);

  // Step 2 (Jo Olson) sees only Jo's field, fills it, and completes the deal.
  const c2Res = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s2" }),
  });
  const signHtml2 = await (await fetch(`${base}${c2Res.headers.get("location")!}`)).text();
  assert.match(signHtml2, /data-active-signer="s2"/);
  assert.match(signHtml2, /name="field_t_forwarding"/);
  assert.doesNotMatch(signHtml2, /name="field_t_lawyer"/);
  const ch2 = /name="challenge" value="([^"]+)"/.exec(signHtml2)![1]!;
  const code2 = /class="code">([^<]+)</.exec(signHtml2)![1]!;
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge: ch2,
        code: code2,
        name: "Jo Olson",
        mark: JSON.stringify([[[30, 160], [190, 80], [350, 170]]]),
        field_t_forwarding: "55 Harbour Rd, Victoria",
        agree: "1",
      }),
    })).status,
    303,
  );

  // Final sealed PDF is intact and contains both signers' filled text.
  const sealedBytes = new Uint8Array(await (await fetch(`${base}/d/${sent.docId}/signed/1.pdf`)).arrayBuffer());
  assert.equal((await verifyPdf(sealedBytes)).status, "intact");
  const sealedText = (await readForm(sealedBytes)).pages.map((p) => p.text).join("\n");
  assert.match(sealedText, /Sarah Chen LLP/);
  assert.match(sealedText, /55 Harbour Rd, Victoria/);
});

test("realtor pro signing: Form Studio page reorder/delete, /business deal search (?q=), and the signature block", async (t) => {
  const { base, cookie, origin } = await start(t);
  const { sampleListingPdf } = await import("@yesdoc/core");
  const sampleBytes = await sampleListingPdf();

  // Upload 2-page form, reorder pages [2, 1], and drop page 1 via /business/upload/pages.
  const up = (await (await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(sampleBytes),
  })).json()) as { pdf: string; pageCount: number };
  assert.equal(up.pageCount, 2);

  const reorderedRes = await fetch(`${base}/business/upload/pages`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ pdf: up.pdf, pages: [2, 1] }),
  });
  assert.equal(reorderedRes.status, 200);
  const reordered = (await reorderedRes.json()) as { pdf: string; pageCount: number; spots: { page: number; kind: string }[] };
  assert.equal(reordered.pageCount, 2);
  assert.ok(reordered.spots.some((s) => s.kind === "signature" && s.page === 1));

  const trimmedRes = await fetch(`${base}/business/upload/pages`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ pdf: up.pdf, pages: [2] }),
  });
  assert.equal(trimmedRes.status, 200);
  const trimmed = (await trimmedRes.json()) as { pdf: string; pageCount: number; spots: { page: number; kind: string; x: number; y: number; w: number; h: number; suggested?: true }[] };
  assert.equal(trimmed.pageCount, 1);

  const badPages = await fetch(`${base}/business/upload/pages`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ pdf: up.pdf, pages: [1, 9] }),
  });
  assert.equal(badPages.status, 400);

  // Send two distinct deals and verify /business?q= search filters by title and signer email.
  const sig = trimmed.spots.find((s) => s.kind === "signature" && !s.suggested)!;
  const sendDeal = async (title: string, name: string, email: string) => {
    const res = await fetch(`${base}/business/upload/send`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie },
      body: JSON.stringify({
        pdf: trimmed.pdf,
        formName: title,
        title,
        fromName: "Northwind Realty",
        signers: [{ id: "s1", name, email }],
        places: [{ signer: "s1", kind: "signature", page: sig.page, x: sig.x, y: sig.y, w: sig.w, h: sig.h }],
      }),
    });
    assert.equal(res.status, 200);
    return (await res.json()) as { docId: string };
  };
  const cedar = await sendDeal("Listing — 42 Cedar Lane", "Pat Olson", "pat.olson@example.com");
  await sendDeal("Purchase — 19 Harbour Blvd", "Maya Lin", "maya.lin@example.com");

  const searchTitle = await (await fetch(`${base}/business?q=Cedar`, { headers: { cookie } })).text();
  assert.match(searchTitle, /1 agreement matching/);
  assert.match(searchTitle, /42 Cedar Lane/);
  assert.doesNotMatch(searchTitle, /19 Harbour Blvd/);
  assert.match(searchTitle, /class="search-clear"/);

  const searchEmail = await (await fetch(`${base}/business?q=maya.lin%40example.com`, { headers: { cookie } })).text();
  assert.match(searchEmail, /19 Harbour Blvd/);
  assert.doesNotMatch(searchEmail, /42 Cedar Lane/);

  const searchNone = await (await fetch(`${base}/business?q=nonexistent-address`, { headers: { cookie } })).text();
  assert.match(searchNone, /No agreements match/);
  assert.match(searchNone, /Show all agreements/);

  // Sign step renders progressive-enhancement Draw/Type mode toggle, style buttons, and Undo stroke.
  assert.equal(
    (await fetch(`${base}/d/${cedar.docId}/freeze`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ rev: "1" }),
    })).status,
    303,
  );
  const codeRes = await fetch(`${base}/d/${cedar.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const signHtml = await (await fetch(`${base}${codeRes.headers.get("location")!}`)).text();
  // The signature is drawn on main's signature block (#187); typed-as-handwriting marks were left out.
  assert.match(signHtml, /class="sig-block"/);
  assert.doesNotMatch(signHtml, /data-pad-modes/);
});

test("realtor deal lifecycle: visual Form Studio revise & change orders, recent forms / clone, direct ?as= signer links, and in-progress PDF", async (t) => {
  const { base, cookie, origin, mailer, service } = await start(t);
  const mails = mailer.sent;
  const { sampleListingPdf } = await import("@yesdoc/core");
  const up = (await (await fetch(`${base}/business/upload`, {
    method: "POST",
    headers: { "content-type": "application/pdf", origin, cookie },
    body: Buffer.from(await sampleListingPdf()),
  })).json()) as { pdf: string; spots: { kind: string; page: number; x: number; y: number; w: number; h: number; suggested?: true }[] };
  const sigs = up.spots.filter((s) => s.kind === "signature" && !s.suggested);
  assert.ok(sigs.length >= 2);

  // Send a 2-signer parallel PDF deal with a sender fill.
  const sentRes = await fetch(`${base}/business/upload/send`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Exclusive Listing Agreement",
      title: "Listing — 88 Maple Ave",
      fromName: "Northwind Realty",
      cc: [{ name: "Old transaction desk", email: "old-desk@example.com" }],
      note: "Deposit receipt for the previous owners.",
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat.old@example.com" },
        { id: "s2", name: "Jo Olson", email: "jo@example.com" },
      ],
      places: [
        { signer: "s1", kind: "signature", page: sigs[0]!.page, x: sigs[0]!.x, y: sigs[0]!.y, w: sigs[0]!.w, h: sigs[0]!.h },
        { signer: "s2", kind: "signature", page: sigs[1]!.page, x: sigs[1]!.x, y: sigs[1]!.y, w: sigs[1]!.w, h: sigs[1]!.h },
      ],
      fills: [{ kind: "text", text: "July 15, 2027", page: 1, x: 72, y: 650, w: 140, h: 18 }],
    }),
  });
  assert.equal(sentRes.status, 200);
  const sent = (await sentRes.json()) as { docId: string };

  // Multi-signer invite emails carry direct ?as=<signerId> links.
  const patMail = mails.find((m) => m.to === "pat.old@example.com");
  const joMail = mails.find((m) => m.to === "jo@example.com");
  assert.ok(patMail && joMail);
  assert.match(patMail.html ?? "", new RegExp(`/d/${sent.docId}\\?as=s1`));
  assert.match(joMail.html ?? "", new RegExp(`/d/${sent.docId}\\?as=s2`));

  // /business/d/:id shows "Use for a new client" and per-signer direct links & Copy SMS.
  const docHtml = await (await fetch(`${base}/business/d/${sent.docId}`, { headers: { cookie } })).text();
  assert.match(docHtml, new RegExp(`href="/business/upload\\?from=${sent.docId}"`));
  assert.match(docHtml, /Use for a new client/);
  assert.match(docHtml, /Copy Pat's link/);
  assert.match(docHtml, /Copy Jo's link/);
  assert.match(docHtml, new RegExp(`/d/${sent.docId}\\?as=s2`));

  // /business/upload lists "Reuse a recent form" linking to ?from=<docId>.
  const uploadHtml = await (await fetch(`${base}/business/upload`, { headers: { cookie } })).text();
  assert.match(uploadHtml, /Reuse a recent form/);
  assert.match(uploadHtml, new RegExp(`href="/business/upload\\?from=${sent.docId}"`));

  // Clicking "Revise" (POST /business/build with from) routes PDF deals into Form Studio (?revise=), not raw JSON.
  const revRedirect = await fetch(`${base}/business/build`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ from: sent.docId }),
  });
  assert.equal(revRedirect.status, 303);
  assert.equal(revRedirect.headers.get("location"), `/business/upload?revise=${sent.docId}`);

  // Request details belong to this deal and must never travel to a new client.
  const reason = "Please correct my closing date.";
  await service.ask(sent.docId, { text: reason, baseRev: 1, signerId: "s1" });
  const seedFor = async (mode: string) => (await fetch(`${base}/business/upload/doc/${sent.docId}?mode=${mode}&ask=1`, { headers: { cookie } })).json();
  assert.equal((await seedFor("revise")).requestText, reason);
  assert.doesNotMatch(JSON.stringify(await seedFor("from")), /correct my closing date/);
  await service.withdrawAsk(sent.docId, 1, "s1");

  // Revision stays on the existing deal. A new client starts with field positions only.
  const revSeed = (await (await fetch(`${base}/business/upload/doc/${sent.docId}?mode=revise`, { headers: { cookie } })).json()) as {
    mode: string;
    baseRev: number;
    cc: { email: string }[];
    signers: { id: string; name: string; email: string }[];
    places: unknown[];
    fills: { text?: string }[];
  };
  assert.equal(revSeed.mode, "revise");
  assert.equal(revSeed.baseRev, 1);
  assert.equal(revSeed.signers[0]!.email, "pat.old@example.com");
  assert.equal(revSeed.cc[0]!.email, "old-desk@example.com");
  assert.equal(revSeed.places.length, 2);
  assert.equal(revSeed.fills[0]!.text, "July 15, 2027");

  const fromSeed = (await (await fetch(`${base}/business/upload/doc/${sent.docId}?mode=from`, { headers: { cookie } })).json()) as {
    mode: string;
    signers: { id: string; name: string; email: string }[];
    places: unknown[];
    fills: unknown[];
  };
  assert.equal(fromSeed.mode, "from");
  assert.equal(fromSeed.signers[0]!.name, "");
  assert.equal(fromSeed.signers[0]!.email, "");
  assert.equal(fromSeed.places.length, 2);
  assert.deepEqual(fromSeed.fills, []);
  assert.doesNotMatch(JSON.stringify(fromSeed), /@example\.com|previous owners|88 Maple Ave|July 15, 2027/);
  assert.ok(!JSON.stringify(fromSeed).includes(up.pdf), "the old PDF can itself contain the last client's details");

  // Visual revision requires a note, enforces baseRev, and updates signer email & fill on the same link.
  const missingNote = await fetch(`${base}/business/upload/revise/${sent.docId}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({ pdf: up.pdf, title: "Listing — 88 Maple Ave", signers: revSeed.signers, places: revSeed.places, baseRev: 1 }),
  });
  assert.equal(missingNote.status, 400);

  const staleRev = await fetch(`${base}/business/upload/revise/${sent.docId}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Exclusive Listing Agreement",
      title: "Listing — 88 Maple Ave",
      fromName: "Northwind Realty",
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat.new@example.com" },
        { id: "s2", name: "Jo Olson", email: "jo@example.com" },
      ],
      places: revSeed.places,
      revisionNote: "Updated Pat's email",
      baseRev: 99,
    }),
  });
  assert.equal(staleRev.status, 409);

  const okRev = await fetch(`${base}/business/upload/revise/${sent.docId}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Exclusive Listing Agreement",
      title: "Listing — 88 Maple Ave",
      fromName: "Northwind Realty",
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat.new@example.com" },
        { id: "s2", name: "Jo Olson", email: "jo@example.com" },
      ],
      places: revSeed.places,
      fills: [{ kind: "text", text: "July 20, 2027", page: 1, x: 72, y: 650, w: 140, h: 18 }],
      revisionNote: "Updated Pat's email and closing date",
      baseRev: 1,
    }),
  });
  assert.equal(okRev.status, 200);
  assert.ok(mails.some((m) => m.to === "pat.new@example.com" && /Updated Pat's email/.test(m.text)));

  // Opening /d/:id?as=s2 preserves ?as=s2 through freeze and pre-selects Jo Olson at #sign.
  const liveAsJo = await (await fetch(`${base}/d/${sent.docId}?as=s2`)).text();
  assert.match(liveAsJo, /<input type="hidden" name="as" value="s2">/);
  const freezeRes = await fetch(`${base}/d/${sent.docId}/freeze`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ rev: "2", as: "s2" }),
  });
  assert.equal(freezeRes.status, 303);
  assert.equal(freezeRes.headers.get("location"), `/d/${sent.docId}?as=s2#sign`);

  const signAsJo = await (await fetch(`${base}/d/${sent.docId}?as=s2`)).text();
  assert.match(signAsJo, /To sign as <strong>Jo Olson<\/strong>/);
  assert.match(signAsJo, /Not Jo Olson\? Choose another signer/);

  // Jo signs; dashboard shows "In-progress PDF" download, and revisiting ?as=s2 notes Jo already signed.
  const joCodeRes = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s2" }),
  });
  const joSignHtml = await (await fetch(`${base}${joCodeRes.headers.get("location")!}`)).text();
  const joChallenge = /name="challenge" value="([^"]+)"/.exec(joSignHtml)![1]!;
  const joCode = /class="code">([^<]+)</.exec(joSignHtml)![1]!;
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge: joChallenge,
        code: joCode,
        name: "Jo Olson",
        mark: JSON.stringify([[[20, 150], [200, 90], [380, 160]]]),
        agree: "1",
      }),
    })).status,
    303,
  );

  const midBiz = await (await fetch(`${base}/business/d/${sent.docId}`, { headers: { cookie } })).text();
  assert.match(midBiz, /In-progress PDF/);
  assert.match(midBiz, new RegExp(`/d/${sent.docId}/v/1\\.pdf\\?download=1`));
  const joAgain = await (await fetch(`${base}/d/${sent.docId}?as=s2`)).text();
  assert.match(joAgain, /Jo Olson has already signed this agreement\./);
  assert.match(joAgain, /Still to sign: Pat Olson/);
  assert.ok(joAgain.includes(`href="/d/${sent.docId}#sign"`));
  assert.doesNotMatch(joAgain, /Send me a code|id="sign-form"|Request a change|Send verification code/);
  const asPat = await (await fetch(`${base}/d/${sent.docId}?as=s1`)).text();
  assert.match(asPat, /To sign as <strong>Pat Olson<\/strong>/);
  assert.match(asPat, /Send me a code/);
  assert.match(asPat, /data-places=/);

  // Pat signs to seal; then "Propose a change" redirects to ?change=<docId> and posts via /business/upload/change/:id.
  const patCodeRes = await fetch(`${base}/d/${sent.docId}/code`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams({ n: "1", signer: "s1" }),
  });
  const patSignHtml = await (await fetch(`${base}${patCodeRes.headers.get("location")!}`)).text();
  const patChallenge = /name="challenge" value="([^"]+)"/.exec(patSignHtml)![1]!;
  const patCode = /class="code">([^<]+)</.exec(patSignHtml)![1]!;
  assert.equal(
    (await fetch(`${base}/d/${sent.docId}/sign`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({
        challenge: patChallenge,
        code: patCode,
        name: "Pat Olson",
        mark: JSON.stringify([[[20, 150], [200, 90], [380, 160]]]),
        agree: "1",
      }),
    })).status,
    303,
  );

  const changeRedirect = await fetch(`${base}/business/build`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin, cookie },
    body: new URLSearchParams({ from: sent.docId }),
  });
  assert.equal(changeRedirect.status, 303);
  assert.equal(changeRedirect.headers.get("location"), `/business/upload?change=${sent.docId}`);

  const changeRes = await fetch(`${base}/business/upload/change/${sent.docId}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify({
      pdf: up.pdf,
      formName: "Exclusive Listing Agreement",
      title: "Listing — 88 Maple Ave",
      fromName: "Northwind Realty",
      signers: [
        { id: "s1", name: "Pat Olson", email: "pat.new@example.com" },
        { id: "s2", name: "Jo Olson", email: "jo@example.com" },
      ],
      places: revSeed.places,
      fills: [{ kind: "text", text: "August 1, 2027", page: 1, x: 72, y: 650, w: 140, h: 18 }],
      revisionNote: "Extended closing to August 1, 2027",
      baseRev: 2,
    }),
  });
  assert.equal(changeRes.status, 200);
});

test("a pilot signup needs a valid email code, keeps plan interest private and creates one usable account", async (t) => {
  const { base, origin, mailer, cookie } = await start(t, { accounts: memoryAccounts(), pilot: true });
  const form = "/pilot?plan=solo";
  const get = (path: string, session = "") => fetch(base + path, { headers: { cookie: session }, redirect: "manual" });
  const post = (path: string, fields: Record<string, string>, session = "") => fetch(base + path, {
    method: "POST", redirect: "manual", headers: { origin, cookie: session }, body: new URLSearchParams(fields),
  });
  const page = await get(form);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("cache-control")!, /no-store/);
  assert.match(await page.text(), /<form method="post" action="\/pilot\?plan=solo"[^]*?name="email"/);
  assert.equal((await post(form, { email: "not-an-address" })).status, 400);
  assert.equal(mailer.sent.length, 0);
  const email = "Jan@Example.test";
  const sent = await post(form, { email });
  assert.match(await sent.text(), /name="code"/);
  assert.equal(mailer.sent[0]?.to, "jan@example.test");
  const code = /^\d{6}\b/.exec(mailer.sent[0]!.subject)![0]!;
  for (const invalid of [code + "1", "anything" + code, code.slice(0, 3) + "x" + code.slice(3), code === "000000" ? "123456" : "000000"]) {
    assert.equal((await post(form, { email, code: invalid })).status, 400);
  }
  const list = () => get("/business/pilots", cookie).then((r) => r.text());
  assert.doesNotMatch(await list(), /jan@example/);
  const joined = await post(form, { email, code: "  " + code.slice(0, 3) + "\u00a0\u2009\u200b" + code.slice(3) + "  " });
  assert.equal(joined.status, 303);
  assert.equal(joined.headers.get("location"), "/pilot");
  const session = joined.headers.getSetCookie()[0]!.split(";")[0]!;
  assert.equal((await get("/business", session)).status, 200);
  assert.equal((await get("/business/pilots", session)).status, 404);
  assert.equal((await get("/business/pilots")).status, 303);
  const confirmation = await (await get("/pilot", session)).text();
  assert.match(confirmation, /jan@example\.test/);
  assert.doesNotMatch(await (await get("/pilot")).text(), /jan@example/);
  assert.equal((await post(form, { email, code })).status, 400);
  assert.equal((await post("/pilot?plan=business", { join: "1" }, session)).status, 303);
  const report = await list();
  assert.equal(report.match(/jan@example\.test/g)?.length, 1);
  assert.match(report, /Solo/);
  assert.doesNotMatch(await (await get("/pricing")).text(), /jan@example/);
});

const founderEmail = "owner@example.test";
const signupTools = ({ base, origin, cookie }: Awaited<ReturnType<typeof start>>) => ({
  post: (path: string, fields: Record<string, string>, session = "") => fetch(base + path, {
    method: "POST", redirect: "manual", headers: { origin, cookie: session }, body: new URLSearchParams(fields),
  }),
  owner: (path = "/business/pilots") => fetch(base + path, { headers: { cookie } }).then(r => r.text()),
});

test("the founder can distinguish earlier account holders from pilot members without backfilling any alerts", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const accounts = sqliteAccounts(db);
  const reviewer = { email: "reviewer@example.test", passcode: "demo-review-only" };
  const createdAt = "2026-11-01T12:00:00Z";
  for (const [id, email] of Object.entries({ guest: "guest:visitor", review: reviewer.email, prior: "prior@example.test", pilot: "pilot@example.test" })) {
    await accounts.ensure({ id, email, createdAt });
  }
  const app = await start(t, { accounts, reviewer, pilot: true, founderEmail, demo: false });
  await joinPilot(app.store, "pilot", "business", new Date(createdAt));
  const { post, owner } = signupTools(app);
  const report = await owner();
  assert.match(report, /1 of 25 pilot spots claimed/);
  assert.equal(report.match(/pilot@example\.test/g)?.length, 1);
  assert.match(report, /Other recent accounts[^]*prior@example\.test[^]*Pilot not claimed/);
  assert.doesNotMatch(report, /guest:visitor|reviewer@example\.test|Retry founder alert/);
  const email = "prior@example.test";
  await post("/business/signin", { email });
  const login = await post("/business/signin", { email, code: app.mailer.sent[0]!.subject.slice(0, 6) });
  assert.equal(login.status, 303);
  assert.equal(app.mailer.sent.length, 1);
});

test("only a verified pilot claim sends the founder one private notice with its original spot and interest", async t => {
  const app = await start(t, { accounts: memoryAccounts(), pilot: true, founderEmail, demo: false });
  const { post, owner } = signupTools(app);
  const url = "/pilot?plan=business";
  const email = "builder@example.test";
  await post(url, { email });
  const code = app.mailer.sent[0]!.subject.slice(0, 6);
  await post(url, { email, code: "no" });
  assert.equal(app.mailer.sent.length, 1);
  const joined = await post(url, { email, code });
  assert.equal(joined.status, 303);
  const cookie = joined.headers.getSetCookie()[0]!.split(";")[0]!;
  const client = await fetch(app.base + "/business", { headers: { cookie } }).then(r => r.text());
  assert.doesNotMatch(client, /owner@example\.test|business\/pilots/);
  await Promise.all([post("/pilot", { join: "1" }, cookie), post("/pilot?plan=solo", { join: "1" }, cookie)]);
  assert.equal(app.mailer.sent.length, 2);
  const notice = app.mailer.sent[1]!;
  assert.equal(notice.to, founderEmail);
  assert.equal(notice.timeoutMs, 3000);
  assert.equal(app.mailer.sent[0]!.timeoutMs, undefined);
  assert.match(notice.subject, /pilot.*1 of 25/i);
  assert.doesNotMatch(notice.subject, /@/);
  assert.match(notice.text, /builder@example\.test/);
  assert.match(notice.text, /Plan interest.*Business/);
  assert.match(notice.text, /https:\/\/yesdoc\.test\/business\/pilots/);
  assert.doesNotMatch(notice.text, /code|\/signin\/|\/d\/|token/i);
  assert.match(await owner("/business"), /href="\/business\/pilots"/);
  const report = await owner();
  assert.match(report, /Pilot spot 1/);
  assert.match(report, /Alert accepted/);
  assert.match(report, /Business interest/);
});

test("founder sees first ordinary accounts separately from waitlist claims, including a link login and a subsequent pilot request", async t => {
  const app = await start(t, { accounts: memoryAccounts(), pilot: true, founderEmail, demo: false, now: () => new Date("2026-12-15T17:00:00Z") });
  const { post, owner } = signupTools(app);
  const email = "tester@example.test";
  const code = async (address: string) => {
    await post("/business/signin", { email: address });
    return post("/business/signin", { email: address, code: app.mailer.sent.at(-1)!.subject.slice(0, 6) });
  };
  const notices = () => app.mailer.sent.filter(m => m.to === founderEmail);
  const login = await code(email);
  assert.equal(login.status, 303);
  assert.equal(notices().length, 1);
  assert.match(notices()[0]!.subject, /new account/i);
  assert.match(notices()[0]!.text, /tester@example\.test/);
  assert.equal((await code(email)).status, 303);
  assert.equal(notices().length, 1, "same clock instant doesn't mean the same account joined twice");
  await post("/business/signin", { email: "via-link@example.test" });
  const link = /\/business\/signin\/[A-Za-z0-9_-]{22}/.exec(app.mailer.sent.at(-1)!.text)![0];
  await fetch(app.base + link);
  assert.equal(notices().length, 1);
  assert.equal((await post(link, {})).status, 303);
  assert.equal(notices().length, 2);
  assert.match(notices()[1]!.text, /via-link@example\.test/);
  for (let n = 0; n < PILOT_LIMIT; n++) await joinPilot(app.store, "legacy-" + n, "solo", new Date());
  const cookie = login.headers.getSetCookie()[0]!.split(";")[0]!;
  const claim = () => post("/pilot?plan=solo", { join: "1" }, cookie);
  await Promise.all([claim(), claim()]);
  assert.equal(notices().length, 3);
  assert.match(notices()[2]!.subject, /waitlist spot 1/i);
  assert.match(notices()[2]!.text, /Plan interest.*Solo/);
  const report = await owner();
  assert.match(report, /Waitlist spot 1/);
  assert.match(report, /via-link@example\.test/);
  assert.doesNotMatch(report, /Pilot spot 1 of 25/);
  assert.match(report, /href="\/business\/pilots\?page=2"/);
  assert.match(await owner("/business/pilots?page=2"), /Pilot spot 1 of 25/);
});

test("an assistant’s sample or unconfirmed send never alerts the founder, and a confirmed sender reveals no agreement details", async t => {
  const app = await start(t, { accounts: memoryAccounts(), founderEmail, demo: false, openSend: { sends: memoryWaitingSends() } });
  const send = (document: ReturnType<typeof sampleDoc>) => fetch(app.base + "/api/send", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ document }),
  });
  const notices = () => app.mailer.sent.filter(m => m.to === founderEmail);
  const doc = sampleDoc("2026-12-01");
  const self = "sample@example.test";
  assert.equal((await send({ ...doc, from: { ...doc.from, email: self }, signers: doc.signers.map(s => ({ ...s, email: self })) })).status, 201);
  assert.equal((await send({ ...doc, from: { ...doc.from, email: "sender@example.test" } })).status, 202);
  const confirm = /\/confirm\/[\w-]{22}/.exec(app.mailer.sent.at(-1)!.text)![0]!;
  assert.equal((await fetch(app.base + confirm)).status, 200);
  assert.equal(notices().length, 0);
  const { post } = signupTools(app);
  assert.equal((await post(confirm, {})).status, 303);
  await post(confirm, {});
  assert.equal(notices().length, 1);
  assert.match(notices()[0]!.text, /sender@example\.test/);
  assert.doesNotMatch(notices()[0]!.text, /sample@|Elm Street|Rivera|photography|\/confirm|\/d\//i);
});

test("a sample becomes one founder alert at first verified sign-in, or one pilot alert if they join the pilot first", async t => {
  const app = await start(t, { accounts: memoryAccounts(), pilot: true, founderEmail, demo: false, openSend: { sends: memoryWaitingSends() } });
  const { post, owner } = signupTools(app);
  const doc = sampleDoc("2026-12-01");
  const notices = () => app.mailer.sent.filter(m => m.to === founderEmail);
  const verify = async (email: string, path = "/business/signin") => {
    await post(path, { email });
    assert.equal((await post(path, { email, code: app.mailer.sent.at(-1)!.subject.slice(0, 6) })).status, 303);
  };
  const email = "trying@example.test";
  const sample = () => post("/try", { email, document: JSON.stringify(doc) });
  assert.equal((await sample()).status, 303);
  assert.equal(notices().length, 0);
  assert.doesNotMatch(await owner(), /trying@example\.test/);
  await verify(email);
  assert.equal(notices().length, 1);
  assert.match(notices()[0]!.subject, /New account/);
  assert.match(await owner(), /trying@example\.test/);
  await sample();
  await verify(email);
  assert.equal(notices().length, 1);
  const second = "pilot-first@example.test";
  const self = { ...doc, from: { ...doc.from, email: second }, signers: doc.signers.map(s => ({ ...s, email: second })) };
  const sent = await fetch(app.base + "/api/send", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ document: self }) });
  assert.equal(sent.status, 201);
  await verify(second, "/pilot");
  await verify(second);
  assert.equal(notices().length, 2);
  assert.match(notices()[1]!.subject, /Pilot spot 1/);
});

for (const waiting of [false, true]) test(`the owner can recover a ${waiting ? "waitlist" : "pilot"} alert even when its initial claim failed`, async t => {
  const accounts = memoryAccounts();
  const logs: string[] = [];
  const app = await start(t, { accounts, pilot: true, founderEmail, demo: false, log: message => logs.push(message) });
  const { post, owner } = signupTools(app);
  await accounts.ensure({ id: "legacy", email: "earlier@example.test", createdAt: new Date().toISOString() });
  await joinPilot(app.store, "legacy", "business", new Date());
  if (waiting) for (let n = 1; n < PILOT_LIMIT; n++) await joinPilot(app.store, "legacy-" + n, "solo", new Date());
  const append = app.store.appendEvent.bind(app.store);
  let down = true;
  app.store.appendEvent = async (id, line, prev) => {
    if (down && id.startsWith("host:founder:")) throw Error("Temporary outage");
    return append(id, line, prev);
  };
  const email = "recovery@example.test";
  await post("/pilot", { email });
  const joined = await post("/pilot", { email, code: app.mailer.sent[0]!.subject.slice(0, 6) });
  assert.equal(joined.status, 303);
  assert.equal(app.mailer.sent.length, 1);
  assert.ok(logs.includes("yesdoc.delivery.founder_write_failed"));
  const report = await owner();
  assert.match(report, /Alert not sent/);
  const retry = /name="retry" value="([^"]+)"/.exec(report)![1]!;
  down = false;
  const submit = (token: string, cookie = app.cookie) => post("/business/pilots", { retry: token }, cookie);
  assert.equal((await submit("pilot.legacy.missing")).status, 409);
  assert.notEqual((await submit(retry, joined.headers.getSetCookie()[0]!.split(";")[0]!)).status, 303);
  assert.equal(app.mailer.sent.length, 1);
  await Promise.all([submit(retry), submit(retry)]);
  assert.equal((await submit(retry)).status, 409);
  assert.equal(app.mailer.sent.length, 2);
  assert.equal(app.mailer.sent[1]!.to, founderEmail);
  assert.match(app.mailer.sent[1]!.subject, waiting ? /Waitlist spot 1/ : /Pilot spot 2/);
  assert.match(await owner(), /Alert accepted/);
});

test("an unavailable founder inbox never blocks a pilot, and only the owner can retry an unconfirmed alert", async t => {
  const mailer = memoryMailer();
  const logs: string[] = [];
  let refused = true;
  const app = await start(t, { accounts: memoryAccounts(), pilot: true, founderEmail, demo: false,
    log: s => logs.push(s), links: { from: "alerts@example.test", mailer: { async send(mail) {
      await mailer.send(mail);
      if (refused && mail.to === founderEmail) throw Error("Confidential customer signup " + mail.text);
    } } },
  });
  const { post, owner } = signupTools(app);
  const email = "owner-of-a-shop@example.test";
  await post("/pilot", { email });
  const joined = await post("/pilot", { email, code: mailer.sent[0]!.subject.slice(0, 6) });
  assert.equal(joined.status, 303);
  assert.ok(logs.includes("yesdoc.delivery.founder_failed"));
  assert.doesNotMatch(logs.join(" "), /Confidential|owner-of-a-shop|owner@example/);
  const session = joined.headers.getSetCookie()[0]!.split(";")[0]!;
  const report = await owner();
  assert.doesNotMatch(report, /href="\/business\/usage"/);
  assert.match(report, /Alert unconfirmed/);
  const retry = /name="retry" value="([^"]+)"/.exec(report)![1]!;
  const again = (cookie: string) => post("/business/pilots", { retry }, cookie);
  refused = false;
  assert.notEqual((await again(session)).status, 303);
  assert.equal(mailer.sent.length, 2);
  assert.ok((await Promise.all([again(app.cookie), again(app.cookie)])).some(r => r.status === 303));
  await again(app.cookie);
  assert.equal(mailer.sent.length, 3);
  assert.equal(mailer.sent[1]!.to, founderEmail);
  assert.ok(mailer.sent[1]!.idempotencyKey);
  assert.deepEqual(mailer.sent[2], mailer.sent[1]);
  assert.match(await owner(), /Alert accepted/);
  assert.doesNotMatch(await owner(), /name="retry"/);
});

test("visitors can compare proposed prices and go straight to pilot signup without starting a subscription", async (t) => {
  const { base } = await start(t, { accounts: memoryAccounts(), pilot: true });
  const home = await (await fetch(base + "/")).text();
  assert.ok(home.includes('href="/pricing">See pricing</a>'));
  assert.doesNotMatch(home, /Preview sender plans/);
  for (const path of ["/", "/contractors", "/ai", "/pdf", "/developers", "/guides", "/trust"]) {
    const page = await (await fetch(base + path)).text();
    assert.match(page, /<header[^]*?href="\/pricing"[^>]*>Pricing<\/a>[^]*?<\/header>/, path);
    assert.match(page, /<footer[^]*?href="\/pricing">Pricing<\/a>/, path);
  }
  const page = await (await fetch(base + "/pricing")).text();
  assert.match(page, /Planned monthly prices/);
  assert.match(page, /3 new agreements a month/);
  for (const amount of [0, 19, 49]) assert.ok(page.includes("$" + amount + "</strong> CAD / month"));
  assert.doesNotMatch(page, /Ask about (Solo|Business)|mailto:/);
  for (const plan of ["solo", "business"]) {
    assert.ok(page.includes(`href="/pilot?plan=${plan}">Join the free pilot`));
  }
  assert.doesNotMatch(page, /checkout|subscribe now|<form|home\.js|widget-data/i);
  assert.match(await (await fetch(base + "/sitemap.xml")).text(), /<loc>https:\/\/yesdoc\.test\/pricing<\/loc>/);
  assert.match(await (await fetch(base + "/robots.txt")).text(), /Allow: \/pricing\$/);
  const contact = await start(t, { accounts: memoryAccounts(), pilot: true, supportEmail: "hello@yesdoc.test" });
  const withEmail = await (await fetch(contact.base + "/pricing")).text();
  assert.ok(withEmail.includes('href="/pilot?plan=business"'));
  assert.doesNotMatch(withEmail, /mailto:/);
  const disabled = await start(t);
  const fallback = await (await fetch(disabled.base + "/pricing")).text();
  assert.doesNotMatch(fallback, /href="\/pilot|Ask about Solo/);
});

for (const tooLong of [null, "sender", "signer", "office"] as const) {
  const scenario = tooLong ? `rejects a 255-character ${tooLong === "office" ? "CC" : tooLong} address before mailing` : "preserves 254-character sender, signer and CC addresses";
  test(`Form Studio email review ${scenario}`, async (t) => {
    const { base, origin, cookie, service, mailer } = await start(t);
    const sample = await fetch(`${base}/business/upload/sample`, { method: "POST", headers: { origin, cookie } });
    assert.equal(sample.status, 200);
    const { pdf } = await sample.json() as { pdf: string };
    // The first 200 characters are also syntactically valid but identify a different mailbox.
    const email = (role: "sender" | "signer" | "office") => {
      const length = role === tooLong ? 255 : 254;
      const prefix = `${role}@${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.`;
      const suffix = ".example.test";
      return prefix + "d".repeat(length - prefix.length - suffix.length) + suffix;
    };
    const result = await fetch(`${base}/business/upload/send`, {
      method: "POST",
      headers: { "content-type": "application/json", origin, cookie },
      body: JSON.stringify({
        pdf,
        fromName: "Listing office",
        fromEmail: email("sender"),
        signers: [{ id: "s1", name: "Pat Olson", email: email("signer") }],
        cc: [{ email: email("office") }],
        places: [{ signer: "s1", kind: "signature", page: 1, x: 72, y: 150, w: 160, h: 22 }],
      }),
    });
    if (tooLong) {
      assert.equal(result.status, 400);
      assert.match(await result.text(), /email/i);
      assert.equal(mailer.sent.length, 0);
      return;
    }
    assert.equal(result.status, 200);
    const { docId } = await result.json() as { docId: string };
    const { doc } = await service.doc(docId);
    assert.equal(doc.from.email, email("sender"));
    assert.equal(doc.signers[0]!.email, email("signer"));
    assert.equal(doc.cc?.[0]?.email, email("office"));
    assert.equal(mailer.sent[0]!.to, email("signer"));
    assert.equal(mailer.sent[0]!.replyTo, email("sender"));
  });
}

test("only the owner sees seal usage, successful operations and the exposed annual budget", async (t) => {
  let reads = 0;
  const row = { bytes: 1_500_000, agreements: 9, changes: 1, interim: 4, invoices: 2, receipts: 4, paid: 6 };
  const { base, origin, mailer, cookie } = await start(t, { accounts: memoryAccounts(), pilot: true,
    usage: async () => {
      reads++;
      return { totals: row, month: row, first: "2026-12-15", term: { start: "2026-12-01", limit: 1000, attempted: 953, returned: 950, errors: 2 } };
    },
  });
  const path = base + "/business/usage";
  assert.equal((await fetch(path, {redirect: "manual"})).status, 303);
  const email = "business@example.test";
  const login = (code?: string) => fetch(base + "/pilot", {method: "POST", redirect: "manual", headers: {origin}, body: new URLSearchParams(code ? {email,code} : {email})});
  await login();
  const signed = await login(mailer.sent[0]!.text.match(/\d{6}/)![0]);
  assert.equal((await fetch(path, { headers: { cookie: signed.headers.getSetCookie()[0]!.split(";")[0]! } })).status, 404);
  assert.equal(reads, 0);
  const res = await fetch(path, {headers:{cookie}});
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control")!, /no-store/);
  const html = await res.text();
  for (const phrase of ["953 of 1,000", "950 successful", "1 unresolved", "1.50 MB", "Approved changes", "47 attempts left", "2026-12-15"])
    assert.ok(html.includes(phrase), phrase);
  assert.equal(reads, 1);
});
