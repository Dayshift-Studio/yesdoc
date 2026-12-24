import assert from "node:assert/strict";
import test from "node:test";

import { rateSays, taxOn } from "../src/index.ts";

test("a finer rate is exact to the cent, and whole rates come out as they always did", () => {
  const quebec = { bps: 1497, bpsHundredths: 50 };
  assert.equal(rateSays(quebec), "14.975%");
  assert.deepEqual([500, 975, 0, 10000].map((bps) => rateSays({ bps })), ["5%", "9.75%", "0%", "100%"]);
  assert.equal(taxOn(100_000, quebec), 14_975);
  assert.equal(taxOn(10_000, quebec), 1_498); // 1497.5 rounds up
  assert.equal(taxOn(900_000_000_000, quebec), 134_775_000_000);
  for (const net of [0, 1, 99, 12_345, 420_000, -5_000, -12_345])
    for (const bps of [0, 500, 1_300, 887])
      assert.equal(taxOn(net, { bps, bpsHundredths: 0 }), Math.floor((net * bps + 5000) / 10000));
  assert.equal(taxOn(-10_000, quebec), -1_497); // half up, the way whole rates round
  assert.equal(taxOn(5_000, undefined), 0);
});
