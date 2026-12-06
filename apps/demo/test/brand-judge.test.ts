import assert from "node:assert/strict";
import test from "node:test";

import { type DrawnMark, type Found, judgeByEye, mergeJudgement, pickByRules } from "../src/brand-judge.ts";
import { coverage, decodePng, encodePng, inkOf, onColor, trim } from "../src/png.ts";

const blank = new Uint8Array([137, 80, 78, 71]);
const mark = (o: Partial<DrawnMark>): DrawnMark => ({ id: 0, how: "home", kind: "svg", behind: "#ffffff", x: 40, y: 20, w: 140, h: 40, png: blank, onSite: blank, pale: false, photo: false, inks: [], pw: 560, ph: 160, ...o });

const site = (marks: DrawnMark[], extra: Partial<Found> = {}): Found => ({
  host: "jasminestar.com",
  name: "Jasmine Star: World-Class Speaker and Host of The Jasmine Star Podcast",
  page: "#ffffff",
  ink: "#111111",
  marks,
  colors: [
    { color: "#333333", role: "header", weight: 1 },
    { color: "#c8102e", role: "button", weight: 2 },
    { color: "#0000ee", role: "link", weight: 4 },
  ],
  faces: [{ family: "Cormorant Garamond", role: "display", weight: 500, tracking: 0.02, loaded: true }],
  ...extra,
});

test("rules: the business's own mark, not the arrow linked home in the corner; the name without its tagline", () => {
  const found = site([mark({ id: 0, how: "home", kind: "svg", x: 1256, w: 84, pw: 336, ph: 160 }), mark({ id: 1, how: "named", kind: "image", src: "https://static.showit.co/jasmine-star-logo.png", x: 290, w: 775, h: 425, pw: 775, ph: 425 })]);
  const picks = pickByRules(found);
  assert.equal(picks.logo, 1);
  assert.equal(picks.name, "Jasmine Star");
  assert.equal(picks.accent, "#c8102e", "the button's colour, never the browser's link blue");
  assert.equal(picks.spine, "#333333", "the site's own dark header");
  assert.equal(picks.title?.family, "Cormorant Garamond");
});

test("rules: a logo set on a deep colour at the site gives the spine its colour", () => {
  const found = site([mark({ how: "home", kind: "mixed", behind: "#d52b1e", pale: true, x: 40 })], { colors: [{ color: "#0033a0", role: "band", weight: 3 }, { color: "#d52b1e", role: "header", weight: 1 }] });
  assert.equal(pickByRules(found).spine, "#d52b1e");
});

test("the judge may only pick among what was found: a colour of its own is snapped to the nearest one or dropped", () => {
  const found = site([mark({ id: 0 }), mark({ id: 1, how: "footer" }), mark({ id: 2, photo: true })]);
  const rules = pickByRules(found);
  const said = mergeJudgement(found, rules, { logo: 2, spine: "#343434", accent: "#00ff00", paper: "#ffffff", name: "Jasmine Star", title: "Comic Sans" }, "model-x");
  assert.equal(said.logo, rules.logo, "a photo is never the logo");
  assert.equal(said.spine, "#333333", "snapped to the colour the site uses");
  assert.equal(said.accent, rules.accent, "a colour nobody saw is dropped");
  assert.equal(said.title?.family, rules.title?.family);
  assert.equal(said.by, "model-x");
  assert.equal(mergeJudgement(found, rules, { logo: null }, "m").logo, undefined, "it can say there is no logo");
});

test("the judge sees the screen and every mark, and when it can't be had the rules stand", async () => {
  const found = site([mark({ id: 0 }), mark({ id: 1, how: "named", x: 300 })], { screen: new Uint8Array([255, 216, 255]) });
  const rules = pickByRules(found);
  let sent: any;
  const answered = await judgeByEye(found, rules, {
    apiKey: "k",
    model: "some/model",
    fetch: (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ logo: 1, spine: "#333333", accent: "#c8102e", name: "Jasmine Star" }) } }] }), { status: 200 });
    }) as typeof fetch,
  });
  assert.equal(answered.logo, 1);
  assert.equal(answered.by, "some/model");
  const images = sent.messages[1].content.filter((one: any) => one.type === "image_url");
  assert.equal(images.length, 3, "the first screen and both marks");
  const failed = await judgeByEye(found, rules, { apiKey: "k", fetch: (async () => new Response("down", { status: 503 })) as typeof fetch });
  assert.deepEqual(failed, rules);
});

test("PNG: written and read back, trimmed to what is drawn, laid on a colour, its colours told", () => {
  const w = 20, h = 10;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 3; y < 7; y++) for (let x = 5; x < 15; x++) rgba.set(x < 10 ? [200, 30, 40, 255] : [10, 20, 90, 255], (y * w + x) * 4);
  const back = decodePng(encodePng({ w, h, rgba }))!;
  assert.deepEqual([back.w, back.h], [w, h]);
  assert.deepEqual(back.rgba, rgba);
  const tight = trim(back, 0)!;
  assert.deepEqual([tight.w, tight.h], [10, 4]);
  assert.equal(coverage(tight), 1);
  assert.deepEqual(inkOf(tight).map((one) => one.color).sort(), ["#0a145a", "#c81e28"]);
  assert.deepEqual([...onColor(back, "#ffffff").rgba.subarray(0, 4)], [255, 255, 255, 255]);
});
