import assert from "node:assert/strict";
import test from "node:test";

import { examples } from "../src/examples.ts";
import { guideMd, guidePage, guides } from "../src/guides.ts";
import { sitePage } from "../src/site.ts";

const publicSite = { publicUrl: "https://yesdoc.test", openSend: true, connector: true, demo: false };
const freshCodeClaim = /signs? with a one-time code sent to their email|each signer confirms their signature with a code|each person signs with their own code/i;

test("guide pages, search results and Markdown explain consent, remembered browsers and signer requests", () => {
  for (const openSend of [true, false]) {
    const facts = { ...publicSite, openSend };
    for (const guide of guides(facts, examples("2026-12-11"))) {
      if (openSend) assert.match(guide.prompt!, /wait for my approval/i);
      const page = guidePage(facts, guide);
      const schema = [...page.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map(m => JSON.parse(m[1]!));
      const body = page.split("<main")[1]!;
      for (const content of [body, JSON.stringify(schema), guideMd(facts, guide)]) {
        assert.ok(!freshCodeClaim.test(content), guide.slug);
        for (const detail of ["30 days", "Remember me", "Request a change", "withdraw", "all required signers", "anyone with the agreement link", "their own AI", "reviews the final terms"]) {
          assert.ok(content.includes(detail), `${guide.slug} is missing ${detail}`);
        }
      }
    }
  }
});

test("product FAQs separate a private review from a request and explain returning signers", () => {
  for (const path of ["/", "/pricing", "/contractors", "/agencies", "/photographers", "/pdf"]) {
    const page = sitePage(publicSite, path);
    assert.ok(!freshCodeClaim.test(page), path);
    if (path !== "/pdf") assert.ok(page.includes("30 days") && page.includes("all required signers"), path);
  }
  const home = sitePage(publicSite);
  assert.ok(home.includes("Request a change") && home.includes("withdraw"));
  const ai = sitePage(publicSite, "/ai");
  assert.ok(ai.includes("private notes link") && ai.includes("anyone with the agreement link"));
  assert.ok(!ai.includes("Only the reader sees"));
  assert.ok(sitePage(publicSite, "/developers").includes("shared questions"));
});

test("demo guidance describes on-screen codes without promising remembered email verification", () => {
  const demo = { ...publicSite, demo: true };
  const guide = guides(demo, [])[0]!;
  for (const page of [sitePage(demo), sitePage(demo, "/pricing"), guidePage(demo, guide), guideMd(demo, guide)]) {
    assert.ok(page.includes("on screen"));
    assert.ok(!page.includes("Remember me") && !freshCodeClaim.test(page));
  }
});
