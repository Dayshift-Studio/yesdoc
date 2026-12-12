// What any OAuth store must hold to: memory, SQLite, and the Convex one in apps/cloud.

import assert from "node:assert/strict";

import type { Accounts } from "../src/accounts.ts";
import { createOAuth, type OAuthStore } from "../src/oauth.ts";

export async function holdsGuestGrants(accounts: Accounts, store: OAuthStore) {
  const createdAt = "2026-12-01T09:00:00Z";
  const now = () => new Date("2026-12-02T12:00:00Z");
  const oauth = createOAuth({ accounts, store, now, publicUrl: "https://yesdoc.example.test" });
  await accounts.ensure({ id: "kim", email: "kim@example.test", createdAt });
  await accounts.ensure({ id: "lee", email: "lee@example.test", createdAt });
  await accounts.ensure({ id: "g", email: "guest:g", createdAt });
  await store.addClient({ id: "app", name: "Assistant", redirectUris: ["https://app.example.test/cb"], createdAt });
  const token = { clientId: "app", account: "g", grant: "before", createdAt, expiresAt: "2026-12-03T12:00:00Z" };
  await store.putToken({ ...token, hash: "access", kind: "access" });
  await store.putToken({ ...token, hash: "refresh", kind: "refresh" });
  assert.deepEqual(await oauth.grants("kim"), []);
  assert.ok(await accounts.mergeGuest("g", "kim"));
  await store.putToken({ ...token, hash: "direct", kind: "refresh", account: "kim", grant: "later", createdAt: "2026-12-02T10:00:00Z" });
  assert.deepEqual((await oauth.grants("kim")).map(g => g.grant), ["later", "before"]);
  for (const who of ["lee", "g"]) {
    assert.deepEqual(await oauth.grants(who), []);
    await oauth.endGrant(who, "before");
    assert.ok(await store.access("access", now().toISOString()));
  }
  await oauth.endGrant("kim", "before");
  assert.equal(await store.access("access", now().toISOString()), undefined);
  assert.equal(await store.useRefresh("refresh", now().toISOString()), undefined);
  assert.deepEqual((await oauth.grants("kim")).map(g => g.grant), ["later"]);
}

export async function holdsOAuth(store: OAuthStore) {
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
}
