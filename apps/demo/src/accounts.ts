// The businesses on this install. A business signs in by a code (or a link)
// emailed to its address: there are no passwords to keep. The first time an address
// signs in, its account is made.
//
// Every method is one step, so a store that runs each call as one
// transaction (SQLite here, or a hosted database) stays correct: using a
// sign-in link and finding-or-making an account are each a single call.

import type { DatabaseSync } from "node:sqlite";

/** `mergedInto`: a guest whose work moved to the account of the email it was confirmed with. */
export type Account = { id: string; email: string; createdAt: string; mergedInto?: string };

/** An assistant connected without an account works as a guest, until its person confirms an email at Send. */
export const GUEST = "guest:";
export const isGuest = (account: Account | undefined) => Boolean(account?.email.startsWith(GUEST) && !account.mergedInto);

/** Who holds the install's business key: the one account that needs no email. */
export const OWNER = "owner";

/** One email with a way in: the link's hash, and the hash of the code typed on the page instead. */
export type SignInLink = { hash: string; email: string; createdAt: string; expiresAt: string; code?: string };

/** Wrong codes an email takes before its code stops working (the link in it does too). */
export const CODE_TRIES = 5;

export interface Accounts {
  get(id: string): Promise<Account | undefined>;
  /** Owner roster only. Non-guest accounts can include imports, so never infer pilot admission from this list. */
  recentVerified?(limit: number): Promise<Account[]>;
  /** The account for this address. If there is none, `fresh` is kept and returned. */
  ensure(fresh: Account): Promise<Account>;
  /** A guest's work now belongs to `into`: from here on the guest speaks for that account. Only a guest not yet merged. */
  mergeGuest(guest: string, into: string): Promise<boolean>;
  /** Local stores expand the IDs still carried on guest tokens here. Convex
   * resolves them inside its own grant queries and mutations instead. */
  grantOwners?(account: string): Promise<string[]>;
  putLink(link: SignInLink): Promise<void>;
  /** A link's address, without using it up. */
  peekLink(hash: string, now: string): Promise<string | undefined>;
  /** Uses a link up and returns its address. Nothing the second time, or once it has run out. */
  useLink(hash: string, now: string): Promise<string | undefined>;
  /** Tries a code against the newest email still open for this address. A right code uses
   * that email up and gives back true; the CODE_TRIES-th wrong one uses it up too. One step. */
  useCode(email: string, code: string, now: string): Promise<boolean>;
  /** How many links were made since a time: for one address, or in all. */
  countLinksSince(since: string, email?: string): Promise<number>;
}

/** Addresses are compared without case or outer spaces. */
export const normalEmail = (email: string) => email.trim().toLowerCase();

export function memoryAccounts(): Accounts {
  const accounts = new Map<string, Account>();
  const links = new Map<string, SignInLink & { used?: boolean; misses?: number }>();
  return {
    get: async (id) => accounts.get(id),
    recentVerified: async (limit) => [...accounts.values()].reverse()
      .filter(row => !row.email.startsWith(GUEST) && !row.mergedInto)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit),
    async grantOwners(account) {
      if (accounts.get(account)?.mergedInto) return [];
      const owners = [account];
      for (const row of accounts.values()) if (row.mergedInto === account && row.email.startsWith(GUEST)) owners.push(row.id);
      return owners;
    },
    async ensure(fresh) {
      const kept = [...accounts.values()].find((account) => account.email === fresh.email);
      if (kept) return kept;
      accounts.set(fresh.id, { ...fresh });
      return fresh;
    },
    async mergeGuest(guest, into) {
      const account = accounts.get(guest);
      if (!isGuest(account) || guest === into) return false;
      accounts.set(guest, { ...account!, mergedInto: into });
      return true;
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
    async useCode(email, code, now) {
      const open = [...links.values()].filter((link) => link.email === email && link.code && !link.used && link.expiresAt >= now).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
      if (!open) return false;
      if (open.code === code) return (open.used = true);
      open.misses = (open.misses ?? 0) + 1;
      if (open.misses >= CODE_TRIES) open.used = true;
      return false;
    },
    countLinksSince: async (since, email) => [...links.values()].filter((link) => link.createdAt > since && (!email || link.email === email)).length,
  };
}

/** Keeps accounts in the same SQLite file as the reference store. */
export function sqliteAccounts(db: DatabaseSync): Accounts {
  db.exec(`CREATE TABLE IF NOT EXISTS host_accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS host_signin_links (hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0) STRICT`);
  // Codes came after links: a file made before them gets the two columns.
  for (const column of ["code TEXT", "misses INTEGER NOT NULL DEFAULT 0"]) {
    try {
      db.exec(`ALTER TABLE host_signin_links ADD COLUMN ${column}`);
    } catch {
      // Already there.
    }
  }
  if (!db.prepare("PRAGMA table_info(host_accounts)").all().some((column) => column.name === "merged_into")) db.exec("ALTER TABLE host_accounts ADD COLUMN merged_into TEXT");
  db.exec("CREATE INDEX IF NOT EXISTS host_accounts_merged_into ON host_accounts(merged_into)");
  db.exec("CREATE INDEX IF NOT EXISTS host_accounts_created_at ON host_accounts(created_at)");
  const read = (row: Record<string, unknown> | undefined): Account | undefined =>
    row ? { id: String(row.id), email: String(row.email), createdAt: String(row.created_at), ...(row.merged_into ? { mergedInto: String(row.merged_into) } : {}) } : undefined;
  return {
    async get(id) {
      return read(db.prepare("SELECT * FROM host_accounts WHERE id = ?").get(id));
    },
    async recentVerified(limit) {
      return db.prepare("SELECT * FROM host_accounts WHERE merged_into IS NULL AND email NOT GLOB 'guest:*' ORDER BY created_at DESC, rowid DESC LIMIT ?")
        .all(limit).map(row => read(row)!);
    },
    async grantOwners(account) {
      if (db.prepare("SELECT merged_into FROM host_accounts WHERE id = ?").get(account)?.merged_into) return [];
      const guests = db.prepare("SELECT id FROM host_accounts WHERE merged_into = ? AND email GLOB 'guest:*'").all(account);
      return [account, ...guests.map(row => String(row.id))];
    },
    async ensure(fresh) {
      db.prepare("INSERT OR IGNORE INTO host_accounts (id, email, created_at) VALUES (?, ?, ?)").run(fresh.id, fresh.email, fresh.createdAt);
      return read(db.prepare("SELECT * FROM host_accounts WHERE email = ?").get(fresh.email))!;
    },
    async mergeGuest(guest, into) {
      if (guest === into) return false;
      return db.prepare("UPDATE host_accounts SET merged_into = ? WHERE id = ? AND email LIKE 'guest:%' AND merged_into IS NULL").run(into, guest).changes > 0;
    },
    async putLink(link) {
      db.prepare("INSERT INTO host_signin_links (hash, email, created_at, expires_at, code) VALUES (?, ?, ?, ?, ?)").run(link.hash, link.email, link.createdAt, link.expiresAt, link.code ?? null);
    },
    async peekLink(hash, now) {
      const row = db.prepare("SELECT email FROM host_signin_links WHERE hash = ? AND used = 0 AND expires_at >= ?").get(hash, now);
      return row ? String(row.email) : undefined;
    },
    async useLink(hash, now) {
      const row = db.prepare("UPDATE host_signin_links SET used = 1 WHERE hash = ? AND used = 0 AND expires_at >= ? RETURNING email").get(hash, now);
      return row ? String(row.email) : undefined;
    },
    async useCode(email, code, now) {
      const open = db
        .prepare("SELECT hash, code, misses FROM host_signin_links WHERE email = ? AND code IS NOT NULL AND used = 0 AND expires_at >= ? ORDER BY created_at DESC LIMIT 1")
        .get(email, now);
      if (!open) return false;
      if (String(open.code) === code) return Boolean(db.prepare("UPDATE host_signin_links SET used = 1 WHERE hash = ? AND used = 0 RETURNING hash").get(open.hash as string));
      db.prepare("UPDATE host_signin_links SET misses = misses + 1, used = CASE WHEN misses + 1 >= ? THEN 1 ELSE used END WHERE hash = ?").run(CODE_TRIES, open.hash as string);
      return false;
    },
    async countLinksSince(since, email) {
      const row = email
        ? db.prepare("SELECT COUNT(*) AS n FROM host_signin_links WHERE created_at > ? AND email = ?").get(since, email)
        : db.prepare("SELECT COUNT(*) AS n FROM host_signin_links WHERE created_at > ?").get(since);
      return Number(row?.n ?? 0);
    },
  };
}
