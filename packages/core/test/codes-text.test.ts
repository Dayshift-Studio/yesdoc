import assert from "node:assert/strict";
import test from "node:test";

import { codeSenders, maskPhone, maskSigner, twilioCodeSender, type CodeMessage } from "../src/codes.ts";
import { textSenderFromEnv } from "../src/mailer.ts";

const message: CodeMessage = { to: "+17805739863", by: "text", code: "123456", title: "Kitchen renovation", n: 2, expiresAt: new Date() };

test("Twilio gets the code as a text, with the number, the sender and the code", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const sender = twilioCodeSender({
    accountSid: "AC123",
    authToken: "secret",
    from: "+15875550123",
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response("{}", { status: 201 });
    }) as unknown as typeof fetch,
  });
  assert.equal(sender.texts, true);
  await sender.send(message);
  assert.equal(calls[0]!.url, "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
  assert.equal(new Headers(calls[0]!.init.headers).get("authorization"), `Basic ${Buffer.from("AC123:secret").toString("base64")}`);
  const body = new URLSearchParams(String(calls[0]!.init.body));
  assert.equal(body.get("To"), "+17805739863");
  assert.equal(body.get("From"), "+15875550123");
  assert.match(body.get("Body")!, /^123456 is your YesDoc code to sign "Kitchen renovation"/);
});

test("a refused text throws, and a Messaging Service id is sent as one", async () => {
  let sent: URLSearchParams | undefined;
  const sender = twilioCodeSender({
    accountSid: "AC1",
    authToken: "t",
    from: "MG999",
    fetch: (async (_url: string, init: RequestInit) => {
      sent = new URLSearchParams(String(init.body));
      return new Response("bad number", { status: 400 });
    }) as unknown as typeof fetch,
  });
  await assert.rejects(sender.send(message), /Twilio refused the text \(400\)/);
  assert.equal(sent!.get("MessagingServiceSid"), "MG999");
});

test("codes go the way they say: texts to the text sender, the rest to email", async () => {
  const got: string[] = [];
  const both = codeSenders({ send: async (m) => void got.push(`email ${m.to}`) }, { texts: true, send: async (m) => void got.push(`text ${m.to}`) });
  assert.equal(both.texts, true);
  await both.send(message);
  await both.send({ ...message, to: "sam@example.com", by: "email" });
  assert.deepEqual(got, ["text +17805739863", "email sam@example.com"]);
  assert.equal(codeSenders({ send: async () => {} }).texts, undefined);
});

test("text settings come as all three or none, and phones are masked to their last four", () => {
  assert.equal(textSenderFromEnv({}), undefined);
  assert.throws(() => textSenderFromEnv({ YESDOC_TWILIO_ACCOUNT_SID: "AC1" }), /all three/);
  assert.equal(textSenderFromEnv({ YESDOC_TWILIO_ACCOUNT_SID: "AC1", YESDOC_TWILIO_AUTH_TOKEN: "t", YESDOC_TWILIO_FROM: "+15875550123" })?.texts, true);
  assert.equal(maskPhone("+1 780 573 9863"), "•••9863");
  assert.deepEqual(maskSigner({ id: "a", email: "sam@example.com", phone: "+17805739863" }), { id: "a", email: "s•••@example.com", phone: "•••9863" });
});
