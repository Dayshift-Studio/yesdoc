// The standing permissions people give their agents, and what each agent
// signed under one. The signing service checks a permission; the host keeps
// it, because only the host knows who holds which key and how much has been
// signed this month.
//
// A permission starts "waiting": its document is sent to the person, who
// signs it with the code emailed to them. Only then does the agent's key
// work. Every check-then-write is one method (`activate`, `reserve`), so a
// store that runs each call as one transaction stays correct.

import type { DatabaseSync } from "node:sqlite";

import type { Permission } from "@yesdoc/core";

export type PermissionRecord = Omit<Permission, "signed"> & {
  /** SHA-256 of the key the agent presents. The key itself is never kept. */
  keyHash: string;
  createdAt: string;
  /** Set once the person signed the permission document. */
  signed?: Permission["signed"];
};

/** One agreement an agent signed under a permission: what it counted toward the limits. */
export type PermissionUse = { id: string; permissionId: string; docId: string; senderKey: string; addsCents: number; at: string };

export type Usage = { usedThisMonthCents: number; fromSenderLast24h: number };

export interface Permissions {
  put(record: PermissionRecord): Promise<void>;
  get(id: string): Promise<PermissionRecord | undefined>;
  byKey(keyHash: string): Promise<PermissionRecord | undefined>;
  /** Records the person's signature on a waiting permission, and the limits as they picked them. Returns it as it now stands. */
  activate(id: string, signed: Permission["signed"], rules: Permission["rules"]): Promise<PermissionRecord | undefined>;
  /** Ends it for good. Nothing signed under it changes. */
  revoke(id: string, at: string): Promise<void>;
  /** What the agent signed this calendar month (from `monthStart`) and, for one sender, since `dayAgo`. */
  usage(permissionId: string, senderKey: string, monthStart: string, dayAgo: string): Promise<Usage>;
  /** Counts a use if it still fits both limits, in one step, so two agents
   * signing at once can't both slip under. False when it doesn't fit. */
  reserve(use: PermissionUse, limits: { perMonthCents: number; perSenderPerDay: number }, monthStart: string, dayAgo: string): Promise<boolean>;
  /** Takes back a use whose signing failed, or was undone. */
  release(useId: string): Promise<void>;
  uses(permissionId: string): Promise<PermissionUse[]>;
}

const sum = (uses: PermissionUse[], senderKey: string, monthStart: string, dayAgo: string): Usage => ({
  usedThisMonthCents: uses.filter((use) => use.at >= monthStart).reduce((total, use) => total + use.addsCents, 0),
  fromSenderLast24h: uses.filter((use) => use.senderKey === senderKey && use.at > dayAgo).length,
});

export function memoryPermissions(): Permissions {
  const all = new Map<string, PermissionRecord>();
  const used = new Map<string, PermissionUse>();
  const of = (permissionId: string) => [...used.values()].filter((use) => use.permissionId === permissionId);
  return {
    put: async (record) => void all.set(record.id, structuredClone(record)),
    get: async (id) => structuredClone(all.get(id)),
    byKey: async (keyHash) => structuredClone([...all.values()].find((one) => one.keyHash === keyHash)),
    async activate(id, signed, rules) {
      const record = all.get(id);
      if (record && !record.signed && !record.revokedAt) Object.assign(record, { signed: { ...signed }, rules: structuredClone(rules) });
      return structuredClone(record);
    },
    async revoke(id, at) {
      const record = all.get(id);
      if (record && !record.revokedAt) record.revokedAt = at;
    },
    usage: async (permissionId, senderKey, monthStart, dayAgo) => sum(of(permissionId), senderKey, monthStart, dayAgo),
    async reserve(use, limits, monthStart, dayAgo) {
      const now = sum(of(use.permissionId), use.senderKey, monthStart, dayAgo);
      if (now.usedThisMonthCents + use.addsCents > limits.perMonthCents || now.fromSenderLast24h >= limits.perSenderPerDay) return false;
      used.set(use.id, { ...use });
      return true;
    },
    release: async (useId) => void used.delete(useId),
    uses: async (permissionId) => of(permissionId).sort((a, b) => (a.at < b.at ? 1 : -1)),
  };
}

/** Keeps them in the same SQLite file as the reference store, in tables of their own. */
export function sqlitePermissions(db: DatabaseSync): Permissions {
  db.exec("CREATE TABLE IF NOT EXISTS host_permissions (id TEXT PRIMARY KEY, key_hash TEXT NOT NULL UNIQUE, body TEXT NOT NULL) STRICT");
  db.exec(
    "CREATE TABLE IF NOT EXISTS host_permission_uses (id TEXT PRIMARY KEY, permission_id TEXT NOT NULL, doc_id TEXT NOT NULL, sender_key TEXT NOT NULL, adds_cents INTEGER NOT NULL, at TEXT NOT NULL) STRICT",
  );
  db.exec("CREATE INDEX IF NOT EXISTS host_permission_uses_by ON host_permission_uses (permission_id, at)");
  const read = (row: Record<string, unknown> | undefined) => (row ? (JSON.parse(String(row.body)) as PermissionRecord) : undefined);
  const get = (id: string) => read(db.prepare("SELECT body FROM host_permissions WHERE id = ?").get(id));
  const write = (record: PermissionRecord) => db.prepare("UPDATE host_permissions SET body = ? WHERE id = ?").run(JSON.stringify(record), record.id);
  const usage = (permissionId: string, senderKey: string, monthStart: string, dayAgo: string): Usage => {
    const row = db
      .prepare(
        "SELECT COALESCE(SUM(CASE WHEN at >= ? THEN adds_cents ELSE 0 END), 0) AS month, COALESCE(SUM(CASE WHEN sender_key = ? AND at > ? THEN 1 ELSE 0 END), 0) AS day FROM host_permission_uses WHERE permission_id = ?",
      )
      .get(monthStart, senderKey, dayAgo, permissionId)!;
    return { usedThisMonthCents: Number(row.month), fromSenderLast24h: Number(row.day) };
  };
  return {
    async put(record) {
      db.prepare("INSERT INTO host_permissions (id, key_hash, body) VALUES (?, ?, ?)").run(record.id, record.keyHash, JSON.stringify(record));
    },
    get: async (id) => get(id),
    byKey: async (keyHash) => read(db.prepare("SELECT body FROM host_permissions WHERE key_hash = ?").get(keyHash)),
    async activate(id, signed, rules) {
      const record = get(id);
      if (record && !record.signed && !record.revokedAt) write({ ...record, signed: { ...signed }, rules });
      return get(id);
    },
    async revoke(id, at) {
      const record = get(id);
      if (record && !record.revokedAt) write({ ...record, revokedAt: at });
    },
    usage: async (permissionId, senderKey, monthStart, dayAgo) => usage(permissionId, senderKey, monthStart, dayAgo),
    async reserve(use, limits, monthStart, dayAgo) {
      // One statement: the sums and the insert can't be split by another call.
      const done = db
        .prepare(
          `INSERT INTO host_permission_uses (id, permission_id, doc_id, sender_key, adds_cents, at)
           SELECT ?, ?, ?, ?, ?, ?
           WHERE (SELECT COALESCE(SUM(adds_cents), 0) FROM host_permission_uses WHERE permission_id = ? AND at >= ?) + ? <= ?
             AND (SELECT COUNT(*) FROM host_permission_uses WHERE permission_id = ? AND sender_key = ? AND at > ?) < ?`,
        )
        .run(use.id, use.permissionId, use.docId, use.senderKey, use.addsCents, use.at, use.permissionId, monthStart, use.addsCents, limits.perMonthCents, use.permissionId, use.senderKey, dayAgo, limits.perSenderPerDay);
      return done.changes > 0;
    },
    async release(useId) {
      db.prepare("DELETE FROM host_permission_uses WHERE id = ?").run(useId);
    },
    async uses(permissionId) {
      return db
        .prepare("SELECT id, permission_id, doc_id, sender_key, adds_cents, at FROM host_permission_uses WHERE permission_id = ? ORDER BY at DESC")
        .all(permissionId)
        .map((row) => ({ id: String(row.id), permissionId: String(row.permission_id), docId: String(row.doc_id), senderKey: String(row.sender_key), addsCents: Number(row.adds_cents), at: String(row.at) }));
    },
  };
}
