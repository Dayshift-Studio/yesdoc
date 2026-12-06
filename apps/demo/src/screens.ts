// A screen someone opens on their computer so the agent they are talking to,
// on the phone or anywhere a link can't be clicked, can put the agreement in
// front of them. The page at /show shows a six-digit code; the person reads
// it to their agent; the agent calls show_on_screen with it, and the page
// becomes the live draft, redrawing as the agent builds. The agent can move
// the same screen to another of its drafts later. A code is good for a short
// while and is taken by the first agent that names it.

import type { DatabaseSync } from "node:sqlite";

export type Screen = {
  /** The page's own key: 22 characters, unguessable, in its address. */
  token: string;
  /** What the person reads to their agent: six digits. */
  code: string;
  at: string;
  /** The draft shown, once an agent pointed the screen at one. */
  draftId?: string;
  /** Whose agent pointed it: only they can move it after. */
  owner?: string;
  /** How many times the screen has read out what it heard on the call. */
  heard?: number;
};

export interface Screens {
  /** Opens a waiting screen. False when a screen opened since `since` already has this code. */
  open(screen: Screen, since: string): Promise<boolean>;
  /** Shows a draft on the screen with this code opened since `since`, if no one else's agent holds it. One step: the check and the write can't be split. */
  point(code: string, since: string, draftId: string, owner: string): Promise<boolean>;
  get(token: string): Promise<Screen | undefined>;
  /** Counts one reading of what the screen heard. False once it has had `max`: the check and the count are one step. */
  tally(token: string, max: number): Promise<boolean>;
  /** Hands screens pointed by a guest assistant to the confirmed account it joined. */
  reown?(from: string, to: string): Promise<void>;
}

/** How long a screen's code can be given to an agent. */
export const SCREEN_MINUTES = 30;
/** Screens one address may open in an hour, so codes can't be used up. */
export const SCREENS_AN_HOUR = 30;
/** Readings of what one screen hears on a call: about 40 minutes of talking, read every couple of seconds. */
export const HEARD_A_SCREEN = 1200;

export function memoryScreens(): Screens {
  const all = new Map<string, Screen>();
  const live = (code: string, since: string) => [...all.values()].filter((one) => one.code === code && one.at >= since);
  return {
    async open(screen, since) {
      if (live(screen.code, since).length) return false;
      all.set(screen.token, { ...screen });
      return true;
    },
    async point(code, since, draftId, owner) {
      const found = live(code, since)[0];
      if (!found || (found.owner && found.owner !== owner)) return false;
      all.set(found.token, { ...found, draftId, owner });
      return true;
    },
    get: async (token) => (all.has(token) ? { ...all.get(token)! } : undefined),
    async tally(token, max) {
      const found = all.get(token);
      if (!found || (found.heard ?? 0) >= max) return false;
      found.heard = (found.heard ?? 0) + 1;
      return true;
    },
    async reown(from, to) {
      for (const [token, one] of all) if (one.owner === from) all.set(token, { ...one, owner: to });
    },
  };
}

/** Keeps them in the same SQLite file as the reference store. */
export function sqliteScreens(db: DatabaseSync): Screens {
  db.exec("CREATE TABLE IF NOT EXISTS host_screens (token TEXT PRIMARY KEY, code TEXT NOT NULL, created_at TEXT NOT NULL, draft_id TEXT, owner TEXT) STRICT");
  db.exec("CREATE INDEX IF NOT EXISTS host_screens_code ON host_screens (code, created_at)");
  // Added after the table first shipped.
  if (!(db.prepare("PRAGMA table_info(host_screens)").all() as { name: string }[]).some((column) => column.name === "heard")) db.exec("ALTER TABLE host_screens ADD COLUMN heard INTEGER NOT NULL DEFAULT 0");
  const read = (row: Record<string, unknown> | undefined): Screen | undefined =>
    row ? { token: String(row.token), code: String(row.code), at: String(row.created_at), ...(row.draft_id ? { draftId: String(row.draft_id) } : {}), ...(row.owner ? { owner: String(row.owner) } : {}), heard: Number(row.heard ?? 0) } : undefined;
  return {
    async open(screen, since) {
      return (
        db
          .prepare("INSERT INTO host_screens (token, code, created_at) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM host_screens WHERE code = ? AND created_at >= ?)")
          .run(screen.token, screen.code, screen.at, screen.code, since).changes > 0
      );
    },
    async point(code, since, draftId, owner) {
      return (
        db
          .prepare("UPDATE host_screens SET draft_id = ?, owner = ? WHERE code = ? AND created_at >= ? AND (owner IS NULL OR owner = ?)")
          .run(draftId, owner, code, since, owner).changes > 0
      );
    },
    get: async (token) => read(db.prepare("SELECT * FROM host_screens WHERE token = ?").get(token) as Record<string, unknown> | undefined),
    tally: async (token, max) => db.prepare("UPDATE host_screens SET heard = heard + 1 WHERE token = ? AND heard < ?").run(token, max).changes > 0,
    reown: async (from, to) => void db.prepare("UPDATE host_screens SET owner = ? WHERE owner = ?").run(to, from),
  };
}
