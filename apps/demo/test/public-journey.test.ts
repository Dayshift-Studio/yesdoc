import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SAMPLE_PDF_URL } from "../src/sample-proof.ts";
import { sitePage } from "../src/site.ts";
import { privacyPage, supportPage, termsPage, trustPage } from "../src/legal.ts";
import { pilotContent } from "../src/pilot.ts";
import { connectAssistant, connectPage, signIn, proposedPage } from "../src/views.ts";

const facts = { publicUrl: "https://yesdoc.app", openSend: true, connector: true, pilot: true, demo: false };

test("only the hosted OAuth service offers the published ChatGPT app", () => {
  const hosted = { ...facts, connectorUrl: "https://yesdoc.dev", setup: true };
  const listing = "https://chatgpt.com/plugins/plugin_asdk_app_6b25b26e09e481919211e163e5e2d0a0?search=yesdoc";
  for (const page of [sitePage(hosted), sitePage(hosted, "/ai"), sitePage(hosted, "/photographers"), supportPage(hosted, {})]) {
    assert.ok(page.includes(`href="${listing}" target="_blank" rel="noopener noreferrer"`));
    assert.ok(page.includes('href="/connect"'));
    assert.ok(!page.includes('href="https://chatgpt.com/plugins"'));
  }
  for (const override of [
    { publicUrl: "https://other.example" }, { connectorUrl: "https://yesdoc.dev.example" },
    { demo: true }, { connector: false }, { setup: false },
  ]) {
    const site = { ...hosted, ...override };
    assert.doesNotMatch(sitePage(site) + sitePage(site, "/ai") + supportPage(site, {}), /chatgpt\.com\/plugins/);
  }
  const own = connectPage({ email: "user@example.test", address: "https://other.example/mcp", publicUrl: "https://other.example", routine: "" }).text;
  const chat = own.split('data-provider="chatgpt"')[1]!.split("</details>")[0]!;
  assert.ok(chat.includes("https://other.example/mcp"));
  assert.doesNotMatch(chat, /chatgpt\.com\/plugins/);
  const setup = { byEmail: true, chatGPTListing: true, then: "/connect" };
  assert.ok(signIn(setup).text.includes(listing));
  for (const options of [
    { then: "/business" }, { sentTo: "user@example.test" }, { connecting: { name: "Claude", consent: "grant" } },
  ]) assert.ok(!signIn({ ...setup, ...options }).text.includes(listing));
});

test("assistant access and the full email audience are visible before approval", () => {
  const options = { name: "Helper", backTo: "example.test", fields: [] };
  for (const screen of [connectAssistant(options), signIn({ byEmail: true, connecting: { ...options, consent: "request" }, sentTo: "owner@example.test" })]) {
    const before = screen.text.split("<form")[0]!;
    for (const phrase of ["send agreements", "record payments or refunds", "/privacy#ai", "cannot sign"]) {
      assert.ok(before.includes(phrase), phrase);
    }
  }
  const doc = { yesdoc: 1 as const, id: "offer", date: "2026-12-12", currency: "CAD", title: "New fence",
    from: { name: "Fencing", email: "shop@example.test" }, to: { name: "Client" }, parts: [],
    signers: [{ id: "a", name: "Client", email: "buyer@example.test" }], cc: [{ email: "copy@example.test" }] };
  const page = (mails: boolean) => proposedPage({ doc, moved: false, problems: [], mails, proposal: {
    id: "proposal", at: "2026-12-12T12:00:00Z", note: "", input: doc, status: "waiting", kind: "new",
  }}).text;
  const before = page(true).split("<form")[0]!;
  for (const phrase of ["shop@example.test", "buyer@example.test", "copy@example.test", "live link"]) {
    assert.ok(before.includes(phrase), phrase);
  }
  assert.doesNotMatch(page(false), /live link/);
});

test("the privacy notice distinguishes the shared agreement, private notes and processing of PDF text", () => {
  const notice = privacyPage(facts, {});
  for (const phrase of ["id=\"ai\"", "extracted text", "CC recipients", "payment references", "private notes link",
    "shared link", "30 days", "one hour", "90 days", "one year", "SSL.com", "zach@dayshift.studio"]) {
    assert.ok(notice.includes(phrase), phrase);
  }
  assert.doesNotMatch(notice, /private link only you hold|does not train on these requests/);
  assert.match(notice, /unanswered questions/);
  assert.match(notice, /chat link includes the agreement link, a short excerpt and your question/);
  assert.match(notice, /choose Copy, the same details go to your clipboard/);
  assert.match(notice, /The sender does not see these questions/);
  assert.match(notice, /signed PDF and the live link/);
  for (const page of [notice, termsPage(facts, {})]) {
    assert.ok(page.includes("December 12, 2026") && page.includes("2026-12-12"));
  }
});

test("privacy and terms preserve earlier promises and distinguish deletion from signed evidence", () => {
  const notice = privacyPage(facts, {});
  const terms = termsPage(facts, {});
  for (const page of [notice, terms]) {
    assert.ok(page.includes("verified request") && page.includes("unsigned"));
    assert.ok(page.includes("why") && page.includes("how long"));
    assert.ok(page.includes("earlier commitments"));
    assert.doesNotMatch(page, /Signed records stay|we will delete your account and the agreements you sent/);
  }
  assert.ok(notice.includes("We answer within 30 days") && notice.includes("backups"));
  assert.ok(terms.includes('href="/privacy#retention"'));
});

test("help and signing evidence explain real signer choices and recovery", () => {
  const trust = trustPage(facts, {}, { certificate:"sample", timestamped:true, mailed:true, selfMade:true });
  const terms = termsPage(facts, {});
  for (const page of [terms, trust]) {
    assert.ok(page.includes("30 days") && page.includes("paper"));
    assert.doesNotMatch(page, /Each person signs with a one-time code|with a one-time code sent to them/);
  }
  assert.ok(trust.includes("CC recipients") && trust.includes("Forget this device"));
  const help = supportPage(facts, {});
  for (const phrase of ["Request a change", "Withdraw request", "Retry failed emails", "wrong person",
    "Record a payment", "payment references", "Forget this device", "Privacy request"]) assert.ok(help.includes(phrase), phrase);
  assert.doesNotMatch(supportPage({ ...facts, connector: false }, {}), /<code>https:\/\/yesdoc.app\/mcp<\/code>/);
});

test("the homepage and link preview introduce each person's AI before the sample", () => {
  const home = sitePage(facts);
  const lead = home.match(/<h1>From a sentence<br>to a signed contract\.<\/h1>\s*<p class="lead">([^<]+)<\/p>/)?.[1] ?? "";
  assert.ok(lead.includes("Draft with your AI") && lead.includes("one link"));
  assert.ok(lead.includes("their own AI") && lead.includes("before signing"));
  assert.ok(home.includes(`property="og:description" content="${lead}`));
  assert.ok(home.match(/<div class="promptFoot">([\s\S]+?)<\/div>/)?.[1]?.includes('href="/ai"'));
  assert.ok(home.includes("Request a 48-inch gate"));
  assert.ok(home.includes("Loading sample agreement") && home.includes("Try again"));
  const bytes = readFileSync(new URL("../public/og.png", import.meta.url));
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1200, 630]);
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
  for (const page of [home, sitePage(facts, "/pricing"), supportPage(facts, {})]) {
    assert.ok(page.includes(`property="og:image" content="https://yesdoc.app/static/og.png?v=${version}"`));
    assert.ok(page.includes('property="og:image:alt"') && page.includes('name="twitter:card" content="summary_large_image"'));
  }
});

test("examples show the client's own AI review and keep the demo controls concise", () => {
  for (const path of ["/", "/contractors", "/agencies", "/photographers", "/ai"]) {
    const page = sitePage(facts, path);
    assert.ok(!/No emails are sent|No messages or payments|simulates signing/i.test(page), path);
    if (path === "/ai") {
      assert.ok(page.includes('<p class="bubble you"><span class="link-said">') && !page.includes("How does it look?") && page.includes("private notes") && page.includes("/mcp"));
    } else {
      assert.ok(page.includes("AI notes") && page.includes('data-do="restart"'));
      assert.ok(page.includes('href="/ai#client-example"') && page.includes("in a browser"));
    }
  }
});

test("support gives visitors a direct contact, protects private links and keeps the site owner's configured address", () => {
  const contact = supportPage(facts, {});
  assert.ok(contact.includes('href="mailto:zach@dayshift.studio'));
  assert.ok(contact.includes("Keep your agreement link") && contact.includes("verification codes"));
  assert.ok(!contact.includes("and the link of the agreement"));
  const custom = supportPage(facts, {email:"desk@example.test"});
  assert.ok(custom.includes("mailto:desk@example.test") && !custom.includes("zach@dayshift.studio"));
  assert.ok(!supportPage({...facts, publicUrl:"https://example.test"}, {}).includes("zach@dayshift.studio"));
});

test("visitors can inspect a complete agreement and verify the sample without uploading a file", () => {
  const pages = [sitePage(facts), trustPage(facts, {}, {certificate:"sample", timestamped:false, mailed:true, selfMade:true})];
  for (const page of pages) {
    assert.ok(page.includes(`href="${SAMPLE_PDF_URL}"`) && page.includes("View signed sample"));
    assert.ok(page.includes('href="/check?sample=1"'));
  }
});

test("pricing leads with today's free pilot and keeps proposed subscriptions separate", () => {
  const page = sitePage(facts, "/pricing");
  const [today, future] = page.split('<main id="main">')[1]!.split('id="planned-prices"');
  assert.ok(future, "Give proposed subscriptions their own heading");
  assert.ok(today!.includes("Free during the pilot") && today!.includes('href="/pilot"'));
  assert.match(today!, /No credit card.*no automatic charges/i);
  assert.match(today!, /quotes.*PDFs.*deposits/i);
  assert.doesNotMatch(today!, /\$19|\$49|Unlimited agreements|Shared templates/);
  assert.match(future, /Planned monthly prices.*Canadian dollars/);
  assert.match(future, /interest.*subscription/);
  assert.match(future, /individual accounts.*shared templates and team records.*planned for Business/i);
  const metadata = JSON.parse(page.match(/<script type="application\/ld\+json">([^]*?)<\/script>/)![1]!);
  assert.match(metadata.description, /free pilot.*proposed/i);
  assert.ok(!metadata.offers, "Proposed plans cannot be purchased");
  const paused = sitePage({ ...facts, pilot: false }, "/pricing");
  assert.doesNotMatch(paused, /free pilot|during the pilot|href="\/pilot|pilot uses individual accounts/i);
});

test("pricing separates tamper-evident copies for everyone from the planned paid seal on completed agreements", () => {
  for (const pilot of [true, false]) {
    const page = sitePage({ ...facts, pilot }, "/pricing");
    const [today, plans] = page.split('id="planned-prices"');
    assert.doesNotMatch(today!, /independent.*certificate|organization seal/i);
    const [free, solo, business] = [...plans!.matchAll(/<article class="plan[^>]*>([^]*?)<\/article>/g)].map(match => match[1]!);
    assert.match(free!, /3 new agreements a month.*tamper-evident/i);
    assert.doesNotMatch(free!, /organization seal/i);
    assert.match(solo!, /Unlimited agreements.*logo and colours.*organization seal/i);
    assert.match(business!, /Everything in Solo.*Shared templates.*team/);
    const answer = plans!.match(/<summary>What do both sides keep\?<\/summary>([^]*?)<\/details>/)?.[1];
    assert.ok(answer);
    assert.match(answer, /every plan.*tamper-evident/i);
    assert.match(answer, /Solo and Business.*plan to.*independently issued certificate.*electronic agreements and change orders.*everyone signs/i);
    assert.match(answer, /organization.*signing record.*each person/i);
    assert.match(answer, /before paid plans launch.*invoices and receipts use the standard YesDoc seal/i);
    assert.ok(answer.includes('href="/trust"'));
  }
});

test("service businesses can distinguish payment schedules and invoices from payment processing", () => {
  for (const path of ["/", "/contractors", "/agencies", "/photographers", "/pricing"]) {
    const page = sitePage(facts, path);
    const payments = page.match(/<details[^>]*><summary>How do payments work\?<\/summary>([^]*?)<\/details>/)?.[1];
    assert.ok(payments, path);
    assert.match(payments, /does not process payments/i);
    assert.match(payments, /after you receive.*receipt.*balance/i);
    assert.match(payments, /payment schedule.*without.*schedule.*invoices/i);
    assert.ok(payments.includes('href="/trust#payments"'));
  }
});

test("a plan link explains what gets recorded before a new pilot signup", () => {
  for (const plan of ["solo", "business"] as const) {
    const form = pilotContent({ plan, full: false }).text;
    assert.ok(form.includes(plan === "solo" ? "Solo" : "Business"));
    assert.ok(form.includes("interest in") && form.includes("subscription"));
    assert.ok(form.includes("No card required. No automatic charges."));
    assert.doesNotMatch(form, /first agreement for free/);
  }
  assert.doesNotMatch(pilotContent({ plan: "general", full: false }).text, /interest in/);
});

test("pilot onboarding makes an active account distinct from a waitlisted pilot spot", () => {
  const joined = { account:"a", plan:"solo" as const, at:"2026-12-11T00:00:00Z", status:"pilot" as const };
  const screen = { plan: joined.plan, email: "j@example.test", full: true };
  const active = pilotContent({ ...screen, joined }).text;
  assert.match(active, /You’re in the pilot/);
  assert.match(active, /Create your first contract/);
  assert.doesNotMatch(active, /You’re on the list|waitlist/);
  const waiting = pilotContent({ ...screen, joined: { ...joined, status: "waitlist" } }).text;
  assert.match(waiting, /You’re on the waitlist/);
  assert.match(waiting, /account is ready/);
  assert.doesNotMatch(waiting, /You’re in the pilot/);
});

test("sharing account milestones for pilot help is optional, with no choice on the waitlist or initial email step", () => {
  for (const screen of [{ sentTo: "shop@example.test" }, { email: "shop@example.test" }]) {
    const form = pilotContent({ plan: "general", full: false, ...screen }).text;
    assert.match(form, /type="checkbox" name="progress" value="1">/);
    assert.match(form, /founder.*draft.*send.*sign/i);
    assert.doesNotMatch(pilotContent({ plan: "general", full: true, ...screen }).text, /name="progress"/);
  }
  assert.doesNotMatch(pilotContent({ plan: "general", full: false }).text, /name="progress"/);
});
