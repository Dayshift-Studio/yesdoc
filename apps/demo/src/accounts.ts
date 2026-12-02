// The businesses on this install. A business signs in by a link emailed to
// its address: there are no passwords to keep. The first time an address
// signs in, its account is made.
//
// Every method is one step, so a store that runs each call as one
// transaction (SQLite here, or a hosted database) stays correct: using a
// sign-in link and finding-or-making an account are each a single call.

import type { DatabaseSync } from "node:sqlite";

export type Account = { id: string; email: string; createdAt: string };

/** Who holds the install's business key: the one account that needs no email. */
export const OWNER = "owner";

export type SignInLink = { hash: string; email: string; createdAt: string; expiresAt: string };

export interface Accounts {
  get(id: string): Promise<Account | undefined>;
  /** The account for this address. If there is none, `fresh` is kept and returned. */
  ensure(fresh: Account): Promise<Account>;
  putLink(link: SignInLink): Promise<void>;
  /** A link's address, without using it up. */
  peekLink(hash: string, now: string): Promise<string | undefined>;
  /** Uses a link up and returns its address. Nothing the second time, or once it has run out. */
  useLink(hash: string, now: string): Promise<string | undefined>;
  /** How many links were made since a time: for one address, or in all. */
  countLinksSince(since: string, email?: string): Promise<number>;
}

/** Addresses are compared without case or outer spaces. */
export const normalEmail = (email: string) => email.trim().toLowerCase();

export function memoryAccounts(): Accounts {
  const accounts = new Map<string, Account>();
  const links = new Map<string, SignInLink & { used?: boolean }>();
  return {
    get: async (id) => accounts.get(id),
    async ensure(fresh) {
      const kept = [...accounts.values()].find((account) => account.email === fresh.email);
      if (kept) return kept;
      accounts.set(fresh.id, { ...fresh });
      return fresh;
    },
    putLink: async (link) => void links.set(link.hash, { ...link }),
    async peekLink(hash, now) {
      const link = links.get(hash);
      return link && !link.used && link.expiresAt >= now ? link.email : undefined;
    },
    async useLink(hash, now) {
      const link = links.get(hash);
      if (!link || link.used || link.expiresAt < now) return undefined;
      link.used = true;
      return link.email;
    },
    countLinksSince: async (since, email) => [...links.values()].filter((link) => link.createdAt > since && (!email || link.email === email)).length,
  };
}

/** Keeps accounts in the same SQLite file as the reference store. */
export function sqliteAccounts(db: DatabaseSync): Accounts {
  db.exec(`CREATE TABLE IF NOT EXISTS host_accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS host_signin_links (hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0) STRICT`);
  const read = (row: Record<string, unknown> | undefined): Account | undefined =>
    row ? { id: String(row.id), email: String(row.email), createdAt: String(row.created_at) } : undefined;
  return {
    async get(id) {
      return read(db.prepare("SELECT * FROM host_accounts WHERE id = ?").get(id));
    },
    async ensure(fresh) {
      db.prepare("INSERT OR IGNORE INTO host_accounts (id, email, created_at) VALUES (?, ?, ?)").run(fresh.id, fresh.email, fresh.createdAt);
      return read(db.prepare("SELECT * FROM host_accounts WHERE email = ?").get(fresh.email))!;
    },
    async putLink(link) {
      db.prepare("INSERT INTO host_signin_links (hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)").run(link.hash, link.email, link.createdAt, link.expiresAt);
    },
    async peekLink(hash, now) {
      const row = db.prepare("SELECT email FROM host_signin_links WHERE hash = ? AND used = 0 AND expires_at >= ?").get(hash, now);
      return row ? String(row.email) : undefined;
    },
    async useLink(hash, now) {
      const row = db.prepare("UPDATE host_signin_links SET used = 1 WHERE hash = ? AND used = 0 AND expires_at >= ? RETURNING email").get(hash, now);
      return row ? String(row.email) : undefined;
    },
    async countLinksSince(since, email) {
      const row = email
        ? db.prepare("SELECT COUNT(*) AS n FROM host_signin_links WHERE created_at > ? AND email = ?").get(since, email)
        : db.prepare("SELECT COUNT(*) AS n FROM host_signin_links WHERE created_at > ?").get(since);
      return Number(row?.n ?? 0);
    },
  };
}
