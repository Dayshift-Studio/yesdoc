// What every store of the person's choices about usuals is held to.

import assert from "node:assert/strict";

import type { UsualPrefs } from "../src/usuals.ts";

export async function holdsUsualPrefs(prefs: UsualPrefs): Promise<void> {
  assert.deepEqual(await prefs.list("biz"), []);
  await prefs.set("biz", { key: "k1", name: "Weddings", at: "2026-01-01" });
  await prefs.set("biz", { key: "k1", name: "Weddings", forgotten: true, at: "2026-01-02" });
  await prefs.set("biz", { key: "k2", draftId: "d1", at: "2026-01-03" });
  await prefs.set("other", { key: "k1", name: "Theirs", at: "2026-01-01" });
  const kept = (await prefs.list("biz")).sort((a, b) => a.key.localeCompare(b.key));
  assert.deepEqual(kept, [
    { key: "k1", name: "Weddings", forgotten: true, at: "2026-01-02" },
    { key: "k2", draftId: "d1", at: "2026-01-03" },
  ]);
  assert.deepEqual(await prefs.list("other"), [{ key: "k1", name: "Theirs", at: "2026-01-01" }]);
}
