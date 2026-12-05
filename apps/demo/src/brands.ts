// Which brand each business uses now: the id of a brand blob (see
// @yesdoc/core brand.ts). The brand itself is a blob, so a document keeps the
// one it was sent with even after the business changes theirs.

import type { DatabaseSync } from "node:sqlite";

export type BrandChoice = { owner: string; brand: string; at: string };

export interface Brands {
  get(owner: string): Promise<BrandChoice | undefined>;
  /** Sets, or with no brand clears, the business's brand. */
  set(owner: string, brand: string | undefined, at: string): Promise<void>;
}

export function memoryBrands(): Brands {
  const all = new Map<string, BrandChoice>();
  return {
    get: async (owner) => all.get(owner),
    async set(owner, brand, at) {
      if (brand) all.set(owner, { owner, brand, at });
      else all.delete(owner);
    },
  };
}

export function sqliteBrands(db: DatabaseSync): Brands {
  db.exec("CREATE TABLE IF NOT EXISTS host_brands (owner TEXT PRIMARY KEY, brand TEXT NOT NULL, at TEXT NOT NULL) STRICT");
  return {
    async get(owner) {
      const row = db.prepare("SELECT owner, brand, at FROM host_brands WHERE owner = ?").get(owner);
      return row ? { owner: String(row.owner), brand: String(row.brand), at: String(row.at) } : undefined;
    },
    async set(owner, brand, at) {
      if (brand) db.prepare("INSERT INTO host_brands (owner, brand, at) VALUES (?, ?, ?) ON CONFLICT(owner) DO UPDATE SET brand = excluded.brand, at = excluded.at").run(owner, brand, at);
      else db.prepare("DELETE FROM host_brands WHERE owner = ?").run(owner);
    },
  };
}
