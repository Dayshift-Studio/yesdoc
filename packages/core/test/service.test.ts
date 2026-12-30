// The whole flow, end to end: send, revise, freeze, code, sign, seal, check.
// The sealed file is checked three ways: @yesdoc/verify, this host's store,
// and pdfsig from poppler as the independent check.

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

import { PDFDocument } from "pdf-lib";

import { sha256 } from "../src/canonical.ts";
import { CODE_TRIES, CODE_TTL_MS, CODES_PER_VERSION, demoFromEnv, maskEmail, type CodeMessage } from "../src/codes.ts";
import { fileSealKey } from "../src/seal-key.ts";
import { nextSays, obligations, standingSays } from "../src/obligations.ts";
import { SigningService, YesdocError, type DocInput, type DraftInput, type ServiceOptions } from "../src/service.ts";
import { SqliteStore } from "../src/store-sqlite.ts";
import { GENESIS, LogConflict, type Store } from "../src/store.ts";
import { appendLog } from "../src/log.ts";

const run = promisify(execFile);

const draft: DraftInput = {
  title: "Estimate",
  from: { name: "Northwind Plumbing", address: "12 Example St", email: "office@example.com" },
  to: { name: "Sam Rivera", address: "40 Sample Ave" },
  date: "2026-12-01",
  intro: "Replace the water heater in the basement.",
  items: [
    { id: "labour", text: "Labour", qty: 4, unit: "hr", unitCents: 9500 },
    { id: "tank", text: "40 gal tank heater", qty: 1, unitCents: 140000, kind: "choice", group: "heater", on: true },
    { id: "tankless", text: "Tankless heater", qty: 1, unitCents: 310000, kind: "choice", group: "heater" },
    { id: "pan", text: "Drain pan", qty: 1, unitCents: 6000, kind: "optional", on: false },
  ],
  taxBps: 500,
  taxLabel: "GST",
  currency: "CAD",
  terms: "Valid for 30 days.",
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
};

const mark = [[[10, 10], [200, 120], [400, 40]]];

// Share the keys across tests: making a 3072-bit key takes a moment.
const home = mkdtempSync(join(tmpdir(), "yesdoc-service-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });
const finalSealKey = fileSealKey({ dir: join(home, "final-key"), commonName: "Completed agreements" });

function setup(options: Pick<ServiceOptions, "demo" | "finalSealKey" | "useFinalSeal"> & { store?: Store; clock?: { t: number } } = {}) {
  const store = options.store ?? new SqliteStore(":memory:");
  const sent: CodeMessage[] = [];
  const clock = options.clock ?? { t: Date.parse("2026-12-01T18:00:00Z") };
  const service = new SigningService({
    store,
    sealKey,
    finalSealKey: options.finalSealKey,
    useFinalSeal: options.useFinalSeal,
    sender: options.demo ? undefined : { send: async (m) => void sent.push(m) },
    demo: options.demo,
    sealedBy: "the test install",
    verifyUrl: "https://example.com/check",
    now: () => new Date(clock.t),
  });
  return { store, service, sent, clock, lastCode: () => sent.at(-1)!.code };
}

const fails = (code: string) => (error: unknown) => error instanceof YesdocError && error.code === code;
const unexpectedCheck = async () => assert.fail("This PDF should not require a final seal decision");

async function text(pdf: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-text-"));
  try {
    writeFileSync(join(dir, "f.pdf"), pdf);
    return (await run("pdftotext", ["-layout", join(dir, "f.pdf"), "-"])).stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function pdfsig(pdf: Uint8Array) {
  const dir = mkdtempSync(join(tmpdir(), "yesdoc-sig-"));
  try {
    writeFileSync(join(dir, "f.pdf"), pdf);
    return await run("pdfsig", ["-nocert", join(dir, "f.pdf")]).then(
      (r) => r.stdout,
      (e: { stdout?: string }) => e.stdout ?? "",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a remembered signer must review the current frozen version, even if only the choices changed", async () => {
  const { service } = setup({ useFinalSeal: unexpectedCheck });
  const { docId } = await service.create(draft);
  const reviewed = await service.freeze(docId, 1);
  const current = await service.freeze(docId, 1, { on: { pan: true } });
  const signature = {
    typedName: "Sam Rivera", mark, agree: true,
    confirmed: { email: "sam@example.com", at: "2026-12-01T17:30:00Z", doc: "earlier", challenge: "prior" },
  };
  await assert.rejects(service.signConfirmed(docId, { ...signature, n: reviewed.n }), fails("superseded"));
  await assert.rejects(service.signConfirmed(docId, { ...signature, n: current.n, typedName: "S\u202eam" }), fails("name_needed"));
  assert.equal((await service.state(docId)).version?.signatures.length, 0);
  assert.equal((await service.signConfirmed(docId, { ...signature, n: current.n })).n, current.n);
});

test("a final seal decision belongs to one document and an unavailable decision never downgrades it", async () => {
  const store = new SqliteStore(":memory:");
  const finalCopies: string[] = [];
  const commit = store.commitEvent.bind(store);
  store.commitEvent = async (line, record) => {
    const saved = await commit(line, record);
    if (saved && "seal" in record && record.seal.final) finalCopies.push(record.seal.sha256);
    return saved;
  };
  let eligible: string | undefined;
  const { service, lastCode } = setup({
    store,
    finalSealKey,
    useFinalSeal: async (id) => {
      if (!eligible) throw new Error("eligibility unavailable");
      return id === eligible;
    },
  });
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, 1);
  const input = { challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true };
  for (const typedName of ["\u200b", "Sam\u202e Rivera", "\u200d", "Sam\nRivera", "Sam\u0000Rivera"])
    await assert.rejects(service.sign(docId, { ...input, typedName }), fails("name_needed"));
  await assert.rejects(service.sign(docId, input), /eligibility unavailable/);
  assert.equal((await service.state(docId)).status, "frozen");
  eligible = docId;
  await service.sign(docId, input);
  const approved = await service.check(await service.sealedPdf(docId));
  assert.equal(approved.certificate, await service.finalSealCertificate());
  assert.equal("final" in (await service.audit(docId)).lines.at(-1)!.data, false);
  const other = await service.create(draft);
  await service.freeze(other.docId, 1);
  const code = await service.requestCode(other.docId, 1);
  await service.sign(other.docId, { ...input, challengeId: code.challengeId, code: lastCode() });
  const regular = await service.check(await service.sealedPdf(other.docId));
  assert.equal(regular.certificate, await service.sealCertificate());
  assert.equal(regular.seal, "intact");
  assert.deepEqual(finalCopies, [approved.sha256]);
});

test("send, revise, freeze, sign, seal and check, end to end", async (t) => {
  const { service, sent, lastCode } = setup();

  // The business sends revision 1, and the signer picks on the live page.
  const { docId, rev } = await service.create(draft, "First estimate");
  assert.equal(rev, 1);
  const live = await service.preview(docId, { group: { heater: "tankless" } });
  assert.equal(live.shown.totalCents, (38000 + 310000) * 1.05);

  // The signer taps Sign: version 1 is frozen and drawn.
  const v1 = await service.freeze(docId, 1, { group: { heater: "tankless" } });
  assert.equal(v1.n, 1);
  assert.equal(sha256(await service.versionPdf(docId, 1)), v1.pdf);
  await service.requestCode(docId, 1);
  const staleCode = lastCode();

  // The business revises: version 1 is thrown away.
  await assert.rejects(service.revise(docId, draft, "Nothing"), fails("unchanged"));
  const revised = { ...draft, items: [...draft.items, { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2500 }] };
  assert.equal((await service.revise(docId, revised, "Added shut-off valves")).rev, 2);
  let state = await service.state(docId);
  assert.equal(state.status, "open");
  assert.equal(state.version, undefined);
  await assert.rejects(service.requestCode(docId, 1), fails("not_frozen"));

  // A signer still looking at revision 1 can't freeze it.
  await assert.rejects(service.freeze(docId, 1, {}), fails("revised"));

  // Version 2 from revision 2. The code sent for version 1 no longer signs.
  const v2 = await service.freeze(docId, 2, { on: { pan: true } });
  assert.equal(v2.n, 2);
  await assert.rejects(service.requestCode(docId, 1), fails("superseded"));
  const request = await service.requestCode(docId, 2);
  assert.equal(request.sentTo, "s•••@example.com");
  assert.equal(request.demoCode, undefined);
  assert.equal(sent.at(-1)!.to, "sam@example.com");
  assert.equal(sent.at(-1)!.n, 2);

  const signing = { challengeId: request.challengeId, typedName: "Sam Rivera", mark, agree: true, client: { ip: "203.0.113.7" } };
  await assert.rejects(service.sign(docId, { ...signing, code: staleCode === lastCode() ? "000000" : staleCode }), fails("code_wrong"));
  await assert.rejects(service.sign(docId, { ...signing, code: lastCode(), agree: false }), fails("not_agreed"));
  await assert.rejects(service.sign(docId, { ...signing, code: lastCode(), mark: "a squiggle" }), fails("bad_mark"));

  state = await service.state(docId);
  const headBefore = state.head;
  const signed = await service.sign(docId, { ...signing, code: lastCode() });
  assert.equal(signed.n, 2);

  // The log: the nodes, an intact chain, and "signed" right on the head the page names.
  const { lines, check } = await service.audit(docId);
  assert.ok(check.ok);
  assert.deepEqual(lines.map((l) => l.kind), ["sent", "frozen", "code.sent", "revised", "frozen", "code.sent", "code.wrong", "signed"]);
  assert.equal(lines.at(-1)!.prev, headBefore.hash);
  assert.equal(lines[3]!.data.discards, 1);
  state = await service.state(docId);
  assert.equal(state.status, "signed");
  assert.deepEqual(state.nodes.map((n) => n.kind), ["sent", "revised", "signed"]);

  // The sealed file: the shown pages unchanged, plus a signature page.
  const sealed = await service.sealedPdf(docId);
  assert.equal(sha256(sealed), signed.sealed);
  const shown = await service.versionPdf(docId, 2);
  assert.equal(
    (await PDFDocument.load(sealed)).getPageCount(),
    (await PDFDocument.load(shown)).getPageCount() + 1,
  );
  const words = await text(sealed);
  assert.match(words, /Signature page/);
  assert.match(words, /A code sent to s•••@example\.com/);
  assert.match(words, new RegExp(headBefore.hash));
  assert.match(words, /I agree to Estimate, version 2, for a total of \$1,984\.50 CAD/);
  assert.doesNotMatch(words, /DEMO/);
  assert.doesNotMatch(words, /legally binding|identity verified/i);

  // The check page: the seal holds, it is this install's, and the host agrees.
  const ok = await service.check(sealed);
  assert.equal(ok.seal, "intact");
  assert.ok(ok.sealedByThisInstall);
  assert.deepEqual(ok.host, { n: 2, sealedAt: "2026-12-01T18:00:00.000Z" });
  assert.equal(ok.certificate, await service.sealCertificate());
  assert.deepEqual(Object.keys(ok.host!), ["n", "sealedAt"]);

  // A changed file: the seal breaks and the host doesn't know it.
  const changed = Buffer.from(sealed);
  changed[200] = changed[200] === 0x41 ? 0x42 : 0x41;
  const bad = await service.check(changed);
  assert.equal(bad.seal, "broken");
  assert.equal(bad.host, null);

  // After signing, nothing more is frozen, revised or signed.
  await assert.rejects(service.revise(docId, { ...revised, title: "Estimate B" }, "Change"), fails("signed"));
  await assert.rejects(service.freeze(docId, 2, {}), fails("signed"));
  await assert.rejects(service.requestCode(docId, 2), fails("signed"));

  // The independent check.
  try {
    await run("pdfsig", ["-v"]);
  } catch {
    t.diagnostic("pdfsig is not installed; skipped the poppler check");
    return;
  }
  const out = await pdfsig(sealed);
  assert.match(out, /Signature Validation: Signature is Valid\./);
  assert.match(out, /Total document signed/);
  assert.doesNotMatch(await pdfsig(changed), /Signature is Valid/);
});

test("a code is used once, expires, and locks after five wrong tries", async () => {
  const { service, clock, lastCode } = setup();
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  const base = { typedName: "Sam Rivera", mark, agree: true };

  // Expired.
  const late = await service.requestCode(docId, 1);
  clock.t += CODE_TTL_MS;
  await assert.rejects(service.sign(docId, { ...base, challengeId: late.challengeId, code: lastCode() }), fails("code_expired"));

  // Locked after the last wrong try, even with the right code.
  const locked = await service.requestCode(docId, 1);
  const right = lastCode();
  const wrong = right === "000000" ? "000001" : "000000";
  for (let i = CODE_TRIES - 1; i >= 0; i -= 1)
    await assert.rejects(service.sign(docId, { ...base, challengeId: locked.challengeId, code: wrong }), (e: unknown) => fails("code_wrong")(e) && (e as YesdocError).details.triesLeft === i);
  await assert.rejects(service.sign(docId, { ...base, challengeId: locked.challengeId, code: right }), fails("code_locked"));
  await assert.rejects(service.sign(docId, { ...base, challengeId: "nope", code: right }), fails("code_missing"));

  // Picking again freezes version 2: a code for version 1 no longer signs.
  const old = await service.requestCode(docId, 1);
  const oldCode = lastCode();
  await service.freeze(docId, 1, { on: { pan: true } });
  await assert.rejects(service.sign(docId, { ...base, challengeId: old.challengeId, code: oldCode }), fails("code_superseded"));

  // A code that worked can't be used again.
  const good = await service.requestCode(docId, 2);
  const code = lastCode();
  await service.sign(docId, { ...base, challengeId: good.challengeId, code });
  await assert.rejects(service.sign(docId, { ...base, challengeId: good.challengeId, code }), fails("signed"));
});

test("a signer with a phone gets the code by text when the install can text, and the certificate says so", async () => {
  const store = new SqliteStore(":memory:");
  const sent: CodeMessage[] = [];
  const texting = new SigningService({ store, sealKey, sender: { texts: true, send: async (m) => void sent.push(m) }, sealedBy: "the test install", now: () => new Date("2026-12-01T18:00:00Z") });
  const withPhone = { ...draft, signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com", phone: "+17805739863" }] };
  const { docId } = await texting.create(withPhone);
  await texting.freeze(docId, 1);
  const asked = await texting.requestCode(docId, 1);
  assert.equal(asked.sentTo, "•••9863");
  assert.deepEqual([sent.at(-1)!.to, sent.at(-1)!.by], ["+17805739863", "text"]);
  assert.equal(texting.codeGoesTo(withPhone.signers[0]!), "•••9863");
  await texting.sign(docId, { typedName: "Sam Rivera", mark, agree: true, challengeId: asked.challengeId, code: sent.at(-1)!.code });
  const pdf = await texting.sealedPdf(docId);
  assert.match(await text(pdf), /A code sent by text to •••9863/);

  // An install that can't text sends it to the email, phone or not.
  const { service, sent: mailed } = setup();
  const other = await service.create(withPhone);
  await service.freeze(other.docId, 1);
  assert.equal((await service.requestCode(other.docId, 1)).sentTo, maskEmail("sam@example.com"));
  assert.deepEqual([mailed.at(-1)!.to, mailed.at(-1)!.by], ["sam@example.com", "email"]);
});

test("only so many codes per version", async () => {
  const { service } = setup();
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  for (let i = 0; i < CODES_PER_VERSION; i += 1) await service.requestCode(docId, 1);
  await assert.rejects(service.requestCode(docId, 1), fails("too_many_codes"));
  // Tapping Sign again freezes a new version, with a fresh allowance.
  await service.freeze(docId, 1);
  await service.requestCode(docId, 2);
});

test("demo mode shows the code and says the page proves nothing", async () => {
  assert.equal(demoFromEnv({}), false);
  assert.equal(demoFromEnv({ YESDOC_DEMO_SHOW_CODE: "1" }), true);
  assert.throws(() => new SigningService({ store: new SqliteStore(":memory:"), sealKey }), fails("no_sender"));

  const { service } = setup({ demo: true });
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  const request = await service.requestCode(docId, 1);
  assert.match(request.demoCode!, /^\d{6}$/);
  await service.sign(docId, { challengeId: request.challengeId, code: request.demoCode!, typedName: "Sam Rivera", mark, agree: true });
  const words = await text(await service.sealedPdf(docId));
  assert.match(words, /DEMO: the code was shown on screen/);
  assert.match(words, /Nothing: demo mode showed the code on screen/);
  assert.equal((await service.audit(docId)).lines.at(-1)!.data.demo, true);
});

test("if the log moves while sealing, the original code can finish the signature on retry", async () => {
  const inner = new SqliteStore(":memory:");
  let race = false;
  // Another writer appends right after the code checks out.
  const store: Store = Object.assign(Object.create(inner) as Store, {
    consumeChallenge: async (...args: Parameters<Store["consumeChallenge"]>) => {
      const result = await inner.consumeChallenge(...args);
      if (race) await appendLog(inner, docId, { kind: "code.wrong", data: { challenge: "elsewhere", triesLeft: 4 } });
      return result;
    },
  });
  const { service, lastCode } = setup({ store });
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  const request = await service.requestCode(docId, 1);
  race = true;
  await assert.rejects(
    service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true }),
    LogConflict,
  );
  assert.equal((await service.state(docId)).status, "frozen");
  assert.equal((await inner.readLog(docId)).some((l) => l.kind === "signed"), false);
  race = false;
  await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  assert.equal((await service.state(docId)).status, "signed");
});

test("a failed freeze releases its number and a legacy orphan can be bypassed", async () => {
  const store = new SqliteStore(":memory:");
  const { service } = setup({ store });
  const { docId } = await service.create(draft);
  store.db.exec(`CREATE TEMP TRIGGER fail_freeze BEFORE INSERT ON log WHEN NEW.kind = 'frozen'
    BEGIN SELECT RAISE(ABORT, 'failed freeze'); END;`);
  await assert.rejects(service.freeze(docId, 1), /failed freeze/);
  assert.equal(await store.getVersion(docId, 1), undefined);
  assert.equal((await service.state(docId)).status, "open");
  store.db.exec("DROP TRIGGER fail_freeze");

  // Simulate a pre-upgrade failure between putVersion and appendEvent.
  const orphan = { docId, n: 1, bytes: "{}", fingerprint: sha256("{}") };
  await store.putVersion(orphan);
  await assert.rejects(service.version(docId, 1), fails("not_found"));
  const frozen = await service.freeze(docId, 1, { on: { pan: true } });
  assert.equal(frozen.n, 2);
  assert.deepEqual(await store.getVersion(docId, 1), orphan);
  assert.equal(sha256(await service.versionPdf(docId, 2)), frozen.pdf);
});

test("a seal index failure rolls back the signature, invoice or payment that needed it", async () => {
  const store = new SqliteStore(":memory:");
  const { service, lastCode } = setup({ store });
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, 1);
  const input = { challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true };
  const fail = () => store.db.exec(`CREATE TEMP TRIGGER fail_seal BEFORE INSERT ON seals
    BEGIN SELECT RAISE(ABORT, 'failed seal'); END;`);
  const recover = () => store.db.exec("DROP TRIGGER fail_seal");

  fail();
  await assert.rejects(service.sign(docId, input), /failed seal/);
  assert.equal((await service.state(docId)).status, "frozen");
  recover();
  const signed = await service.sign(docId, input);
  assert.ok(await store.findSealByHash(signed.sealed));

  fail();
  await assert.rejects(service.invoice(docId, { amountCents: 5000 }), /failed seal/);
  assert.equal((await service.state(docId)).invoicedCents, 0);
  recover();
  const invoice = await service.invoice(docId, { amountCents: 5000 });
  assert.equal(invoice.i, 1);
  assert.ok(await store.findSealByHash(invoice.sealed));

  fail();
  await assert.rejects(service.recordPayment(docId, invoice.i), /failed seal/);
  assert.equal((await service.state(docId)).paidCents, 0);
  recover();
  const paid = await service.recordPayment(docId, invoice.i);
  assert.equal(paid.p, 1);
  assert.ok(await store.findSealByHash(paid.sealed));
});

test("after signing, a change is a change order: the signed version stands until the change is signed", async () => {
  const { service, lastCode, store } = setup({ finalSealKey });
  const signIt = async (docId: string, n: number) => {
    const request = await service.requestCode(docId, n);
    return service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  };
  const { docId } = await service.create(draft, "First estimate");
  await assert.rejects(service.proposeChange(docId, draft, "Too early"), fails("not_signed"));
  await service.freeze(docId, 1, { group: { heater: "tankless" } });
  const first = await signIt(docId, 1);
  const total1 = (await service.version(docId, 1)).totalCents;

  // A signed document can't be revised, only changed by a change order.
  const more = { ...draft, items: [...draft.items, { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2500 }] };
  await assert.rejects(service.revise(docId, more, "Valves"), fails("signed"));
  await assert.rejects(service.proposeChange(docId, more, " "), fails("note_needed"));
  await assert.rejects(service.proposeChange(docId, draft, "Nothing"), fails("unchanged"));
  await assert.rejects(service.withdrawChange(docId), fails("no_change"));
  assert.equal(await service.changeOrder(docId), undefined);

  // Proposed: the reader is asked again, and version 1 still stands.
  assert.deepEqual(await service.proposeChange(docId, more, "The old valves are seized"), { k: 1, rev: 2 });
  let state = await service.state(docId);
  assert.equal(state.status, "open");
  assert.deepEqual([state.change?.k, state.signed?.n, state.signed?.rev, state.rev], [1, 1, 1, 2]);
  assert.equal(sha256(await service.sealedPdf(docId)), first.sealed);
  await assert.rejects(service.proposeChange(docId, more, "Again"), fails("change_open"));
  const order = (await service.changeOrder(docId))!;
  assert.deepEqual([order.k, order.since, order.changes.map((c) => c.say)], [1, 1, ['Added: "Shut-off valves", 2 at $25.00 each.']]);

  // Withdrawn: back to version 1 exactly, and nothing can be frozen.
  await service.withdrawChange(docId);
  assert.deepEqual(await service.changeOrder(state), order, "a review in progress still describes the version it started with");
  assert.equal(await service.changeOrder(docId), undefined);
  state = await service.state(docId);
  assert.deepEqual([state.status, state.rev, state.change, state.version?.n], ["signed", 1, undefined, 1]);
  await assert.rejects(service.freeze(docId, 1, {}), fails("signed"));

  // Proposed again, revised while open, then signed through the same steps.
  assert.deepEqual(await service.proposeChange(docId, more, "The old valves are seized"), { k: 2, rev: 3 });
  const cheaper = { ...draft, items: [...draft.items, { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2000 }] };
  await assert.rejects(service.revise(docId, draft, "Never mind"), fails("unchanged"));
  assert.deepEqual(await service.revise(docId, cheaper, "Found them cheaper"), { rev: 4 });
  // The reader's earlier pick is theirs to make again; here they keep the tankless heater.
  await assert.rejects(service.freeze(docId, 3, {}), fails("revised"));
  const v2 = await service.freeze(docId, 4, { group: { heater: "tankless" } });
  assert.equal(v2.n, 2);
  const frozen = await service.version(docId, 2);
  assert.deepEqual(frozen.change, {
    k: 2,
    since: 1,
    note: "The old valves are seized Found them cheaper",
    changes: ['Added: "Shut-off valves", 2 at $20.00 each.'],
    wasTotalCents: total1,
    stepPaymentCount: 0,
  });
  assert.equal(frozen.totalCents, total1 + 4000 * 1.05);
  const pages = await text(await service.versionPdf(docId, 2));
  for (const words of ["Change order 2", "This changes version 1, which was signed.", "Found them cheaper", 'Added: "Shut-off valves", 2 at $20.00 each.', "was $3,654.00 in version 1"])
    assert.ok(pages.includes(words), `the change order PDF is missing "${words}"`);
  assert.equal(sha256(await service.sealedPdf(docId)), first.sealed);

  const second = await signIt(docId, 2);
  state = await service.state(docId);
  assert.deepEqual([state.status, state.signed?.n, state.signed?.rev, state.change, state.changes], ["signed", 2, 4, undefined, 2]);
  assert.deepEqual(state.nodes.map((node) => node.kind), ["sent", "signed", "proposed", "withdrawn", "proposed", "revised", "change"]);
  // Both sealed files are kept: the agreement as it stands, and as it stood.
  assert.equal(sha256(await service.sealedPdf(docId)), second.sealed);
  assert.equal(sha256(await service.sealedPdf(docId, 1)), first.sealed);
  await assert.rejects(service.sealedPdf(docId, 3), fails("not_found"));
  const sealed = await service.sealedPdf(docId);
  for (const n of [1, 2]) {
    const copy = await service.sealedPdf(docId, n);
    const checked = await service.check(copy);
    assert.equal(checked.seal, "intact");
    assert.equal(checked.certificate, await service.finalSealCertificate());
    assert.equal(checked.sealedByThisInstall, true);
    assert.equal(checked.host?.n, n);
  }
  // Removing the final key never rewrites a signed copy or loses its record.
  const restarted = setup({ store }).service;
  assert.equal(await restarted.finalSealCertificate(), undefined);
  const old = await restarted.check(await restarted.sealedPdf(docId, 1));
  assert.equal(old.sha256, first.sealed);
  assert.equal(old.seal, "intact");
  assert.equal(old.sealedByThisInstall, false);
  assert.equal(old.host?.n, 1);
  // Nothing is drawn on the pages the signer was shown: only the signature page carries its footer.
  const footed = (await text(sealed)).split("\f").filter((pageText) => pageText.includes("signature page · page"));
  assert.equal(footed.length, 1);
  assert.match(await text(sealed), /I agree to change order 2 to Estimate, which replaces version 1 with version 2, for a new total of/);
  assert.match(await pdfsig(sealed), /Signature is Valid|Signature Validation: Signature is Valid/);
  // A third change order is numbered on from the withdrawn one.
  assert.deepEqual(await service.proposeChange(docId, more, "Back to the first valves"), { k: 3, rev: 5 });
});

test("what changed between revisions is told in sentences", async () => {
  const { service } = setup();
  const { docId } = await service.create(draft, "First estimate");
  assert.deepEqual(await service.changes(docId, 1), { from: 1, to: 1, changes: [], notes: [] });
  await service.revise(docId, { ...draft, items: [...draft.items, { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2500 }] }, "Added the valves");
  await service.revise(docId, { ...draft, title: "Estimate, final", items: [...draft.items, { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2000 }] }, "Better price on the valves");
  const since1 = await service.changes(docId, 1);
  assert.deepEqual(since1.changes.map((c) => c.say), [
    'The title is now "Estimate, final", was "Estimate".',
    'Added: "Shut-off valves", 2 at $20.00 each.',
  ]);
  assert.deepEqual(since1.notes.map((n) => [n.rev, n.note]), [[2, "Added the valves"], [3, "Better price on the valves"]]);
  const since2 = await service.changes(docId, 2);
  assert.deepEqual(since2.changes.map((c) => [c.at, c.say]), [
    ["title", 'The title is now "Estimate, final", was "Estimate".'],
    ["valve", '"Shut-off valves" is now $20.00 each, was $25.00.'],
  ]);
  assert.equal((await service.changes(docId, 1, 2)).changes.length, 1);
  assert.equal((await service.revision(docId, 1)).title, "Estimate");
  await assert.rejects(service.changes(docId, 4), fails("not_found"));
  await assert.rejects(service.changes(docId, 0), fails("not_found"));
  await assert.rejects(service.revision(docId, 9), fails("not_found"));
});

test("a bad draft is refused when it is sent", async () => {
  const { service } = setup();
  await assert.rejects(service.create({ ...draft, signers: [] }), fails("bad_draft"));
  await assert.rejects(service.create({ ...draft, signers: [...draft.signers, { id: "s2", name: "B", email: "Sam@example.com" }] }), fails("bad_draft"));
  await assert.rejects(service.create({ ...draft, signers: [{ id: "s1", name: "Sam", email: "not an email" }] }), fails("bad_draft"));
  await assert.rejects(service.create({ ...draft, date: "1 Dec" }), fails("bad_draft"));
  await assert.rejects(service.create({ ...draft, items: [{ id: "a", text: "A", qty: 1, unitCents: 10.5 }] }), fails("bad_draft"));
  await assert.rejects(service.create({ ...draft, items: [draft.items[0]!, draft.items[0]!] }), fails("bad_draft"));
  await assert.rejects(service.state("nope"), fails("not_found"));
  const { docId } = await service.create(draft);
  // The live page sets a refused answer aside and says so; freezing refuses it.
  const refused = await service.preview(docId, { on: { labour: false, pan: true } });
  assert.deepEqual(refused.problems.map((p) => p.at), ["on.labour"]);
  assert.deepEqual(refused.answers, { on: { pan: true } });
  await assert.rejects(service.freeze(docId, 1, { on: { labour: false } }), fails("bad_pick"));
  await assert.rejects(service.freeze(docId, 1, { choice: { heater: "tankless" } }), fails("bad_pick"));
  await assert.rejects(service.revise(docId, { ...draft, title: "B" }, "  "), fails("note_needed"));
  assert.equal((await service.state(docId)).head.prev, GENESIS);
  assert.equal(maskEmail("jo@example.com"), "j•••@example.com");
});

async function signedJob(ctx: ReturnType<typeof setup>) {
  const job: DocInput = {
    yesdoc: 1, title: "Deck repairs", from: draft.from, to: draft.to, date: draft.date, currency: "CAD", signers: draft.signers,
    tax: { bps: 500, label: "GST", number: "123456789 RT0001" },
    parts: [{ kind: "lines", id: "work", items: [{ id: "deck", text: "Replace rail", qty: 1, unitCents: 10000 }] }],
  };
  const { docId } = await ctx.service.create(job);
  const sign = async (rev: number) => {
    const { n } = await ctx.service.freeze(docId, rev);
    const { challengeId } = await ctx.service.requestCode(docId, n);
    await ctx.service.sign(docId, { challengeId, code: ctx.lastCode(), typedName: "Sam Rivera", mark, agree: true });
  };
  await sign(1);
  return { docId, job, sign };
}

test("invoice numbers span jobs for one business, survive concurrent issuance, and never identify the owner", async () => {
  const ctx = setup();
  const { service, store } = ctx;
  const other = setup({ store }).service;
  const a = await signedJob(ctx);
  const b = await signedJob(ctx);
  const c = await signedJob(ctx);
  const owner = "private-account-987";
  const amountCents = 2100;
  const issued = await Promise.all([service.invoice(a.docId, { owner, amountCents }), other.invoice(b.docId, { owner, amountCents })]);
  assert.deepEqual(issued.map(item => item.number).sort(), ["INV-000001", "INV-000002"]);
  assert.deepEqual(issued.map(item => item.i), [1, 1]);
  for (const [idx, id] of [a.docId, b.docId].entries()) {
    const pdf = await service.statementPdf(id, "invoice", 1);
    assert.ok((await text(pdf)).includes(`Invoice ${issued[idx]!.number}`));
    assert.equal((await service.state(id)).invoices[0]!.number, issued[idx]!.number);
    assert.ok(!JSON.stringify(await service.audit(id)).includes(owner));
    assert.ok(!(await text(pdf)).includes(owner));
  }
  await service.voidInvoice(a.docId, 1, "Wrong work period");
  assert.equal((await other.invoice(a.docId, { owner, amountCents })).number, "INV-000003");
  assert.equal((await service.invoice(c.docId, { owner: "another business", amountCents })).number, "INV-000001");
  const counter = await store.readLog("host:invoice:" + sha256(owner));
  assert.equal(counter.length, 3);
  assert.ok(counter.every(line => Object.keys(line.data).length === 0));
});

test("an interrupted invoice never reuses a reserved business number or changes the document index", async () => {
  const store = new SqliteStore(":memory:");
  const ctx = setup({ store });
  const { docId } = await signedJob(ctx);
  const commit = store.commitEvent.bind(store);
  let fail = true;
  store.commitEvent = async (line, record) => {
    if (fail && line.kind === "invoice.sent") {
      fail = false;
      throw new Error("interrupted commit");
    }
    return commit(line, record);
  };
  const input = { owner: "private-account", amountCents: 5250 };
  await assert.rejects(ctx.service.invoice(docId, input), /interrupted commit/);
  assert.deepEqual((await ctx.service.state(docId)).invoices, []);
  const invoice = await ctx.service.invoice(docId, input);
  assert.equal(invoice.i, 1);
  assert.equal(invoice.number, "INV-000002");
  await ctx.service.voidInvoice(docId, invoice.i, "Duplicate request");
  await assert.rejects(ctx.service.recordPayment(docId, invoice.i), /Invoice INV-000002 was voided/);
});

test("partial invoices and receipts allocate GST once to the penny and retain the invoiced version after a change", async () => {
  const ctx = setup();
  const { service, clock } = ctx;
  const { docId, job, sign } = await signedJob(ctx);
  const invoice = (amountCents: number) => service.invoice(docId, { owner: "deck-co", amountCents });
  const first = await invoice(3333);
  const second = await invoice(3333);
  await invoice(3834);
  const original = await service.statementPdf(docId, "invoice", first.i);
  const words = await text(original);
  assert.match(words, /GST \(5%\).*\$1\.59/);
  assert.match(words, /123456789 RT0001/);
  assert.match(words, /Before tax\s+\$31\.74/);
  assert.deepEqual((await service.state(docId)).invoices.map(inv => inv.taxCents), [159, 158, 183]);
  await service.voidInvoice(docId, second.i, "Revise scope");
  await invoice(3333);
  assert.equal((await service.state(docId)).invoices.at(-1)!.taxCents, 158);

  await service.recordPayment(docId, first.i, { amountCents: 1667 });
  clock.t += 86_400_000;
  const { rev } = await service.proposeChange(docId, {
    ...job, title: "Deck and stairs", tax: { label: "HST", bps: 1300, number: "changed" },
  }, "Updated scope and tax");
  await sign(rev);
  const paid = await service.recordPayment(docId, first.i);
  const receipt = await service.statementPdf(docId, "receipt", paid.p);
  const str = await text(receipt);
  assert.match(str, /Receipt for invoice INV-000001/);
  assert.match(str, /Deck repairs, version 1, signed 2026-12-01/);
  assert.match(str, /GST \(5%\).*\$0\.79/);
  assert.match(str, /123456789 RT0001/);
  assert.doesNotMatch(str, /HST|signed 2026-12-02/);
  assert.equal((await service.check(receipt)).host?.n, 1);
  assert.deepEqual((await service.state(docId)).invoices[0]!.payments.map(p => p.taxCents), [80, 79]);
  assert.deepEqual(await service.statementPdf(docId, "invoice", first.i), original);
});

test("old invoices without tax allocations keep their identifiers and never invent payment tax", async () => {
  const ctx = setup();
  const { docId } = await signedJob(ctx);
  await appendLog(ctx.store, docId, { kind: "invoice.sent", data: { n: 1, i: 1, amountCents: 1050, sealed: "original" } });
  const { p } = await ctx.service.recordPayment(docId, 1);
  const receipt = await text(await ctx.service.statementPdf(docId, "receipt", p));
  assert.match(receipt, /Receipt for invoice 1/);
  assert.doesNotMatch(receipt, /INV-|\$5\.00/);
  const legacy = (await ctx.service.state(docId)).invoices[0]!;
  assert.equal(legacy.number, undefined);
  assert.equal(legacy.payments[0]!.taxCents, undefined);
  const next = await ctx.service.invoice(docId, { owner: "deck-co", amountCents: 2100 });
  assert.deepEqual([next.i, next.number], [2, "INV-000001"]);
});

test("a receipt after a signed price cut distinguishes the old invoice from the amount still collectible", async () => {
  const ctx = setup();
  const { docId, job, sign } = await signedJob(ctx);
  const { service } = ctx;
  const original = await service.invoice(docId, { amountCents: 10500 });
  job.parts.find(p => p.kind === "lines")!.items[0]!.unitCents = 5000;
  await sign((await service.proposeChange(docId, job, "Reduced scope")).rev);
  await service.recordPayment(docId, original.i, { amountCents: 2000 });
  const words = await text(await service.statementPdf(docId, "receipt", 1));
  assert.match(words, /Original invoice balance\s+\$85\.00/);
  assert.match(words, /Collectible across the agreement\s+\$32\.50/);
  assert.doesNotMatch(words, /Still owing on invoice/);
  assert.equal(sha256(await service.statementPdf(docId, "invoice", 1)), original.sealed);
  await assert.rejects(service.recordPayment(docId, original.i, { amountCents: 3251 }), fails("over_total"));
});

test("a signed document is invoiced and paid on the same log, each as its own sealed PDF", async () => {
  let signing = true;
  const { service, lastCode } = setup({ finalSealKey, useFinalSeal: async () => signing || unexpectedCheck() });
  const { docId } = await service.create(draft, "First estimate");
  await assert.rejects(service.invoice(docId, { amountCents: 1000 }), fails("not_signed"));
  await service.freeze(docId, 1, { group: { heater: "tankless" } });
  const request = await service.requestCode(docId, 1);
  const signed = await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  signing = false;
  const total = (await service.version(docId, 1)).totalCents;
  assert.equal(total, 365400);

  // A deposit, then the rest. Amounts are whole cents, and together they can't pass the signed total.
  for (const amountCents of [0, -5, 10.5, "100" as unknown as number])
    await assert.rejects(service.invoice(docId, { amountCents }), fails("bad_amount"));
  await assert.rejects(service.invoice(docId, { amountCents: 1000, due: "next week" }), fails("bad_date"));
  await assert.rejects(service.invoice(docId, { amountCents: total + 1 }), fails("over_total"));
  const deposit = await service.invoice(docId, { amountCents: 100000, due: "2026-12-15", note: "Deposit before we order the heater" });
  assert.equal(deposit.i, 1);
  await assert.rejects(service.invoice(docId, { amountCents: total - 100000 + 1 }), fails("over_total"));

  const invoicePdf = await service.statementPdf(docId, "invoice", 1);
  assert.equal(sha256(invoicePdf), deposit.sealed);
  const invoiceText = await text(invoicePdf);
  for (const words of ["Invoice 1", "Estimate, version 1, signed 2026-12-01", "Northwind Plumbing", "Sam Rivera", "$1,000.00", "2026-12-15", "Deposit before we order the heater", "$3,654.00", "$2,654.00", "not signed by the client"])
    assert.ok(invoiceText.includes(words), `the invoice is missing "${words}"`);
  assert.match(await pdfsig(invoicePdf), /Signature Validation: Signature is Valid\./);
  const checked = await service.check(invoicePdf);
  assert.equal(checked.seal, "intact");
  assert.equal(checked.certificate, await service.sealCertificate());
  assert.equal(checked.sealedByThisInstall, true);
  assert.equal(checked.host?.n, 1);

  // The signed agreement is untouched.
  let state = await service.state(docId);
  assert.equal(state.status, "signed");
  assert.equal(state.signed?.sealed, signed.sealed);
  assert.equal(state.invoicedCents, 100000);

  // Part of it is paid, then the rest. A payment can't pass what is owing.
  await assert.rejects(service.recordPayment(docId, 2), fails("not_found"));
  await assert.rejects(service.recordPayment(docId, 1, { amountCents: 100001 }), fails("over_invoice"));
  const part = await service.recordPayment(docId, 1, { amountCents: 40000, note: "E-transfer" });
  assert.deepEqual([part.p, part.owingCents], [1, 60000]);
  await assert.rejects(service.voidInvoice(docId, 1, "Mistake"), fails("paid"));
  const rest = await service.recordPayment(docId, 1);
  assert.deepEqual([rest.p, rest.owingCents], [2, 0]);
  await assert.rejects(service.recordPayment(docId, 1), fails("paid"));
  const receiptPdf = await service.statementPdf(docId, "receipt", 2);
  const payment = await service.check(receiptPdf);
  assert.equal(payment.seal, "intact");
  assert.equal(payment.certificate, await service.sealCertificate());
  assert.notEqual(payment.certificate, await service.finalSealCertificate());
  assert.equal(payment.sealedByThisInstall, true);
  assert.equal(payment.host?.n, 1);
  const receipt = await text(receiptPdf);
  for (const words of ["Receipt for invoice 1", "Payment received", "$600.00", "Still owing on invoice 1", "$0.00"])
    assert.ok(receipt.includes(words), `the receipt is missing "${words}"`);
  assert.match(await pdfsig(await service.statementPdf(docId, "receipt", 1)), /Signature Validation: Signature is Valid\./);

  // An unpaid invoice can be voided with a reason; its amount can be invoiced again.
  const wrong = await service.invoice(docId, { amountCents: total - 100000 });
  await assert.rejects(service.invoice(docId, { amountCents: 1 }), fails("over_total"));
  await assert.rejects(service.voidInvoice(docId, wrong.i, " "), fails("note_needed"));
  await service.voidInvoice(docId, wrong.i, "Wrong amount");
  await assert.rejects(service.recordPayment(docId, wrong.i), fails("voided"));
  await service.invoice(docId, { amountCents: 5000 });

  state = await service.state(docId);
  assert.deepEqual([state.invoicedCents, state.paidCents, state.invoices.length], [105000, 100000, 3]);
  assert.deepEqual(state.nodes.map((node) => node.kind), ["sent", "signed", "invoice", "paid", "paid", "invoice", "voided", "invoice"]);
  assert.equal((await service.audit(docId)).check.ok, true);

  // Billing more than the signed total takes a change order, which raises the limit once it is signed.
  const more = { ...draft, items: [...draft.items, { id: "valve", text: "Shut-off valves", qty: 2, unitCents: 2500 }] };
  await service.proposeChange(docId, more, "Valves");
  await service.invoice(docId, { amountCents: 1000 });
  assert.equal((await service.state(docId)).status, "open");
});

test("a document with no priced lines can be invoiced for any amount", async () => {
  const { service, lastCode } = setup();
  const { docId } = await service.create({
    yesdoc: 1,
    title: "Listing agreement",
    from: { name: "Harbour Realty" },
    to: { name: "Sam Rivera" },
    date: "2026-12-01",
    currency: "CAD",
    parts: [{ kind: "text", id: "t", text: "We list your home." }],
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  });
  await service.freeze(docId, 1);
  const request = await service.requestCode(docId, 1);
  await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  const { i } = await service.invoice(docId, { amountCents: 50000 });
  const words = await text(await service.statementPdf(docId, "invoice", i));
  assert.ok(!words.includes("Signed total"));
  assert.ok(words.includes("Invoiced so far"));
});

test("the reader asks for a change; the business makes it as asked, or replies in words", async () => {
  const { service, lastCode } = setup();
  const { docId } = await service.create(draft, "First estimate");
  const { doc } = await service.doc(docId);
  await assert.rejects(service.ask(docId, { text: "  " }), fails("ask_empty"));
  await assert.rejects(service.ask(docId, { text: "Cheaper?", about: "nope" }), fails("ask_about"));
  await assert.rejects(service.ask(docId, { text: "Me instead", wanted: { ...doc, to: { name: "Someone else" } } }), fails("ask_parties"));
  await assert.rejects(service.ask(docId, { text: "Same", wanted: doc }), fails("unchanged"));

  // Words only: the business can't accept it as is, only revise or decline.
  assert.deepEqual(await service.ask(docId, { text: "Can you start on a Saturday?" }), { r: 1 });
  await assert.rejects(service.acceptAsk(docId, 1), fails("ask_words"));
  await assert.rejects(service.replyToAsk(docId, 1, ""), fails("note_needed"));
  await service.replyToAsk(docId, 1, "We don't work weekends.");
  await assert.rejects(service.replyToAsk(docId, 1, "Again"), fails("ask_answered"));

  // With the document as wanted: accepted, it becomes the next revision.
  const wanted = structuredClone(doc);
  const lines = wanted.parts.find((part) => part.kind === "lines")!;
  if (lines.kind === "lines") lines.items[0]!.unitCents = 8500;
  assert.deepEqual(await service.ask(docId, { text: "Could labour be $85 an hour?", about: "labour", wanted }), { r: 2 });
  const asked = await service.asked(docId, 2);
  assert.deepEqual(asked.changes?.map((c) => c.at), ["labour"]);
  assert.deepEqual(await service.acceptAsk(docId, 2), { rev: 2 });
  let state = await service.state(docId);
  assert.deepEqual(
    state.asks.map((one) => [one.r, one.about, one.answered?.how]),
    [
      [1, undefined, "replied"],
      [2, "labour", "revised"],
    ],
  );
  const last = state.nodes.at(-1);
  assert.equal(last?.kind === "revised" ? last.note : undefined, "Changed as you asked: Could labour be $85 an hour?");
  await assert.rejects(service.acceptAsk(docId, 2), fails("ask_answered"));

  // After signing, accepting an ask proposes a change order.
  await service.freeze(docId, 2, {});
  const request = await service.requestCode(docId, 1);
  await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  const now = (await service.doc(docId)).doc;
  const plus = structuredClone(now);
  plus.parts.push({ kind: "text", id: "warranty", text: "Two years on parts." });
  assert.deepEqual(await service.ask(docId, { text: "Please put the warranty in writing.", wanted: plus }), { r: 3 });
  assert.deepEqual(await service.acceptAsk(docId, 3, "Added the warranty."), { rev: 3, k: 1 });
  state = await service.state(docId);
  assert.deepEqual([state.change?.k, state.asks.at(-1)?.answered?.how], [1, "proposed"]);
});

test("only a verified request pauses its own signer, without consuming a previously issued code or changing the frozen copy", async () => {
  const { service, lastCode, sent } = setup();
  const { docId } = await service.create({ ...draft, signers: [
    { id: "sam", name: "Sam Rivera", email: "sam@example.com" },
    { id: "pat", name: "Pat Olson", email: "pat@example.com" },
  ] });
  const frozen = await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, 1, "sam");
  const sam = { challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true };
  for (let i = 0; i < 5; i++) await service.ask(docId, { text: "What is included?" });
  await service.ask(docId, { text: "Can you include the pan?", signerId: "sam", baseRev: 1 });
  await assert.rejects(service.requestCode(docId, 1, "sam"), fails("ask_pending"));
  assert.equal(sent.length, 1);
  await assert.rejects(service.sign(docId, sam), fails("ask_pending"));
  await assert.rejects(service.signConfirmed(docId, {
    n: frozen.n, typedName: sam.typedName, mark, agree: true, signerId: "sam",
    confirmed: { email: "sam@example.com", at: "2026-12-01T17:30:00Z", doc: "earlier", challenge: "prior" },
  }), fails("ask_pending"));
  const pat = await service.requestCode(docId, 1, "pat");
  const partial = await service.sign(docId, { challengeId: pat.challengeId, code: lastCode(), typedName: "Pat Olson", mark, agree: true });
  assert.deepEqual(partial.waiting, [{ id: "sam", name: "Sam Rivera" }]);
  await service.replyToAsk(docId, 6, "The pan costs extra.");
  const state = await service.state(docId);
  assert.equal(state.version?.fingerprint, frozen.fingerprint);
  assert.equal(state.asks[5]!.signerId, "sam");
  assert.equal(state.asks[5]!.answered?.how, "replied");
  assert.deepEqual((await service.sign(docId, sam)).waiting, []);
  assert.equal((await service.state(docId)).signed?.n, 1);
});

test("verification for a change request is recorded separately from sending a signing code or making the request", async () => {
  const { service, store } = setup();
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  await appendLog(store, docId, { kind: "request.code", data: { signer: "s1" } });
  const state = await service.state(docId);
  assert.equal(state.asks.length, 0);
  assert.equal(state.codes, 0);
  const record = await service.record(docId);
  assert.ok(record.intact);
  assert.equal(record.entries.at(-1)!.says, "A verification code was requested for a change request.");
});

test("an explicit decline records the reason, resumes signing and leaves ordinary replies distinct", async () => {
  const { service } = setup();
  const { docId } = await service.create(draft);
  const original = await service.freeze(docId, 1);
  const { r } = await service.ask(docId, { signerId: "s1", text: "Can the pan be included?" });
  await assert.rejects(service.replyToAsk(docId, r, " ", "declined"), fails("note_needed"));
  await assert.rejects(service.requestCode(docId, 1), fails("ask_pending"));
  const note = "The pan is available only as an extra.";
  await service.replyToAsk(docId, r, note, "declined");
  const state = await service.state(docId);
  assert.equal(state.version?.fingerprint, original.fingerprint);
  const answer = state.asks[0]!.answered;
  assert.ok(answer?.how === "declined" && answer.note === note);
  const record = await service.record(docId);
  assert.equal(record.entries.at(-1)!.kind, "ask.declined");
  assert.match(record.entries.at(-1)!.says, /declined.*pan is available/i);
  await assert.rejects(service.replyToAsk(docId, r, note, "declined"), fails("ask_answered"));
  await service.requestCode(docId, 1);
});

test("a signer has one verified request, can withdraw only their own and can ask again on the same frozen copy", async () => {
  const { service, lastCode } = setup();
  const { docId } = await service.create(draft);
  const frozen = await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, 1);
  const sam = { challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true };
  const ask = { text: "Could we use the other model?", signerId: "s1", baseRev: 1 };
  await assert.rejects(service.ask(docId, { ...ask, signerId: "someone-else" }), fails("which_signer"));
  await assert.rejects(service.ask(docId, { ...ask, baseRev: 2 }), fails("revised"));
  const { r } = await service.ask(docId, ask);
  await assert.rejects(service.ask(docId, ask), fails("ask_pending"));
  for (let i = 0; i < 5; i++) await service.ask(docId, { text: "Question from the shared link" });
  await assert.rejects(service.withdrawAsk(docId, 2, "s1"), fails("ask_owner"));
  await assert.rejects(service.withdrawAsk(docId, r, "someone-else"), fails("ask_owner"));
  await assert.rejects(service.sign(docId, sam), fails("ask_pending"));
  await service.withdrawAsk(docId, r, "s1");
  await assert.rejects(service.withdrawAsk(docId, r, "s1"), fails("ask_answered"));
  await assert.rejects(service.replyToAsk(docId, r, "Too late"), fails("ask_answered"));
  const state = await service.state(docId);
  assert.equal(state.asks[0]!.answered?.how, "withdrawn");
  assert.equal(state.version?.fingerprint, frozen.fingerprint);
  const record = await service.record(docId);
  assert.ok(record.intact);
  assert.match(record.entries.at(-1)!.says, /withdrawn/i);
  const again = await service.ask(docId, ask);
  await service.withdrawAsk(docId, again.r, "s1");
  assert.deepEqual((await service.sign(docId, sam)).waiting, []);
});

test("a written request can only alter visible terms, even when accepting a request saved by an older host", async () => {
  const { service, store } = setup();
  const { docId } = await service.create(draft);
  const { doc } = await service.doc(docId);
  const ask = { text: "Clarify the title", signerId: "s1" };
  const wanted = { ...doc, title: "Basement" };
  const cc = [{ email: "elsewhere@example.com" }];
  for (const change of [
    { cc }, { brand: "a".repeat(64) }, { whoMaySign: "person" as const },
    { expiresAt: "2026-12-30T00:00:00Z" }, { form: { pdf: "b".repeat(64), places: [] } },
  ]) {
    await assert.rejects(service.ask(docId, { ...ask, wanted: { ...wanted, ...change } }), fails("ask_parties"));
  }
  await assert.rejects(service.ask(docId, { ...ask, wanted: { ...doc, parts: doc.parts.toReversed() } }), fails("unchanged"));
  const old = await store.putBlob(new TextEncoder().encode(JSON.stringify({ ...wanted, cc })));
  await appendLog(store, docId, { kind: "asked", data: { r: 1, rev: 1, text: ask.text, draft: old } });
  await assert.rejects(service.acceptAsk(docId, 1), fails("ask_parties"));
  assert.deepEqual((await service.doc(docId)).doc, doc);
});

test("a saved request cannot undo a later revision, and its history keeps the comparison the sender reviewed", async () => {
  const { service } = setup();
  const { docId } = await service.create(draft);
  const { doc } = await service.doc(docId);
  const wanted = { ...doc, title: "Basement work" };
  const prepared = await service.keepWanted(docId, wanted);
  assert.deepEqual((await service.wanted(docId, prepared)).wanted, wanted);
  const { r } = await service.ask(docId, { text: "Clarify title", wanted: prepared });
  const before = await service.asked(docId, r);
  assert.equal(before.ask.draft, prepared);
  await service.revise(docId, { ...doc, date: "2026-12-04" }, "Corrected date");
  await assert.rejects(service.wanted(docId, prepared), fails("revised"));
  await assert.rejects(service.ask(docId, { text: "Clarify title", signerId: "s1", baseRev: 2, wanted: prepared }), fails("revised"));
  await assert.rejects(service.acceptAsk(docId, r), fails("revised"));
  assert.deepEqual((await service.asked(docId, r)).changes, before.changes);
  const record = await service.record(docId);
  assert.deepEqual(record.entries.find(e => e.kind === "asked")!.changes, before.changes);
  assert.equal((await service.state(docId)).asks.length, 1);
});

test("an invisible note or a different draft cannot present an alternative as the requested terms", async () => {
  const { service } = setup();
  const { docId } = await service.create(draft);
  const { doc } = await service.doc(docId);
  const wanted = { ...doc, title: "Basement work" };
  const { r } = await service.ask(docId, { signerId: "s1", text: "Clarify title", wanted });
  const alternate = { ...doc, title: "Water heater" };
  await assert.rejects(service.revise(docId, alternate, "\u200b"), fails("note_needed"));
  await assert.rejects(service.revise(docId, alternate, "Clarified", r), fails("ask_mismatch"));
  assert.equal((await service.state(docId)).asks[0]!.answered, undefined);
  await service.revise(docId, alternate, "Used the appliance name instead");
  assert.equal((await service.state(docId)).asks[0]!.answered?.how, "superseded");
});

test("a real revision answers the chosen request and supersedes the others without claiming acceptance", async () => {
  const { service } = setup();
  const { docId } = await service.create({ ...draft, signers: [
    { id: "sam", name: "Sam Rivera", email: "sam@example.com" },
    { id: "pat", name: "Pat Olson", email: "pat@example.com" },
  ] });
  const { doc } = await service.doc(docId);
  const wanted = { ...doc, title: "Estimate for the basement" };
  const sam = await service.ask(docId, { text: "Clarify the title", signerId: "sam", wanted });
  await service.ask(docId, { text: "Can the price be lower?", signerId: "pat" });
  const legacy = await service.ask(docId, { text: "Title change", wanted });
  await assert.rejects(service.revise(docId, doc, "No changes"), fails("unchanged"));
  assert.equal((await service.state(docId)).asks.filter(a => !a.answered).length, 3);
  await service.acceptAsk(docId, sam.r);
  assert.deepEqual((await service.state(docId)).asks.map(a => a.answered?.how), ["revised", "superseded", undefined]);
  const ask = await service.ask(docId, { text: "Can the price be lower?", signerId: "pat", baseRev: 2 });
  await service.revise(docId, { ...wanted, title: "Estimate for basement work" }, "Clarified the scope");
  const closed = (await service.asked(docId, ask.r)).ask.answered;
  assert.ok(closed?.how === "superseded" && closed.rev === 3);
  await assert.rejects(service.acceptAsk(docId, legacy.r), fails("revised"));
  await assert.rejects(service.revise(docId, wanted, "From an older request", legacy.r), fails("revised"));
  await service.freeze(docId, 3);
  await service.requestCode(docId, 1, "pat");
});

test("a verified request can revise an unsigned change order, and withdrawing the proposal closes all its pending requests", async () => {
  const { service, lastCode } = setup();
  const { docId } = await service.create(draft);
  await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, 1);
  await service.sign(docId, { challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  const original = await service.sealedPdf(docId);
  const { doc } = await service.doc(docId);
  const signerId = "s1";
  const first = await service.ask(docId, { signerId, text: "Please clarify the scope." });
  await service.proposeChange(docId, { ...doc, title: "Basement estimate" }, "Describe work");
  assert.equal((await service.asked(docId, first.r)).ask.answered?.how, "superseded");
  const next = { ...doc, title: "Water heater estimate" };
  const second = await service.ask(docId, { signerId, text: "Specify the water heater.", baseRev: 2, wanted: next });
  assert.deepEqual(await service.acceptAsk(docId, second.r), { rev: 3 });
  const revised = await service.state(docId);
  assert.equal(revised.change?.k, 1);
  assert.equal(revised.signed?.rev, 1);
  assert.equal(revised.asks.at(-1)!.answered?.how, "revised");
  await service.freeze(docId, 3);
  const final = await service.ask(docId, { signerId, text: "Could we keep the original instead?", baseRev: 3 });
  await service.withdrawChange(docId);
  const restored = await service.state(docId);
  assert.equal(restored.status, "signed");
  assert.equal(restored.rev, 1);
  const answer = restored.asks.at(-1)!.answered;
  assert.ok(answer?.how === "superseded" && answer.rev === 1);
  const record = await service.record(docId);
  assert.match(record.entries.at(-1)!.says, /superseded.*3/i);
  await assert.rejects(service.withdrawAsk(docId, final.r, signerId), fails("ask_answered"));
  await assert.rejects(service.ask(docId, { text: "Out of date", signerId, baseRev: 3 }), fails("revised"));
  const current = await service.ask(docId, { signerId, text: "Please name the appliance.", wanted: next, baseRev: 1 });
  assert.deepEqual(await service.acceptAsk(docId, current.r), { k: 2, rev: 4 });
  assert.deepEqual(await service.sealedPdf(docId), original);
  assert.equal((await service.audit(docId)).check.ok, true);
});

test("only a few asks can wait at once", async () => {
  const { service } = setup();
  const { docId } = await service.create(draft);
  for (let i = 1; i <= 5; i++) await service.ask(docId, { text: `Ask ${i}` });
  await assert.rejects(service.ask(docId, { text: "One more" }), fails("asks_waiting"));
  await service.replyToAsk(docId, 1, "No.");
  assert.deepEqual(await service.ask(docId, { text: "One more" }), { r: 6 });
});

test("every custom step needs its own completion and can be reopened independently", async () => {
  const { service, lastCode } = setup();
  const ids = ["constructor", "__proto__", "valueOf"];
  const { docId } = await service.create({
    yesdoc: 1, title: "Site visit", date: draft.date, from: draft.from, to: draft.to, signers: draft.signers, currency: "CAD",
    parts: [{ kind: "schedule", id: "plan", steps: ids.map((id, i) => ({ id, text: "Check " + (i + 1) })) }],
  });
  const { n } = await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, n);
  await service.sign(docId, { challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  const completed = async () => (await service.obligations(docId))!.steps.filter(s => s.status === "done").map(s => s.id);
  assert.deepEqual(await completed(), []);
  for (const id of ids) await service.markStep(docId, id);
  assert.deepEqual(await completed(), ids);
  await service.reopenStep(docId, "__proto__");
  assert.deepEqual(await completed(), ["constructor", "valueOf"]);
});

test("a signed schedule says what is next: payments settle in order as they are recorded, other steps when the business says so", async () => {
  const { service, lastCode, clock } = setup();
  const booking: DocInput = {
    yesdoc: 1,
    title: "Wedding photography booking",
    from: { name: "Half Light Photo" },
    to: { name: "Alex Kim" },
    date: "2026-12-01",
    currency: "USD",
    parts: [
      { kind: "lines" as const, id: "coverage", items: [{ id: "full", text: "Full day", qty: 1, unitCents: 400000 }, { id: "album", text: "Album", qty: 1, unitCents: 80000, kind: "optional" as const }] },
      { kind: "field" as const, id: "wedding-date", ask: "What is the wedding date?", type: "date" as const },
      {
        kind: "schedule" as const,
        id: "payments",
        steps: [
          { id: "deposit", text: "Deposit", percent: 3000, due: { afterSigning: 0 } },
          { id: "balance", text: "Balance", rest: true, due: { field: "wedding-date", days: -14 } },
          { id: "delivery", text: "Photos delivered", due: { field: "wedding-date", days: 42 } },
        ],
      },
      { kind: "schedule" as const, id: "album-steps", steps: [{ id: "proofs", text: "Album proofs sent" }], when: { line: "album" } },
    ],
    signers: [{ id: "s1", name: "Alex Kim", email: "alex@example.com" }],
  };
  const { docId } = await service.create(booking);
  assert.equal(await service.obligations(docId), undefined);
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  const request = await service.requestCode(docId, 1);
  await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Alex Kim", mark, agree: true });

  // Signed on 2026-12-01: the deposit is due that day. The album was not taken, so its steps are not owed.
  let due = (await service.obligations(docId))!;
  assert.deepEqual(
    due.steps.map((step) => [step.id, step.status, step.date, step.leftCents, step.days]),
    [
      ["deposit", "today", "2026-12-01", 120000, 0],
      ["balance", "upcoming", "2027-05-29", 280000, 179],
      ["delivery", "upcoming", "2027-07-24", undefined, 235],
    ],
  );
  assert.equal(due.next!.id, "deposit");
  assert.equal(nextSays(due.next!, "USD"), "Deposit, $1,200.00, due today.");

  // Three days on, nothing paid: it is overdue.
  clock.t += 3 * 86_400_000;
  due = (await service.obligations(docId))!;
  assert.equal(due.next!.status, "overdue");
  assert.equal(standingSays(due.next!, "USD"), "Was due 3 days ago");

  // Part of the deposit, then more than the rest of it: money settles the steps in order.
  const { i } = await service.invoice(docId, { amountCents: 150000 });
  await service.recordPayment(docId, i, { amountCents: 50000 });
  due = (await service.obligations(docId))!;
  assert.equal(due.next!.id, "deposit");
  assert.equal(standingSays(due.next!, "USD"), "$700.00 still to pay, was due 3 days ago");
  await service.recordPayment(docId, i, { amountCents: 100000 });
  due = (await service.obligations(docId))!;
  assert.deepEqual(due.steps.map((step) => [step.status, step.leftCents]), [["paid", 0], ["upcoming", 250000], ["upcoming", undefined]]);
  assert.equal(due.next!.id, "balance");
  assert.equal(nextSays(due.next!, "USD"), "Balance, $2,500.00, due 2027-05-29 (in 176 days).");

  // A payment is not marked done by hand; a delivery is, once, and can be taken back.
  await assert.rejects(service.markStep(docId, "balance"), fails("is_payment"));
  await assert.rejects(service.markStep(docId, "proofs"), fails("not_found"));
  await service.markStep(docId, "delivery", "Gallery link sent by email");
  await assert.rejects(service.markStep(docId, "delivery"), fails("step_done"));
  due = (await service.obligations(docId))!;
  assert.equal(standingSays(due.steps[2]!, "USD"), "Done 2026-12-04: Gallery link sent by email");
  await service.reopenStep(docId, "delivery");
  assert.equal((await service.obligations(docId))!.steps[2]!.status, "upcoming");
  await assert.rejects(service.reopenStep(docId, "delivery"), fails("not_found"));
  const { lines, check } = await service.audit(docId);
  assert.equal(check.ok, true);
  assert.deepEqual(lines.slice(-2).map((line) => line.kind), ["step.done", "step.reopened"]);
});

async function pricedBooking(finalPayment: { rest: true } | { percent: number } = { rest: true }) {
  const { service, lastCode } = setup();
  const booking: DocInput = {
    yesdoc: 1,
    title: "Wedding photography booking",
    from: { name: "Half Light Photo" },
    to: { name: "Alex Kim" },
    date: "2026-12-01",
    currency: "CAD",
    tax: { bps: 500, label: "GST", number: "123456789 RT0001" },
    parts: [
      { kind: "lines" as const, id: "coverage", items: [{ id: "full", text: "Full day", qty: 1, unitCents: 380000 }] },
      { kind: "field" as const, id: "wedding-date", ask: "What is the wedding date?", type: "date" as const },
      {
        kind: "schedule" as const,
        id: "payments",
        steps: [
          { id: "deposit", text: "Deposit", percent: 3000, due: { afterSigning: 0 } },
          { id: "balance", text: "Balance", ...finalPayment, due: { field: "wedding-date", days: -14 } },
          { id: "delivery", text: "Photos delivered", due: { field: "wedding-date", days: 42 } },
        ],
      },
    ],
    signers: [{ id: "s1", name: "Alex Kim", email: "alex@example.com" }],
  };
  const signIt = async (n: number) => {
    const request = await service.requestCode(docId, n);
    await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Alex Kim", mark, agree: true });
  };
  const { docId } = await service.create(booking);
  return { service, docId, signIt, booking };
}

test("a signed 30/70 split keeps both percentages and credits the original deposit when the price rises", async () => {
  const { service, docId, signIt, booking } = await pricedBooking({ percent: 7000 });
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  const original = await service.sealedPdf(docId);
  const first = await service.payStep(docId, "deposit", { method: "wire" });
  const receipt = await service.statementPdf(docId, "receipt", first.p);
  booking.parts.find(p => p.kind === "lines")!.items[0]!.unitCents = 440000;
  const { rev } = await service.proposeChange(docId, booking, "Additional coverage");
  const preview = await service.preview(docId, answers);
  assert.deepEqual(preview.shown.parts.find(p => p.kind === "schedule")!.steps.slice(0, 2).map(s => s.cents), [138600, 323400]);
  await service.freeze(docId, rev, answers);
  await signIt(2);
  const printed = await text(await service.sealedPdf(docId));
  assert.match(printed, /^\s*Deposit .*\$1,386\.00/m);
  assert.match(printed, /^\s*Balance .*\$3,234\.00/m);
  const due = (await service.obligations(docId))!;
  assert.deepEqual(due.steps.slice(0, 2).map(s => [s.cents, s.leftCents]), [[138600, 18900], [323400, 323400]]);
  await service.payStep(docId, "balance", { method: "wire" });
  assert.equal((await service.obligations(docId))!.next!.leftCents, 18900);
  const last = await service.payStep(docId, "deposit", { method: "wire" });
  assert.match(await text(await service.statementPdf(docId, "receipt", last.p)), /Received so far\s+\$4,620\.00/);
  assert.deepEqual(await service.sealedPdf(docId, 1), original);
  assert.deepEqual(await service.statementPdf(docId, "receipt", first.p), receipt);
});

test("a price cut on a 30/70 split applies surplus credit before collecting the balance", async () => {
  const { service, docId, signIt, booking } = await pricedBooking({ percent: 7000 });
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  await service.payStep(docId, "deposit", { method: "wire" });
  booking.parts.find(p => p.kind === "lines")!.items[0]!.unitCents = 220000;
  const { rev } = await service.proposeChange(docId, booking, "Reduced coverage");
  await service.freeze(docId, rev, answers);
  await signIt(2);
  const reduced = await service.sealedPdf(docId);
  const printed = await text(reduced);
  assert.match(printed, /^\s*Deposit .*\$693\.00/m);
  assert.match(printed, /^\s*Balance .*\$1,617\.00/m);
  const due = (await service.obligations(docId))!;
  // $504 of the $1,197 deposit covers part of the new $1,617 step.
  assert.deepEqual(due.steps.slice(0, 2).map(s => [s.cents, s.leftCents]), [[69300, 0], [161700, 111300]]);
  await assert.rejects(service.payStep(docId, "balance", { method: "wire", amountCents: 111301 }), fails("over_step"));
  const last = await service.payStep(docId, "balance", { method: "wire" });
  assert.match(await text(await service.statementPdf(docId, "receipt", last.p)), /Received so far\s+\$2,310\.00/);
  assert.deepEqual(await service.sealedPdf(docId), reduced);
});

test("a change cannot lose an existing receipt or silently change its currency", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  await service.payStep(docId, "deposit", { method: "e-transfer" });
  const original = await service.sealedPdf(docId);
  await assert.rejects(service.proposeChange(docId, { ...booking, currency: "USD" }, "New currency"), fails("paid_currency"));
  const changed = structuredClone(booking);
  changed.parts.find(p => p.kind === "schedule")!.steps[0]!.id = "other";
  const { rev } = await service.proposeChange(docId, changed, "Revised coverage");
  await assert.rejects(service.revise(docId, { ...changed, currency: "USD" }, "New currency"), fails("paid_currency"));
  await assert.rejects(service.freeze(docId, rev, answers), fails("paid_step"));
  await service.withdrawChange(docId);
  assert.deepEqual(await service.sealedPdf(docId), original);
});

test("a price cut credits the entire partial deposit in preview, signed terms and final receipt", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  await service.payStep(docId, "deposit", { amountCents: 100000, method: "e-transfer" });
  (booking.parts[0] as { items: { unitCents: number }[] }).items[0]!.unitCents = 220000;
  const { rev } = await service.proposeChange(docId, booking, "Half day");
  const preview = await service.preview(docId, answers);
  const plan = preview.shown.parts.find(p => p.kind === "schedule")!;
  assert.deepEqual(plan.steps.map(s => s.cents), [100000, 131000, undefined]);
  assert.equal(plan.steps[0]!.percent, undefined);
  await service.freeze(docId, rev, answers);
  await signIt(2);
  assert.equal((await service.obligations(docId))!.next!.leftCents, 131000);
  await assert.rejects(service.payStep(docId, "balance", { amountCents: 161700, method: "cash" }), fails("over_step"));
  await service.payStep(docId, "balance", { method: "cash" });
  const after = (await service.obligations(docId))!;
  assert.equal(after.steps[1]!.paidCents, 131000);
  assert.equal(after.owedBackCents, undefined);
  assert.equal((await service.audit(docId)).check.ok, true);
});

test("payment during review changes the outstanding amount without rewriting the frozen terms", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  (booking.parts[0] as { items: { unitCents: number }[] }).items[0]!.unitCents = 440000;
  const { rev } = await service.proposeChange(docId, booking, "Longer day");
  await service.freeze(docId, rev, answers);
  await service.payStep(docId, "deposit", { method: "cash" });
  await signIt(2);
  const after = (await service.obligations(docId))!;
  assert.deepEqual(after.steps.slice(0, 2).map(s => [s.cents, s.leftCents]), [[138600, 18900], [323400, 323400]]);
});

test("a deposit held in trust and invoice receipts count once, including on a cut to zero", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  await service.payStep(docId, "deposit", { method: "trust", heldBy: "Broker" });
  await assert.rejects(service.invoice(docId, { amountCents: 399000 }), fails("over_total"));
  const { i } = await service.invoice(docId, { amountCents: 279300 });
  await service.recordPayment(docId, i, { amountCents: 5000 });
  (booking.parts[0] as { items: { unitCents: number }[] }).items[0]!.unitCents = 0;
  const { rev } = await service.proposeChange(docId, booking, "Waive price");
  await service.freeze(docId, rev, answers);
  await signIt(2);
  await assert.rejects(service.recordPayment(docId, i), fails("over_total"));
  const after = (await service.obligations(docId))!;
  assert.equal(after.owedBackCents, 124700);
  assert.equal(after.steps[1]!.leftCents, 0);
});

test("invoices and direct payments reserve the same signed amount, in either order", async () => {
  const { service, docId, signIt } = await pricedBooking();
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  const invoice = (amountCents: number) => service.invoice(docId, { amountCents });
  const full = await invoice(399000);
  await assert.rejects(service.payStep(docId, "deposit", { method: "wire", amountCents: 1 }), fails("over_invoice_credit"));
  await service.voidInvoice(docId, full.i, "Use a smaller invoice");
  await service.payStep(docId, "deposit", { method: "wire" });
  await assert.rejects(invoice(279301), fails("over_total"));
  const balance = await invoice(279300);
  const printed = await text(await service.statementPdf(docId, "invoice", balance.i));
  assert.match(printed, /Available to invoice\s+\$0\.00/);
  await service.recordPayment(docId, balance.i, { amountCents: 100000 });
  await assert.rejects(service.payStep(docId, "balance", { method: "card", amountCents: 1 }), fails("over_invoice_credit"));
  await service.refundStep(docId, "deposit", { method: "wire", amountCents: 2100 });
  // The existing invoice payment now covers the deposit first.
  await service.payStep(docId, "balance", { method: "cash", amountCents: 2100 });
  await service.recordPayment(docId, balance.i);
  assert.equal((await service.obligations(docId))?.next?.id, "delivery");
});

test("a partial refund leaves the net deposit outstanding and a later receipt agrees with the schedule", async () => {
  const { service, docId, signIt } = await pricedBooking();
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  const signed = await service.sealedPdf(docId);
  const first = await service.payStep(docId, "deposit", { method: "e-transfer", amountCents: 100000 });
  const receipt = await service.statementPdf(docId, "receipt", first.p);
  await assert.rejects(service.refundStep(docId, "deposit", { method: "cash", amountCents: 20000, paidOn: "2027-01-01" }), fails("bad_date"));
  await service.refundStep(docId, "deposit", { method: "cash", amountCents: 20000 });
  await assert.rejects(service.refundStep(docId, "deposit", { method: "cash", amountCents: 80001 }), fails("over_refund"));
  await service.payStep(docId, "balance", { method: "wire" });
  await service.markStep(docId, "delivery");
  const due = (await service.obligations(docId))!;
  assert.deepEqual([due.next?.id, due.next?.paidCents, due.next?.refundedCents, due.next?.leftCents], ["deposit", 100000, 20000, 39700]);
  assert.equal(standingSays(due.next!, "CAD"), "$200.00 refunded · $397.00 still to pay, due today");
  await assert.rejects(service.payStep(docId, "deposit", { method: "cash", amountCents: 39701 }), fails("over_step"));
  const second = await service.payStep(docId, "deposit", { method: "cash", amountCents: 30000 });
  assert.equal(second.leftCents, 9700);
  const printed = await text(await service.statementPdf(docId, "receipt", second.p));
  assert.match(printed, /Still to pay on Deposit\s+\$97\.00/);
  assert.match(printed, /Received so far\s+\$3,893\.00/);
  await service.payStep(docId, "deposit", { method: "cash" });
  const done = (await service.obligations(docId))!;
  assert.equal(done.next, undefined);
  assert.deepEqual([done.steps[0]!.status, done.steps[0]!.leftCents], ["paid", 0]);
  assert.deepEqual(await service.sealedPdf(docId), signed);
  assert.deepEqual(await service.statementPdf(docId, "receipt", first.p), receipt);
  assert.equal((await service.audit(docId)).check.ok, true);
});

test("refunding an overpayment after a signed price cut never collects the difference twice", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  const signed = await service.sealedPdf(docId);
  const first = await service.payStep(docId, "deposit", { method: "wire" });
  const receipt = await service.statementPdf(docId, "receipt", first.p);
  // The deposit was $1,197. The entire contract now costs $1,050.
  (booking.parts[0] as { items: { unitCents: number }[] }).items[0]!.unitCents = 100000;
  const { rev } = await service.proposeChange(docId, booking, "Reduced coverage");
  await service.freeze(docId, rev, answers);
  await signIt(2);
  assert.equal((await service.obligations(docId))!.owedBackCents, 14700);
  await service.refundStep(docId, "deposit", { method: "wire", amountCents: 14700 });
  const due = (await service.obligations(docId))!;
  assert.equal(due.owedBackCents, undefined);
  assert.deepEqual(due.steps.slice(0, 2).map(s => [s.cents, s.leftCents]), [[119700, 0], [0, 0]]);
  assert.equal(due.next?.id, "delivery");
  await assert.rejects(service.payStep(docId, "deposit", { method: "wire" }), fails("refunded"));
  assert.deepEqual(await service.sealedPdf(docId, 1), signed);
  assert.deepEqual(await service.statementPdf(docId, "receipt", first.p), receipt);
});

test("returning the excess on a prepaid balance still leaves the other step due at its revised amount", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  const answers = { field: { "wedding-date": "2027-06-12" } };
  await service.freeze(docId, 1, answers);
  await signIt(1);
  await service.payStep(docId, "balance", { method: "wire" });
  (booking.parts[0] as { items: { unitCents: number }[] }).items[0]!.unitCents = 220000;
  const { rev } = await service.proposeChange(docId, booking, "Half day");
  await service.freeze(docId, rev, answers);
  await signIt(2);
  // Return the excess of the original $2,793 balance over the new $1,617 balance.
  await service.refundStep(docId, "balance", { method: "wire", amountCents: 117600 });
  const due = (await service.obligations(docId))!;
  assert.deepEqual(due.steps.slice(0, 2).map(s => [s.cents, s.leftCents]), [[69300, 69300], [161700, 0]]);
  assert.equal(due.next?.id, "deposit");
  await service.payStep(docId, "deposit", { method: "wire" });
  assert.equal((await service.obligations(docId))!.next?.id, "delivery");
});

test("a deposit held by a trustee has no seller tax allocation and does not erase GST on a later balance payment", async () => {
  const { service, docId, signIt } = await pricedBooking();
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  const deposit = await service.payStep(docId, "deposit", { method: "trust", heldBy: "Trust office" });
  await service.payStep(docId, "balance", { method: "wire" });
  assert.deepEqual((await service.state(docId)).stepPayments.map(p => p.taxCents), [undefined, 13300]);
  const copy = await text(await service.statementPdf(docId, "receipt", deposit.p));
  assert.doesNotMatch(copy, /Received from|Received so far/);
  assert.match(copy, /Held in trust by Trust office/);
});

test("trust returns and business refunds each reverse only their own funds on a mixed deposit", async () => {
  const { service, docId, signIt } = await pricedBooking();
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  await service.payStep(docId, "deposit", { amountCents: 20000, method: "trust", heldBy: "Trust office" });
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 100, method: "cash" }), fails("over_refund"));
  await service.payStep(docId, "deposit", { amountCents: 10500, method: "cash" });
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 20001, method: "trust" }), fails("over_refund"));
  await service.refundStep(docId, "deposit", { amountCents: 20000, method: "trust" });
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 1, method: "trust" }), fails("over_refund"));
  await service.refundStep(docId, "deposit", { amountCents: 2100, method: "wire" });
  await service.payStep(docId, "deposit", { amountCents: 4200, method: "cash" });
  assert.deepEqual((await service.state(docId)).stepPayments.map(p => p.taxCents), [undefined, 500, undefined, 100, 200]);
  assert.deepEqual((await service.state(docId)).stepPayments.filter(p => p.kind === "refund").map(p => p.refundFrom), ["trust", "business"]);
});

test("impossible calendar days never reach a sealed invoice, receipt or refund record", async () => {
  const { service, docId, signIt } = await pricedBooking();
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  await assert.rejects(service.invoice(docId, { amountCents: 100, due: "2027-02-29" }), fails("bad_date"));
  await assert.rejects(service.payStep(docId, "deposit", { method: "wire", paidOn: "2026-02-31" }), fails("bad_date"));
  await service.payStep(docId, "deposit", { method: "wire", paidOn: "2024-02-29" });
  await assert.rejects(service.refundStep(docId, "deposit", { method: "cash", amountCents: 100, paidOn: "2026-04-31" }), fails("bad_date"));
  assert.equal((await service.state(docId)).stepPayments.length, 1);
});

test("an invoice and a direct receipt allocate each tax cent once, even with partial payment in between", async () => {
  for (const invoiceFirst of [false, true]) {
    const { service, docId, signIt } = await pricedBooking();
    await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
    await signIt(1);
    const pay = () => service.payStep(docId, "deposit", { amountCents: 11, method: "wire" });
    if (!invoiceFirst) await pay();
    const { i } = await service.invoice(docId, { amountCents: 11 });
    await service.recordPayment(docId, i, { amountCents: 4 });
    if (invoiceFirst) await pay();
    await service.recordPayment(docId, i);
    const { invoices, stepPayments } = await service.state(docId);
    const tax = invoices[0]!.payments.map(p => p.taxCents!);
    assert.equal(stepPayments[0]!.taxCents! + tax[0]! + tax[1]!, 1);
    assert.equal(invoices[0]!.taxCents, tax[0]! + tax[1]!);
  }
});

test("a partial schedule receipt carries only its share of tax and a refund reverses its share", async () => {
  const { service, docId, signIt } = await pricedBooking();
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  const { p } = await service.payStep(docId, "deposit", { method: "e-transfer", amountCents: 10500 });
  const receipt = await text(await service.statementPdf(docId, "receipt", p));
  assert.match(receipt, /GST \(5%\) share of signed price\s+\$5\.00/);
  assert.match(receipt, /does not establish when tax is due/);
  assert.doesNotMatch(receipt, /\$190\.00/);
  await service.refundStep(docId, "deposit", { method: "e-transfer", amountCents: 2100 });
  await service.payStep(docId, "deposit", { method: "e-transfer" });
  const held = await service.payStep(docId, "balance", { method: "trust", heldBy: "Trust office" });
  assert.deepEqual((await service.state(docId)).stepPayments.map(p => p.taxCents), [500, 100, 5300, undefined]);
  const trustReceipt = await text(await service.statementPdf(docId, "receipt", held.p));
  assert.doesNotMatch(trustReceipt, /GST \(5%\)|\$190\.00/);
});

test("money belongs to a step: recorded e-Transfers, partial payments, money held in trust, refunds, and paid steps keep their amount through a change order", async () => {
  const { service, docId, signIt, booking } = await pricedBooking();
  await assert.rejects(service.payStep(docId, "deposit", { method: "e-transfer" }), fails("not_signed"));
  await service.freeze(docId, 1, { field: { "wedding-date": "2027-06-12" } });
  await signIt(1);
  // $3,800 + 5% GST = $3,990: the deposit is $1,197, the balance $2,793.
  let due = (await service.obligations(docId))!;
  assert.deepEqual(due.steps.slice(0, 2).map((step) => [step.id, step.cents]), [["deposit", 119700], ["balance", 279300]]);

  // Part of the deposit by e-Transfer, then the rest. More than is left is refused.
  const first = await service.payStep(docId, "deposit", { amountCents: 100000, method: "e-transfer", reference: "CA1234" });
  assert.deepEqual([first.leftCents, first.settled], [19700, false]);
  await assert.rejects(service.payStep(docId, "deposit", { amountCents: 20000, method: "e-transfer" }), fails("over_step"));
  await assert.rejects(service.payStep(docId, "deposit", { method: "venmo" as never }), fails("bad_method"));
  await assert.rejects(service.payStep(docId, "deposit", { method: "cash", paidOn: "2030-01-01" }), fails("bad_date"));
  await assert.rejects(service.payStep(docId, "delivery", { method: "cash" }), fails("not_payment"));
  due = (await service.obligations(docId))!;
  assert.equal(standingSays(due.steps[0]!, "CAD"), "$197.00 still to pay, due today");
  const second = await service.payStep(docId, "deposit", { method: "e-transfer" });
  assert.deepEqual([second.leftCents, second.settled], [0, true]);
  await assert.rejects(service.payStep(docId, "deposit", { method: "cash" }), fails("paid"));
  due = (await service.obligations(docId))!;
  assert.deepEqual([due.steps[0]!.status, due.steps[0]!.paidCents, due.next!.id], ["paid", 119700, "balance"]);
  assert.equal(standingSays(due.steps[0]!, "CAD", "Half Light Photo"), "Paid 2026-12-01 by e-Transfer, recorded by Half Light Photo");

  // Each payment has a sealed receipt that stands as a tax receipt.
  const receipt = await text(await service.statementPdf(docId, "receipt", second.p));
  for (const words of ["Receipt: Deposit", "e-Transfer", "123456789 RT0001", "recorded by the business"]) assert.ok(receipt.includes(words), `the receipt is missing "${words}"`);

  // A change order adds a second shooter: the paid deposit stays $1,197 and the balance takes the difference.
  const more = structuredClone(booking);
  (more.parts[0] as { items: unknown[] }).items.push({ id: "second", text: "Second shooter", qty: 1, unitCents: 60000 });
  const { rev } = await service.proposeChange(docId, more, "Adding a second shooter");
  await service.freeze(docId, rev, { field: { "wedding-date": "2027-06-12" } });
  await signIt(2);
  due = (await service.obligations(docId))!;
  assert.deepEqual(due.steps.slice(0, 2).map((step) => [step.id, step.cents, step.status]), [["deposit", 119700, "paid"], ["balance", 342300, "upcoming"]]);

  const printed = await text(await service.sealedPdf(docId));
  assert.match(printed, /^\s*Deposit .*\$1,197\.00/m);
  assert.match(printed, /^\s*Balance .*\$3,423\.00/m);

  // A deposit held in trust satisfies the step, but is said to be held, not paid.
  await assert.rejects(service.payStep(docId, "balance", { amountCents: 50000, method: "trust" }), fails("held_by"));
  await service.payStep(docId, "balance", { amountCents: 50000, method: "trust", heldBy: "Northside Realty" });
  due = (await service.obligations(docId))!;
  assert.deepEqual([due.steps[1]!.heldCents, due.steps[1]!.leftCents], [50000, 292300]);

  // A refund on the deposit, never more than was paid on it.
  await assert.rejects(service.refundStep(docId, "deposit", { amountCents: 200000, method: "e-transfer" }), fails("over_refund"));
  await service.refundStep(docId, "deposit", { amountCents: 10000, method: "e-transfer", note: "Shorter coverage" });
  due = (await service.obligations(docId))!;
  assert.deepEqual([due.steps[0]!.status, due.steps[0]!.leftCents], ["today", 10000]);
  assert.equal(standingSays(due.steps[0]!, "CAD"), "$100.00 refunded · $100.00 still to pay, due today");

  const record = await service.record(docId);
  const says = record.entries.map((entry) => entry.says);
  assert.ok(says.some((line) => line.startsWith('Paid by e-Transfer on step "deposit"') && line.includes("recorded by the business") && line.includes("(ref. CA1234)")));
  assert.ok(says.some((line) => line.startsWith("Held in trust by Northside Realty")));
  assert.ok(says.some((line) => line.startsWith('Refunded on step "deposit"')));
  assert.equal((await service.audit(docId)).check.ok, true);
});

test("two signers use their own codes and only the last signature gets the final seal", async () => {
  let finishing = false;
  const { service, sent, lastCode, store } = setup({ finalSealKey, useFinalSeal: async () => finishing || unexpectedCheck() });
  const both = { ...draft, signers: [{ id: "buyer1", name: "Sam Rivera", email: "sam@example.com" }, { id: "buyer2", name: "Alex Rivera", email: "alex@example.com" }] };
  const { docId } = await service.create(both);
  await service.freeze(docId, 1, { on: { pan: true } });

  // With two signers, the code must say whose it is.
  await assert.rejects(service.requestCode(docId, 1), fails("which_signer"));
  await assert.rejects(service.requestCode(docId, 1, "nobody"), fails("which_signer"));
  const first = await service.requestCode(docId, 1, "buyer2");
  assert.equal(sent.at(-1)!.to, "alex@example.com");
  const one = await service.sign(docId, { challengeId: first.challengeId, code: lastCode(), typedName: "Alex Rivera", mark, agree: true });
  assert.deepEqual(one.waiting, [{ id: "buyer1", name: "Sam Rivera" }]);

  // Still waiting: nothing is signed, the answers are settled, and Alex can't sign twice.
  let state = await service.state(docId);
  assert.equal(state.status, "frozen");
  assert.equal(state.version!.signatures.length, 1);
  assert.equal(state.signed, undefined);
  await assert.rejects(service.freeze(docId, 1, {}), fails("signing_started"));
  await assert.rejects(service.requestCode(docId, 1, "buyer2"), fails("already_signed"));
  const partialPdf = await store.getBlob(one.sealed);
  assert.ok(partialPdf);
  const partly = await service.check(partialPdf);
  assert.equal(partly.seal, "intact");
  assert.equal(partly.certificate, await service.sealCertificate());
  assert.match(await text(partialPdf), /Still to sign\s+Sam Rivera/);

  // The second signer finishes it.
  finishing = true;
  const second = await service.requestCode(docId, 1, "buyer1");
  assert.equal(sent.at(-1)!.to, "sam@example.com");
  const finish = () => service.sign(docId, { challengeId: second.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  // A well-formed but different drawing cannot be sealed into the copy.
  // Restoring the original lets the same code finish the same version.
  const firstMark = state.version!.signatures[0]!.mark!;
  const getBlob = store.getBlob.bind(store);
  try {
    store.getBlob = async sha => sha === firstMark ? new TextEncoder().encode("[[[20,10],[340,80]]]") : getBlob(sha);
    await assert.rejects(finish(), fails("mark_unavailable"));
    assert.equal((await service.state(docId)).version?.signatures.length, 1);
  } finally {
    store.getBlob = getBlob;
  }
  const done = await finish();
  assert.deepEqual(done.waiting, []);
  state = await service.state(docId);
  assert.equal(state.status, "signed");
  assert.deepEqual(state.version!.signatures.map((s) => s.signer), ["buyer2", "buyer1"]);
  const words = await text(await service.sealedPdf(docId));
  assert.match(words, /Alex Rivera[\s\S]*Sam Rivera/);
  assert.match(words, /A code sent to a•••@example\.com[\s\S]*A code sent to s•••@example\.com/);
  assert.doesNotMatch(words, /Still to sign/);
  const completed = await service.check(await service.sealedPdf(docId));
  assert.equal(completed.seal, "intact");
  assert.notEqual(completed.certificate, partly.certificate);
  assert.equal(completed.certificate, await service.finalSealCertificate());
  const { lines } = await service.audit(docId);
  assert.deepEqual(lines.map((l) => l.kind), ["sent", "frozen", "code.sent", "signature", "code.sent", "signed"]);
});

test("a revision throws away the signatures gathered so far", async () => {
  const { service, lastCode } = setup();
  const both = { ...draft, signers: [{ id: "a", name: "Sam Rivera", email: "sam@example.com" }, { id: "b", name: "Alex Rivera", email: "alex@example.com" }] };
  const { docId } = await service.create(both);
  await service.freeze(docId, 1, {});
  const request = await service.requestCode(docId, 1, "a");
  await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  await service.revise(docId, { ...both, terms: "Valid for 14 days." }, "Shorter validity");
  const state = await service.state(docId);
  assert.equal(state.status, "open");
  assert.equal(state.version, undefined);
  await service.freeze(docId, 2, {});
  assert.equal((await service.state(docId)).version!.signatures.length, 0);
});

test("a form is signed on its own pages: each signer's marks at their places, then a certificate", async () => {
  const { service, lastCode } = setup();
  const { sampleForm } = await import("./form-fixture.ts");
  const original = await sampleForm();
  await assert.rejects(service.upload(new TextEncoder().encode("not a pdf at all")), fails("not_pdf"));
  const up = await service.upload(original);
  assert.equal(up.pdf, sha256(original));
  assert.equal(up.pages.length, 2);
  assert.match(up.pages[0]!.text, /commission of 7%/);
  const sigs = up.spots.filter((spot) => spot.kind === "signature" && spot.page === 2);
  const dates = up.spots.filter((spot) => spot.kind === "date" && spot.page === 2);
  assert.equal(sigs.length, 2);
  const initials = up.spots.filter((spot) => spot.kind === "initials");
  assert.equal(initials.length, 4);

  const at = ({ page, x, y, w, h }: { page: number; x: number; y: number; w: number; h: number }) => ({ page, x, y, w, h });
  const form = {
    pdf: up.pdf,
    name: "Exclusive Seller Listing Agreement",
    places: [
      { signer: "pat", kind: "signature" as const, ...at(sigs[0]!) },
      { signer: "pat", kind: "date" as const, ...at(dates[0]!) },
      { signer: "jo", kind: "signature" as const, ...at(sigs[1]!) },
      { signer: "jo", kind: "date" as const, ...at(dates[1]!) },
      ...initials.map((spot, i) => ({ signer: i % 2 ? "jo" : "pat", kind: "initials" as const, ...at(spot) })),
    ],
  };
  const doc: DocInput = {
    yesdoc: 1,
    title: "Listing agreement, 40 Sample Avenue",
    from: { name: "Northwind Realty" },
    to: { name: "Pat and Jo Olson" },
    date: "2026-12-02",
    currency: "CAD",
    parts: [
      { kind: "text", id: "what", text: "You list 40 Sample Avenue with Northwind Realty until March 31, 2027." },
      { kind: "notice", id: "fee", text: "Commission: 7% on the first $100,000 and 3% on the rest." },
    ],
    signers: [{ id: "pat", name: "Pat Olson", email: "pat@example.com" }, { id: "jo", name: "Jo Olson", email: "jo@example.com" }],
    form,
  };
  // A form with parts to answer, a missing upload, or a place off the page is refused.
  await assert.rejects(service.create({ ...doc, parts: [{ kind: "acknowledge", id: "ok", text: "I agree" }] }), fails("bad_draft"));
  await assert.rejects(service.create({ ...doc, form: { ...form, pdf: "0".repeat(64) } }), fails("bad_draft"));
  await assert.rejects(service.create({ ...doc, form: { ...form, places: [...form.places, { signer: "pat", kind: "initials", page: 3, x: 10, y: 10, w: 20, h: 10 }] } }), fails("bad_draft"));
  await assert.rejects(service.create({ ...doc, form: { ...form, places: form.places.filter((p) => p.signer !== "jo" || p.kind !== "signature") } }), fails("bad_draft"));

  const { docId } = await service.create(doc);
  const v = await service.freeze(docId, 1, {});
  // What the signers read is the form as uploaded.
  assert.equal(v.pdf, up.pdf);
  for (const [id, name] of [["pat", "Pat Olson"], ["jo", "Jo Olson"]] as const) {
    const request = await service.requestCode(docId, 1, id);
    await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: name, mark, agree: true });
  }
  const sealed = await service.sealedPdf(docId);
  assert.equal((await PDFDocument.load(sealed)).getPageCount(), 3);
  assert.equal((await service.check(sealed)).seal, "intact");
  const words = await text(sealed);
  assert.match(words, /commission of 7%/);
  assert.match(words, /Signing certificate/);
  assert.match(words.replace(/\s+/g, " "), /the form "Exclusive Seller Listing Agreement" as uploaded/);
  if (process.env.YESDOC_KEEP_FORM) writeFileSync(process.env.YESDOC_KEEP_FORM, sealed);
  assert.match(words, new RegExp(up.pdf));
  // Initials and dates are drawn on the form's own pages.
  const pageOne = words.split("\f")[0]!;
  assert.match(pageOne, /PO/);
  assert.match(pageOne, /JO/);
  assert.match(words.split("\f")[1]!, /Dec 1, 2026/);
  assert.match(words.split("\f")[1]!, /Pat Olson · signed with yesdoc/);
});

test("a signer keeps filled-in fields and the final seal on their own uploaded PDF", async () => {
  const { service, lastCode } = setup({ finalSealKey });
  const { fillableForm } = await import("./form-fixture.ts");
  const up = await service.upload(await fillableForm());
  const spot = (name: string) => {
    const { page, x, y, w, h } = up.spots.find((one) => one.field === name)!;
    return { page, x, y, w, h };
  };
  const { docId } = await service.create({
    yesdoc: 1,
    title: "Purchase contract",
    from: { name: "Sam Rivera", email: "sam@example.com" },
    to: { name: "Sam Rivera" },
    date: "2026-12-02",
    currency: "CAD",
    parts: [{ kind: "text", id: "what", text: "You offer $450,000 for 40 Sample Avenue." }],
    signers: [{ id: "sam", name: "Sam Rivera", email: "sam@example.com" }],
    form: { pdf: up.pdf, places: [{ signer: "sam", kind: "signature", ...spot("Buyer1Signature") }, { signer: "sam", kind: "date", ...spot("Buyer1_Date_Signed") }] },
  });
  await service.freeze(docId, 1, {});
  const request = await service.requestCode(docId, 1);
  await service.sign(docId, { challengeId: request.challengeId, code: lastCode(), typedName: "Sam Rivera", mark, agree: true });
  const sealed = await service.sealedPdf(docId);
  const checked = await service.check(sealed);
  assert.equal(checked.seal, "intact");
  assert.equal(checked.certificate, await service.finalSealCertificate());
  const words = await text(sealed);
  assert.match(words, /\$450,000\.00/);
  assert.match(words, /Sam Rivera · signed with yesdoc/);
});

test("sequential signing order enforces turns and reports newly unlocked signers", async () => {
  const { service, sent, lastCode } = setup();
  const ordered = {
    ...draft,
    signers: [
      { id: "buyer", name: "Sam Rivera", email: "sam@example.com", order: 1 },
      { id: "seller", name: "Pat Olson", email: "pat@example.com", order: 2 },
    ],
  };
  const { docId } = await service.create(ordered);
  await service.freeze(docId, 1, {});

  // Step 2 cannot request a code until Step 1 signs.
  await assert.rejects(service.requestCode(docId, 1, "seller"), fails("waiting_turn"));

  // Resends by the first signer cannot consume the second signer's allowance.
  for (let i = 1; i < CODES_PER_VERSION; i++) await service.requestCode(docId, 1, "buyer");
  // Only Step 1 is ready, so omitting signer auto-selects Step 1.
  const first = await service.requestCode(docId, 1);
  assert.equal(first.sentTo, "s•••@example.com");
  assert.equal(sent.at(-1)!.to, "sam@example.com");
  await assert.rejects(service.requestCode(docId, 1, "buyer"), fails("too_many_codes"));
  const step1 = await service.sign(docId, {
    challengeId: first.challengeId,
    code: lastCode(),
    typedName: "Sam Rivera",
    mark,
    agree: true,
  });
  assert.deepEqual(step1.nextUp, [{ id: "seller", name: "Pat Olson", email: "pat@example.com" }]);

  // Now Step 2 is unlocked and completes the agreement.
  const second = await service.requestCode(docId, 1, "seller");
  assert.equal(sent.at(-1)!.to, "pat@example.com");
  const step2 = await service.sign(docId, {
    challengeId: second.challengeId,
    code: lastCode(),
    typedName: "Pat Olson",
    mark,
    agree: true,
  });
  assert.deepEqual(step2.nextUp, []);
  assert.deepEqual(step2.waiting, []);
  assert.equal((await service.state(docId)).status, "signed");
});

test("an expired agreement rejects freeze, code requests, and signing once expiresAt passes", async () => {
  const clock = { t: Date.parse("2026-12-01T18:00:00Z") };
  const { service, lastCode } = setup({ clock });
  const expiring: DocInput = {
    yesdoc: 1,
    title: "Irrevocable Offer — 42 Cedar Lane",
    from: { name: "Northwind Realty" },
    to: { name: "Sam Rivera" },
    date: "2026-12-01",
    currency: "CAD",
    expiresAt: "2026-12-01T19:00:00Z",
    parts: [{ kind: "text", id: "offer", text: "Offer irrevocable until 7:00 PM UTC." }],
    signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
  };
  const { docId } = await service.create(expiring);
  await service.freeze(docId, 1, {});
  const req = await service.requestCode(docId, 1);
  const code = lastCode();

  // Advance clock past expiresAt: signing, requesting new codes, and freezing all reject with "expired".
  clock.t = Date.parse("2026-12-01T19:00:01Z");
  await assert.rejects(
    service.sign(docId, { challengeId: req.challengeId, code, typedName: "Sam Rivera", mark, agree: true }),
    fails("expired"),
  );
  await assert.rejects(service.requestCode(docId, 1), fails("expired"));

  // A second doc created already past expiry cannot even be frozen.
  const { docId: alreadyExpired } = await service.create(expiring);
  await assert.rejects(service.freeze(alreadyExpired, 1, {}), fails("expired"));
});

test("signers can fill text and checkbox fields on a form; required and hidden-char checks do not burn the code", async () => {
  const { service, lastCode } = setup();
  const { sampleForm } = await import("./form-fixture.ts");
  const up = await service.upload(await sampleForm());
  const sigs = up.spots.filter((s) => s.kind === "signature" && s.page === 2);

  const { docId } = await service.create({
    yesdoc: 1,
    title: "Disclosure + Listing",
    from: { name: "Northwind Realty" },
    to: { name: "Pat and Jo Olson" },
    date: "2026-12-02",
    currency: "CAD",
    parts: [{ kind: "text", id: "what", text: "Complete your disclosure fields and sign." }],
    signers: [
      { id: "pat", name: "Pat Olson", email: "pat@example.com" },
      { id: "jo", name: "Jo Olson", email: "jo@example.com" },
    ],
    form: {
      pdf: up.pdf,
      places: [
        { signer: "pat", kind: "signature", page: sigs[0]!.page, x: sigs[0]!.x, y: sigs[0]!.y, w: sigs[0]!.w, h: sigs[0]!.h },
        { signer: "pat", kind: "text", id: "roof_year", label: "Roof replacement year", required: true, page: 1, x: 72, y: 200, w: 180, h: 18 },
        { signer: "pat", kind: "check", id: "confirmed", label: "Disclosure accurate", required: true, page: 1, x: 54, y: 200, w: 14, h: 14 },
        { signer: "jo", kind: "signature", page: sigs[1]!.page, x: sigs[1]!.x, y: sigs[1]!.y, w: sigs[1]!.w, h: sigs[1]!.h },
        { signer: "jo", kind: "text", id: "lawyer", label: "Seller lawyer", required: true, page: 1, x: 72, y: 170, w: 200, h: 18 },
      ],
    },
  });
  await service.freeze(docId, 1, {});

  const r1 = await service.requestCode(docId, 1, "pat");
  const c1 = lastCode();
  // Missing required text field rejects AND leaves the one-time code usable!
  await assert.rejects(
    service.sign(docId, { challengeId: r1.challengeId, code: c1, typedName: "Pat Olson", mark, agree: true, fields: { confirmed: true } }),
    fails("field_required"),
  );
  // Hidden characters in text field reject AND still leave the code usable!
  await assert.rejects(
    service.sign(docId, { challengeId: r1.challengeId, code: c1, typedName: "Pat Olson", mark, agree: true, fields: { roof_year: "2022\u202E", confirmed: true } }),
    fails("field_invalid"),
  );
  // Same code succeeds once fields are valid.
  await service.sign(docId, {
    challengeId: r1.challengeId,
    code: c1,
    typedName: "Pat Olson",
    mark,
    agree: true,
    fields: { roof_year: "Replaced in 2022", confirmed: true },
  });

  const r2 = await service.requestCode(docId, 1, "jo");
  await service.sign(docId, {
    challengeId: r2.challengeId,
    code: lastCode(),
    typedName: "Jo Olson",
    mark,
    agree: true,
    fields: { lawyer: "Sarah Chen LLP" },
  });

  const sealed = await service.sealedPdf(docId);
  assert.equal((await service.check(sealed)).seal, "intact");
  const words = await text(sealed);
  assert.match(words, /Replaced in 2022/);
  assert.match(words, /Sarah Chen LLP/);
  // The Signing Certificate (last page) lists every completed field verbatim under its signer.
  const certPage = words.split("\f").filter((p) => p.trim()).at(-1)!;
  assert.match(certPage, /Filled in on the form/);
  assert.match(certPage, /Roof replacement year \(page 1\): Replaced in 2022/);
  assert.match(certPage, /Disclosure accurate \(page 1\): Checked/);
  assert.match(certPage, /Seller lawyer \(page 1\): Sarah Chen LLP/);
});

test("PDF text must fit before sending and before consuming the signer's code", async () => {
  const { service, lastCode } = setup();
  const form = await PDFDocument.create();
  form.addPage([612, 792]);
  const up = await service.upload(await form.save());
  const field = { kind: "text" as const, page: 1, x: 50, y: 250, w: 145, h: 26 };
  const terms = "Offer expires at 5 pm on Friday unless extended in writing by both parties.";
  const proposal = (value: string): DocInput => ({
    yesdoc: 1, title: "Offer", from: draft.from, to: draft.to, date: draft.date, currency: "CAD",
    parts: [{ kind: "text", id: "terms", text: "Check the conditions." }],
    signers: [{ id: "pat", name: "Pat Olson", email: "pat@example.com" }],
    form: {
      pdf: up.pdf,
      fills: [{ ...field, text: value }],
      places: [
        { kind: "signature", signer: "pat", page: 1, x: 50, y: 100, w: 200, h: 26 },
        { ...field, signer: "pat", id: "lawyer", label: "Lawyer", y: 165, required: true },
      ],
    },
  });
  const overflow = "W".repeat(60);
  for (const value of [overflow, "Unknown 王"]) {
    await assert.rejects(service.create(proposal(value)), (err) =>
      err instanceof YesdocError && err.code === "bad_draft" && /form\.fills\[0\]\.text.*page 1/.test(err.message));
  }
  const { docId } = await service.create(proposal(terms));
  const version = await service.freeze(docId, 1);
  const { challengeId } = await service.requestCode(docId, 1, "pat");
  const challenge = { challengeId, code: lastCode() };
  const signer = { typedName: "Pat Olson", mark, agree: true };
  const invalid = (err: unknown) => err instanceof YesdocError && err.code === "field_invalid" &&
    err.details.field === "lawyer" && /Lawyer.*page 1/.test(err.message);
  for (const lawyer of [overflow, "Unknown 王"]) {
    await assert.rejects(service.sign(docId, { ...signer, ...challenge, fields: { lawyer } }), invalid);
    await assert.rejects(service.signConfirmed(docId, {
      ...signer, n: version.n, fields: { lawyer },
      confirmed: { email: "pat@example.com", at: "2026-12-01T17:30:00Z", doc: "earlier", challenge: "prior" },
    }), invalid);
  }
  const lawyer = "Renée Cœur – André";
  await service.sign(docId, { ...signer, ...challenge, fields: { lawyer } });
  const signed = await service.sealedPdf(docId);
  assert.equal((await service.check(signed)).seal, "intact");
  assert.equal(sha256(await service.versionPdf(docId, 1)), version.pdf);
  const [page, certificate] = (await text(signed)).split("\f").map((p) => p.replace(/\s+/g, " "));
  assert.ok(page!.includes(terms));
  assert.ok(page!.includes(lawyer));
  assert.ok(certificate!.includes(lawyer));
  assert.notEqual(version.pdf, up.pdf);
  assert.ok(certificate!.includes(`Form fingerprint (SHA-256 of the PDF as uploaded, before signing) ${up.pdf}`));
  assert.ok(certificate!.includes(`Shown pages fingerprint (SHA-256 of the PDF the signer was shown) ${version.pdf}`));
});

test("editUploadPages reorders or drops unwanted pages from an uploaded PDF form", async t => {
  const { service, store } = setup();
  const { sampleForm } = await import("./form-fixture.ts");
  const up = await service.upload(await sampleForm());
  assert.equal(up.pages.length, 2);

  // Swap pages 2 and 1: signature lines move onto page 1.
  const swapped = await service.editUploadPages(up.pdf, [2, 1]);
  assert.equal(swapped.pages.length, 2);
  assert.ok(swapped.spots.some((s) => s.kind === "signature" && s.page === 1));

  // Keep only page 2 (drops page 1).
  const trimmed = await service.editUploadPages(up.pdf, [2]);
  assert.equal(trimmed.pages.length, 1);
  assert.ok(trimmed.spots.some((s) => s.kind === "signature" && s.page === 1));

  // Rejects empty, out-of-range, or duplicate page lists.
  await assert.rejects(service.editUploadPages(up.pdf, []), fails("bad_pdf"));
  await assert.rejects(service.editUploadPages(up.pdf, [1, 3]), fails("bad_pdf"));
  await assert.rejects(service.editUploadPages(up.pdf, [1, 1]), fails("bad_pdf"));
  // A storage error returned another valid PDF for the original identifier.
  const wrong = await service.formPdf(trimmed.pdf);
  t.mock.method(store, "getBlob", async () => wrong);
  await assert.rejects(service.formPdf(up.pdf), fails("not_found"));
  await assert.rejects(service.mergeUploads([up.pdf, trimmed.pdf]), fails("not_found"));
});

test("a paper record accepted before expiry can finish after an interrupted first write", async t => {
  const { service, store, clock } = setup();
  const { sampleForm } = await import("./form-fixture.ts");
  const { pdf } = await service.upload(await sampleForm());
  const doc: DocInput = {
    yesdoc: 1, title: "Window agreement", date: draft.date, currency: draft.currency, from: draft.from, to: draft.to,
    expiresAt: new Date(clock.t + 1000).toISOString(),
    parts: [{ kind: "text", id: "work", text: "Window replacement" }], signers: draft.signers,
    form: { pdf, places: [], signedOnPaper: true },
  };
  const request = { doc, signatures: [{ signerId: "s1", typedName: "Sam Rivera", signedAt: new Date(clock.t).toISOString() }], recordedBy: "Dee Smith" };
  const id = "paper-first-write";
  await assert.rejects(service.recordInPerson({ ...request, doc: { ...doc, parts: [{ kind: "acknowledge", id: "terms", text: "Accept" }] } }, id), fails("bad_draft"));
  await assert.rejects(service.recordInPerson({ ...request, doc: { ...doc, form: { ...doc.form!, fills: [
    { kind: "check", page: 1, x: 100, y: 60, w: 10, h: 10 },
  ] } } }, id), fails("bad_record"));
  assert.equal(await store.logHead(id), undefined);
  const append = store.appendEvent.bind(store);
  const outage = t.mock.method(store, "appendEvent", async (...args: Parameters<typeof append>) => {
    await append(...args);
    throw new Error("connection lost after saving");
  });
  await assert.rejects(service.recordInPerson(request, id), /connection lost/);
  outage.mock.restore();
  clock.t += 60_000;
  await assert.rejects(service.recordInPerson(request, "late-paper"), fails("expired"));
  await assert.rejects(service.freeze(id, 1, {}), fails("in_person"));
  await assert.rejects(service.recordInPerson({ ...request, recordedBy: "Another person" }, id), fails("record_conflict"));
  const result = await service.recordInPerson(request, id);
  assert.equal(result.n, 1);
  assert.deepEqual((await store.readLog(id)).map(line => line.kind), ["sent", "frozen", "signed"]);
  assert.equal((await service.check(await service.sealedPdf(id))).seal, "intact");
});

test("an agreement signed in ink, in person, is recorded and sealed, and nobody signs it at the link", async () => {
  const { service, sent, clock } = setup({ finalSealKey, useFinalSeal: unexpectedCheck });
  const { sampleForm } = await import("./form-fixture.ts");
  const up = await service.upload(await sampleForm());
  const doc: DocInput = {
    yesdoc: 1,
    title: "Window agreement, WO 1042",
    from: { name: "Northwind Windows", email: "office@example.com" },
    to: { name: "Pat and Jo Olson", phone: "780-555-0142" },
    date: "2026-12-01",
    currency: "CAD",
    parts: [{ kind: "text", id: "what", text: "Supply and install six windows, as signed on the pages of this agreement." }],
    signers: [{ id: "pat", name: "Pat Olson", email: "pat@example.com" }, { id: "jo", name: "Jo Olson", email: "jo@example.com" }],
    form: { pdf: up.pdf, name: "Window agreement", places: [], signedOnPaper: true },
  };
  const inkAt = new Date(clock.t - 20 * 60_000).toISOString();
  const ink = [{ signerId: "pat", typedName: "Pat Olson", signedAt: inkAt }, { signerId: "jo", typedName: "Jo Olson", signedAt: inkAt }];

  // Only an in-person record may set signedOnPaper; a link can't be used to sign it.
  await assert.rejects(service.create(doc), fails("bad_draft"));
  await assert.rejects(service.recordInPerson({ doc: { ...doc, form: { ...doc.form!, signedOnPaper: undefined } }, signatures: ink, recordedBy: "Dee Smith" }), fails("bad_record"));
  await assert.rejects(service.recordInPerson({ doc, signatures: ink.slice(0, 1), recordedBy: "Dee Smith" }), fails("bad_record"));
  await assert.rejects(service.recordInPerson({ doc, signatures: [ink[0]!, { ...ink[1]!, signedAt: new Date(clock.t + 3_600_000).toISOString() }], recordedBy: "Dee Smith" }), fails("bad_record"));
  await assert.rejects(service.recordInPerson({ doc, signatures: ink, recordedBy: " " }), fails("bad_record"));
  await assert.rejects(service.recordInPerson({ doc, signatures: ink, recordedBy: "\u2066" }), fails("bad_record"));
  await assert.rejects(service.recordInPerson({ doc, signatures: [{ ...ink[0]!, typedName: "Pat\u200b" }, ink[1]!], recordedBy: "Dee Smith" }), fails("bad_record"));

  const quiet: boolean[] = [];
  service.onSigned(async (done) => void quiet.push(done.quiet === true));
  const { docId, n } = await service.recordInPerson({ doc, signatures: ink, recordedBy: "Dee Smith, Northwind Windows", quiet: true });
  assert.equal(n, 1);
  const state = await service.state(docId);
  assert.equal(state.status, "signed");
  assert.deepEqual(quiet, [true]);
  assert.equal(sent.length, 0, "no code goes to anyone");
  await assert.rejects(service.freeze(docId, 1, {}), fails("signed"));

  const sealed = await service.sealedPdf(docId);
  const checked = await service.check(sealed);
  assert.equal(checked.seal, "intact");
  assert.equal(checked.certificate, await service.sealCertificate());
  assert.equal((await PDFDocument.load(sealed)).getPageCount(), 3);
  const words = (await text(sealed)).replace(/\s+/g, " ");
  assert.match(words, /commission of 7%/, "the signed pages are kept as they were");
  assert.match(words, /Signing certificate/);
  assert.match(words, /signed in ink, in person\. Nothing on them was changed/);
  assert.match(words, /Signed in ink on the pages before/);
  assert.match(words, /Recorded by Dee Smith, Northwind Windows\. YesDoc did not confirm who signed\./);
  assert.doesNotMatch(words, /Confirmed by/);
  const { lines } = await service.audit(docId);
  assert.deepEqual(lines.map((line) => line.kind), ["sent", "frozen", "signature", "signed"]);
  assert.deepEqual(lines.at(-1)!.data.inPerson, { recordedBy: "Dee Smith, Northwind Windows", inkAt });
});

test("an odd-cent split agrees across preview, frozen terms, signed copy, ledger and receipts", async () => {
  const { service, docId, booking, signIt } = await pricedBooking({ percent: 7000 });
  booking.parts.find(p => p.kind === "lines")!.items[0]!.unitCents = 10005;
  delete booking.tax;
  const { rev } = await service.revise(docId, booking, "Flat price");
  const answers = { field: { "wedding-date": "2027-06-12" } };
  const preview = (await service.preview(docId, answers)).shown;
  const steps = preview.parts.find(p => p.kind === "schedule")!.steps;
  assert.deepEqual(steps.map(s => s.cents), [3002, 7003, undefined]);
  // Older versions rounded each percentage independently. Preserve the
  // amounts printed on those pages while capping collection at the total.
  const legacy = obligations((await service.doc(docId)).doc, answers, {
    totalCents: 10005, signedOn: "2026-12-01", today: "2026-12-01", paidCents: 0,
    signedAmounts: new Map([["deposit", 3002], ["balance", 7004]]),
  });
  assert.deepEqual(legacy.steps.map(s => s.cents), [3002, 7004, undefined]);
  assert.deepEqual(legacy.steps.map(s => s.leftCents), [3002, 7003, undefined]);
  await service.freeze(docId, rev, answers);
  assert.deepEqual((await service.version(docId, 1)).parts.find(p => p.kind === "schedule")!.steps, steps);
  await signIt(1);
  const sealed = await service.sealedPdf(docId);
  const printed = await text(sealed);
  assert.match(printed, /^\s*Deposit .*\$30\.02/m);
  assert.match(printed, /^\s*Balance .*\$70\.03/m);
  await service.payStep(docId, "deposit", { method: "wire" });
  assert.equal((await service.obligations(docId))!.next!.leftCents, 7003);
  const last = await service.payStep(docId, "balance", { method: "wire" });
  assert.match(await text(await service.statementPdf(docId, "receipt", last.p)), /Received so far\s+\$100\.05/);
  assert.deepEqual(await service.sealedPdf(docId), sealed);
});
