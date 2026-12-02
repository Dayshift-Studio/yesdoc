// The host's own stores, in memory and in SQLite, held to the same behaviour.

import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { memoryAccounts, OWNER, sqliteAccounts, type Accounts } from "../src/accounts.ts";
import { memoryDocIndex, sqliteDocIndex, type DocIndex } from "../src/docs.ts";
import { memoryOAuth, sqliteOAuth, type OAuthStore } from "../src/oauth.ts";
import { memoryProposals, sqliteProposals, type Proposal, type Proposals } from "../src/proposals.ts";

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
  });

  test(`${name}: documents and proposals are listed per business`, async () => {
    const { docs, proposals } = make();
    await docs.add("d1", "2026-12-01T00:00:00.000Z");
    await docs.add("d2", "2026-12-01T00:00:01.000Z", "a1");
    await docs.add("d3", "2026-12-01T00:00:02.000Z", "a1");
    assert.deepEqual(await docs.list(10, "a1"), ["d3", "d2"]);
    assert.deepEqual(await docs.list(10, OWNER), ["d1"]);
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
  });
}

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

for (const [name, make] of oauthKinds) {
  test(`${name}: OAuth codes and refresh tokens work once, and a grant ends for its own business only`, async () => {
    const store = make();
    const at = (minute: number) => new Date(Date.parse("2026-12-01T18:00:00Z") + minute * 60_000).toISOString();
    await store.addClient({ id: "c1", name: "Claude", redirectUris: ["https://a.example/cb", "http://localhost:3000/cb"], createdAt: at(0) });
    assert.deepEqual(await store.client("c1"), { id: "c1", name: "Claude", redirectUris: ["https://a.example/cb", "http://localhost:3000/cb"], createdAt: at(0) });
    assert.equal(await store.client("c2"), undefined);
    assert.equal(await store.countClientsSince(at(-1)), 1);
    assert.equal(await store.countClientsSince(at(0)), 0);

    const code = { hash: "h1", clientId: "c1", account: "dana", redirectUri: "https://a.example/cb", challenge: "x", resource: "https://y.example/mcp", expiresAt: at(5) };
    await store.putCode(code);
    assert.deepEqual(await store.useCode("h1", at(1)), code);
    assert.equal(await store.useCode("h1", at(1)), undefined);
    await store.putCode({ ...code, hash: "h2" });
    assert.equal(await store.useCode("h2", at(6)), undefined);
    assert.equal(await store.useCode("h2", at(1)), undefined);

    const token = { clientId: "c1", account: "dana", grant: "g1", createdAt: at(1), expiresAt: at(60) };
    await store.putToken({ ...token, hash: "a1", kind: "access" });
    await store.putToken({ ...token, hash: "r1", kind: "refresh", expiresAt: at(600) });
    assert.equal((await store.access("a1", at(2)))?.account, "dana");
    assert.equal(await store.access("a1", at(61)), undefined);
    // A refresh token is not an access token, and the other way round.
    assert.equal(await store.access("r1", at(2)), undefined);
    assert.equal(await store.useRefresh("a1", at(2)), undefined);
    assert.equal((await store.access("a1", at(2)))?.grant, "g1");
    assert.deepEqual(await store.grants("dana", at(2)), [{ grant: "g1", clientId: "c1", clientName: "Claude", since: at(1) }]);
    assert.deepEqual(await store.grants("lee", at(2)), []);
    assert.equal((await store.useRefresh("r1", at(2)))?.grant, "g1");
    assert.equal(await store.useRefresh("r1", at(2)), undefined);

    await store.putToken({ ...token, hash: "r2", kind: "refresh", expiresAt: at(600) });
    await store.endGrant("lee", "g1");
    assert.equal((await store.access("a1", at(2)))?.account, "dana");
    await store.endGrant("dana", "g1");
    assert.equal(await store.access("a1", at(2)), undefined);
    assert.equal(await store.useRefresh("r2", at(2)), undefined);
    assert.deepEqual(await store.grants("dana", at(2)), []);
  });
}
