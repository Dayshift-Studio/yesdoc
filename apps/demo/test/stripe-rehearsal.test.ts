import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { verifyPdf } from "@yesdoc/verify";
import { startRehearsal } from "../stripe-rehearsal.ts";
import { stripeGateway } from "../src/stripe-gateway.ts";

test("a local business enables test checkout and a fictional signer can pay only the 25% deposit", async t => {
  const stripe = stripeGateway("rk_test_local", "whsec_local", async () => { throw Error("Network disabled"); });
  const charges: { amount: number; currency: string }[] = [];
  const { server, publicUrl, businessKey, docId } = await startRehearsal({
    ...stripe,
    createAccount: async () => "acct_local",
    onboard: async () => "https://connect.stripe.com/setup/test",
    ready: async () => true,
    checkout: async input => {
      charges.push({ amount: input.amount, currency: input.currency });
      return { id: "cs_test_local", url: "https://checkout.stripe.com/c/pay/cs_test_local" };
    },
  }, 0);
  t.after(() => { server.close(); });
  assert.match(publicUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  const post = (path: string, fields: Record<string, string>, cookie = "") =>
    fetch(publicUrl + path, { method: "POST", redirect: "manual", headers: { origin: publicUrl, cookie }, body: new URLSearchParams(fields) });
  const signedIn = await post("/business/signin", { key: businessKey });
  const cookie = signedIn.headers.get("set-cookie")!.split(";")[0]!;
  const books = await fetch(publicUrl + "/business/bookkeeping", { headers: { cookie } });
  assert.match(await books.text(), /Connect Stripe/);
  for (const action of ["connect", "check", "enable"]) {
    const result = await post("/business/stripe", { action, country: "CA" }, cookie);
    assert.equal(result.status, action === "connect" ? 200 : 303);
  }
  const path = "/d/" + docId;
  const reader = await (await fetch(publicUrl + path)).text();
  assert.match(reader, /Garage painting/);
  assert.doesNotMatch(reader, /Pay deposit|\/checkout/);
  assert.equal((await post(path + "/freeze", { rev: "1" })).status, 303);
  const pdf = async (suffix: string) => Buffer.from(await (await fetch(publicUrl + path + suffix)).arrayBuffer());
  const frozen = await pdf("/v/1.pdf");
  const next = await post(path + "/code", { n: "1" });
  const page = await (await fetch(publicUrl + next.headers.get("location"))).text();
  const code = /class="code">(\d{6})</.exec(page)![1]!;
  const challenge = /name="challenge" value="([\w-]+)"/.exec(page)![1]!;
  const signed = await post(path + "/sign", {
    challenge, code, name: "Lee Martin", mark: "[[[10,10],[200,120],[400,40]]]", agree: "1",
  });
  assert.equal(signed.headers.get("location"), path + "?signed=1");
  const sealed = await pdf("/sealed.pdf");
  assert.equal((await verifyPdf(sealed)).status, "intact");
  for (const input of [frozen, sealed]) {
    const text = execFileSync("pdftotext", ["-layout", "-", "-"], { input }).toString();
    assert.match(text, /Deposit.*\$262\.50/);
    assert.match(text, /Balance.*\$787\.50/);
    assert.match(text, /14 days/);
  }
  const schedule = await (await fetch(publicUrl + path)).text();
  assert.match(schedule, /Pay deposit.*\$262\.50 CAD/);
  assert.doesNotMatch(schedule, /Pay balance/);
  const token = /name="token" value="([a-f0-9]+)"/.exec(schedule)![1]!;
  const checkout = await post(path + "/checkout", { token });
  assert.match(await checkout.text(), /checkout\.stripe\.com\/c\/pay\/cs_test_local/);
  assert.deepEqual(charges, [{ amount: 26250, currency: "CAD" }]);
});
