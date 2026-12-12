// The host's own stores, in memory and in SQLite, held to the same behaviour.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { memoryAccounts, OWNER, sqliteAccounts, type Accounts } from "../src/accounts.ts";
import { memoryDocIndex, sqliteDocIndex, type DocIndex } from "../src/docs.ts";
import { memoryOAuth, sqliteOAuth, type OAuthStore } from "../src/oauth.ts";
import { holdsProposalReservation } from "./proposals-store.ts";
import { holdsGuestGrants, holdsOAuth } from "./oauth-store.ts";
import { memoryProposals, sqliteProposals, type Proposal, type Proposals } from "../src/proposals.ts";
import { memoryDrafts, sqliteDrafts } from "../src/drafts.ts";
import { holdsDrafts } from "./drafts-store.ts";
import { holdsDesk } from "./desk-store.ts";
import { memoryDesk, sqliteDesk } from "../src/desk.ts";

const kinds: [string, () => { accounts: Accounts; docs: DocIndex; proposals: Proposals }][] = [
  ["memory", () => ({ accounts: memoryAccounts(), docs: memoryDocIndex(), proposals: memoryProposals() })],
  [
    "sqlite",
    () => {
      const db = new DatabaseSync(":memory:");
      return { accounts: sqliteAccounts(db), docs: sqliteDocIndex(db), proposals: sqliteProposals(db) };
    },
  ],
];

for (const [name, make] of kinds) {
  test(`${name}: accounts are one per address, and a sign-in link works once`, async () => {
    const { accounts } = make();
    const dana = await accounts.ensure({ id: "a1", email: "dana@example.com", createdAt: "2026-12-01T00:00:00.000Z" });
    assert.equal(dana.id, "a1");
    assert.equal((await accounts.ensure({ id: "a2", email: "dana@example.com", createdAt: "2026-12-02T00:00:00.000Z" })).id, "a1");
    assert.equal((await accounts.get("a1"))?.email, "dana@example.com");
    assert.equal(await accounts.get("a2"), undefined);

    // A guest joins another account once; its waiting proposals and drafts go with it.
    await accounts.ensure({ id: "g1", email: "guest:g1", createdAt: "2026-12-01T00:00:00.000Z" });
    assert.equal(await accounts.mergeGuest("a1", "g1"), false);
    assert.equal(await accounts.mergeGuest("g1", "a1"), true);
    assert.equal(await accounts.mergeGuest("g1", "a2"), false);
    assert.equal((await accounts.get("g1"))?.mergedInto, "a1");

    await accounts.putLink({ hash: "h1", email: "dana@example.com", createdAt: "2026-12-01T10:00:00.000Z", expiresAt: "2026-12-01T10:15:00.000Z" });
    await accounts.putLink({ hash: "h2", email: "lee@example.com", createdAt: "2026-12-01T10:05:00.000Z", expiresAt: "2026-12-01T10:20:00.000Z" });
    assert.equal(await accounts.peekLink("h1", "2026-12-01T10:01:00.000Z"), "dana@example.com");
    assert.equal(await accounts.useLink("h1", "2026-12-01T10:16:00.000Z"), undefined);
    assert.equal(await accounts.useLink("h1", "2026-12-01T10:01:00.000Z"), "dana@example.com");
    assert.equal(await accounts.useLink("h1", "2026-12-01T10:02:00.000Z"), undefined);
    assert.equal(await accounts.peekLink("h1", "2026-12-01T10:02:00.000Z"), undefined);
    assert.equal(await accounts.useLink("nope", "2026-12-01T10:02:00.000Z"), undefined);
    assert.equal(await accounts.countLinksSince("2026-12-01T09:00:00.000Z"), 2);
    assert.equal(await accounts.countLinksSince("2026-12-01T09:00:00.000Z", "lee@example.com"), 1);
    assert.equal(await accounts.countLinksSince("2026-12-01T10:03:00.000Z"), 1);
    // A code tries the newest email still open for its address; five wrong ones use that email up.
    await accounts.putLink({ hash: "c1", email: "kim@example.com", createdAt: "2026-12-01T11:00:00.000Z", expiresAt: "2026-12-01T11:15:00.000Z", code: "old" });
    await accounts.putLink({ hash: "c2", email: "kim@example.com", createdAt: "2026-12-01T11:01:00.000Z", expiresAt: "2026-12-01T11:16:00.000Z", code: "new" });
    assert.equal(await accounts.useCode("kim@example.com", "old", "2026-12-01T11:02:00.000Z"), false);
    assert.equal(await accounts.useCode("lee@example.com", "new", "2026-12-01T11:02:00.000Z"), false);
    assert.equal(await accounts.useCode("kim@example.com", "new", "2026-12-01T11:20:00.000Z"), false);
    assert.equal(await accounts.useCode("kim@example.com", "new", "2026-12-01T11:02:00.000Z"), true);
    assert.equal(await accounts.useCode("kim@example.com", "new", "2026-12-01T11:02:00.000Z"), false);
    assert.equal(await accounts.useLink("c2", "2026-12-01T11:02:00.000Z"), undefined);
    await accounts.putLink({ hash: "c3", email: "ash@example.com", createdAt: "2026-12-01T12:00:00.000Z", expiresAt: "2026-12-01T12:15:00.000Z", code: "right" });
    for (let i = 0; i < 5; i += 1) assert.equal(await accounts.useCode("ash@example.com", "wrong", "2026-12-01T12:01:00.000Z"), false);
    assert.equal(await accounts.useCode("ash@example.com", "right", "2026-12-01T12:01:00.000Z"), false);
  });

  test(`${name}: documents and proposals are listed per business`, async () => {
    const { docs, proposals } = make();
    await docs.add("d1", "2026-12-01T00:00:00.000Z");
    await docs.add("d2", "2026-12-01T00:00:01.000Z", "a1");
    await docs.add("d3", "2026-12-01T00:00:02.000Z", "a1");
    assert.deepEqual(await docs.list(10, "a1"), ["d3", "d2"]);
    assert.deepEqual(await docs.list(10, OWNER), ["d1"]);
    assert.equal(await docs.countSince("a1", "2026-12-01T00:00:00.500Z", 10), 2);
    assert.equal(await docs.countSince("a1", "2026-12-01T00:00:01.500Z", 10), 1);
    assert.equal(await docs.countSince("a1", "2026-12-01T00:00:00.500Z", 1), 1);
    assert.deepEqual(await docs.list(10), ["d3", "d2", "d1"]);
    assert.deepEqual([await docs.ownerOf("d1"), await docs.ownerOf("d2"), await docs.ownerOf("nope")], [OWNER, "a1", undefined]);

    const proposal = (id: string, owner?: string): Proposal => ({ id, owner, kind: "new", input: { title: id } as Proposal["input"], note: "", at: `2026-12-01T00:00:0${id.slice(1)}.000Z`, status: "waiting" });
    await proposals.add(proposal("p1"));
    await proposals.add(proposal("p2", "a1"));
    assert.deepEqual((await proposals.waiting(10, OWNER)).map((p) => p.id), ["p1"]);
    assert.deepEqual((await proposals.waiting(10, "a1")).map((p) => p.id), ["p2"]);
    assert.equal(await proposals.settle("p2", "sent", "d9"), true);
    assert.equal(await proposals.settle("p2", "dismissed"), false);
    assert.deepEqual([(await proposals.get("p2"))?.status, (await proposals.get("p2"))?.sentDocId], ["sent", "d9"]);
    assert.deepEqual(await proposals.waiting(10, "a1"), []);
    await proposals.add(proposal("p3", "g1"));
    await proposals.reown("g1", "a1");
    assert.deepEqual((await proposals.waiting(10, "a1")).map((p) => p.id), ["p3"]);
    assert.equal((await proposals.get("p3"))?.owner, "a1");
    assert.equal((await proposals.get("p2"))?.status, "sent");
    await holdsProposalReservation(proposals);
  });
}

test("memory: drafts save only on top of the revision read", () => holdsDrafts(memoryDrafts()));
test("sqlite: drafts save only on top of the revision read", () => holdsDrafts(sqliteDrafts(new DatabaseSync(":memory:"))));

test("sqlite: lists made before accounts keep their documents, as the key holder's", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE host_docs (doc_id TEXT PRIMARY KEY, created_at TEXT NOT NULL) STRICT; INSERT INTO host_docs VALUES ('old', '2026-11-01T00:00:00.000Z')");
  db.exec("CREATE TABLE host_proposals (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL, body TEXT NOT NULL) STRICT");
  db.prepare("INSERT INTO host_proposals VALUES ('p0', '2026-11-01T00:00:00.000Z', 'waiting', ?)").run(JSON.stringify({ id: "p0", kind: "new", input: { title: "Old" }, note: "", at: "2026-11-01T00:00:00.000Z", status: "waiting" }));
  assert.equal(await sqliteDocIndex(db).ownerOf("old"), OWNER);
  assert.deepEqual((await sqliteProposals(db).waiting(10, OWNER)).map((p) => p.id), ["p0"]);
  // Opening the same file again changes nothing.
  assert.deepEqual(await sqliteDocIndex(db).list(10, OWNER), ["old"]);
});

const oauthKinds: [string, () => OAuthStore][] = [
  ["memory", memoryOAuth],
  ["sqlite", () => sqliteOAuth(new DatabaseSync(":memory:"))],
];

test("memory: only the adopting account can see and revoke a guest grant", () => holdsGuestGrants(memoryAccounts(), memoryOAuth()));
test("sqlite: only the adopting account can see and revoke a guest grant", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    await holdsGuestGrants(sqliteAccounts(db), sqliteOAuth(db));
  } finally {
    db.close();
  }
});

for (const [name, make] of oauthKinds) {
  test(`${name}: OAuth codes and refresh tokens work once, and a grant ends for its own business only`, () => holdsOAuth(make()));
}


test("a desk keeps what was sent to each person and their questions, memory and SQLite alike", async () => {
  await holdsDesk(memoryDesk());
  await holdsDesk(sqliteDesk(new DatabaseSync(":memory:")));
});
