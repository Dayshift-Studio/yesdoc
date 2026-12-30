// The mailer: the code email, SMTP against a small server in this process,
// Resend against a stand-in fetch, the settings, and the service when a
// delivery fails.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { CodeMessage } from "../src/codes.ts";
import {
  codeMail,
  codeSenderFromEnv,
  MailError,
  mailCodeSender,
  mailerFromEnv,
  memoryMailer,
  resendMailer,
  smtpMailer,
  type Mail,
} from "../src/mailer.ts";
import { fileSealKey } from "../src/seal-key.ts";
import { SigningService, YesdocError, type DraftInput } from "../src/service.ts";
import { SqliteStore } from "../src/store-sqlite.ts";

const message: CodeMessage = {
  to: "sam@example.com",
  code: "042917",
  title: "Estimate",
  n: 2,
  expiresAt: new Date("2026-12-01T18:10:00Z"),
};

const mail: Mail = { from: "Northwind <sign@example.com>", to: "sam@example.com", subject: "Hello", text: "A line.\n.A line that starts with a dot.\n" };

const isMailError = (pattern: RegExp) => (error: unknown) => error instanceof MailError && pattern.test(error.message);

/** A tiny SMTP server: no TLS, takes one message per connection and keeps it. */
async function smtpServer(options: { host?: string; auth?: boolean; refuse?: boolean } = {}) {
  const got: { from: string; to: string[]; auth?: string; data: string }[] = [];
  const server: Server = createServer((socket) => {
    const current = { from: "", to: [] as string[], auth: undefined as string | undefined, data: "" };
    let inData = false;
    let buffer = "";
    socket.setEncoding("utf8");
    socket.write("220 test ESMTP\r\n");
    socket.on("error", () => {});
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          got.push({ ...current });
          socket.write("250 queued\r\n");
          continue;
        }
        const eol = buffer.indexOf("\r\n");
        if (eol < 0) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const verb = line.split(" ")[0]!.toUpperCase();
        if (verb === "EHLO") socket.write(options.auth ? "250-test\r\n250 AUTH PLAIN\r\n" : "250 test\r\n");
        else if (verb === "AUTH") {
          current.auth = Buffer.from(line.split(" ")[2] ?? "", "base64").toString();
          socket.write("235 ok\r\n");
        } else if (verb === "MAIL") {
          current.from = line;
          socket.write("250 ok\r\n");
        } else if (verb === "RCPT") {
          if (options.refuse) socket.write("550 no such user\r\n");
          else {
            current.to.push(line);
            socket.write("250 ok\r\n");
          }
        } else if (verb === "DATA") {
          inData = true;
          socket.write("354 go\r\n");
        } else if (verb === "QUIT") socket.end("221 bye\r\n");
        else if (verb === "RSET" || verb === "NOOP") socket.write("250 ok\r\n");
        else socket.write("502 not implemented\r\n");
      }
    });
  });
  const host = options.host ?? "127.0.0.1";
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as { port: number };
  return { got, port, host, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("the code email says what is signed, the code, and how long it lasts", () => {
  const made = codeMail(message, "Northwind <sign@example.com>");
  assert.equal(made.to, "sam@example.com");
  assert.equal(made.from, "Northwind <sign@example.com>");
  assert.equal(made.subject, "042917 is your code to sign Estimate");
  assert.match(made.text, /Your code to sign Estimate, version 2 is:\n\n {4}042917\n/);
  assert.match(made.text, /for 10 minutes/);
  assert.match(made.text, /ignore this email/);
  assert.match(made.html!, /<strong>042917<\/strong>/);
  // No link in the email: the code is typed, never clicked.
  assert.doesNotMatch(made.text + made.html, /https?:/);
});

test("a title can't break out of the subject or the HTML", () => {
  const made = codeMail({ ...message, title: "Roof\r\nBcc: eve@example.com <script>x</script>" }, "sign@example.com");
  assert.doesNotMatch(made.subject, /[\r\n]/);
  assert.equal(made.subject, "042917 is your code to sign Roof Bcc: eve@example.com <script>x</script>");
  assert.doesNotMatch(made.html!, /<script>/);
  assert.match(made.html!, /&lt;script&gt;/);
});

test("mailCodeSender sends the code email and checks the From address", async () => {
  const mailer = memoryMailer();
  await mailCodeSender(mailer, { from: " Northwind <sign@example.com> " }).send(message);
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0]!.from, "Northwind <sign@example.com>");
  assert.match(mailer.sent[0]!.text, /042917/);
  for (const from of ["", "Northwind", "sign@example", "a@b.co\r\nBcc: eve@example.com", "Name <not an address>"])
    assert.throws(() => mailCodeSender(mailer, { from }), isMailError(/From address/), from);
});

test("SMTP delivers the email to a server", async () => {
  const server = await smtpServer({ auth: true });
  try {
    const mailer = smtpMailer({ url: `smtp://user%40example.com:p%40ss%3Aword@127.0.0.1:${server.port}` });
    await mailer.send(codeMail(message, "Northwind <sign@example.com>"));
    await mailer.send(mail);
    assert.equal(server.got.length, 2);
    const [first, second] = server.got as [(typeof server.got)[0], (typeof server.got)[0]];
    assert.equal(first.auth, "\0user@example.com\0p@ss:word");
    assert.match(first.from, /<sign@example\.com>/);
    assert.deepEqual(first.to.length, 1);
    assert.match(first.to[0]!, /<sam@example\.com>/);
    assert.match(first.data, /^Subject: 042917 is your code to sign Estimate\r$/m);
    assert.match(first.data, /^From: Northwind <sign@example\.com>\r$/m);
    assert.match(first.data, /042917/);
    assert.match(first.data, /multipart\/alternative/);
    assert.match(second.data, /^\.\.A line that starts with a dot\.\r?$/m);
  } finally {
    await server.close();
  }
});

test("SMTP failures are MailErrors: a refused recipient, no server, no encryption", async () => {
  const refusing = await smtpServer({ refuse: true });
  try {
    await assert.rejects(smtpMailer({ url: `smtp://127.0.0.1:${refusing.port}` }).send(mail), isMailError(/SMTP delivery through 127\.0\.0\.1 failed/));
  } finally {
    await refusing.close();
  }
  // The port is free again, so nothing answers.
  await assert.rejects(smtpMailer({ url: `smtp://127.0.0.1:${refusing.port}`, timeoutMs: 2000 }).send(mail), isMailError(/failed/));

  // Use an IPv4-mapped address to exercise the ordinary host policy while connecting
  // to the local fixture. This also works on machines with only one loopback alias.
  const plain = await smtpServer();
  try {
    await assert.rejects(smtpMailer({ url: `smtp://[::ffff:127.0.0.1]:${plain.port}`, timeoutMs: 2000 }).send(mail), isMailError(/STARTTLS/i));
    assert.equal(plain.got.length, 0);
  } finally {
    await plain.close();
  }
});

test("a wrong SMTP address is refused when the mailer is made", () => {
  assert.throws(() => smtpMailer({ url: "mail.example.com" }), isMailError(/not a URL/));
  assert.throws(() => smtpMailer({ url: "https://mail.example.com" }), isMailError(/smtp:\/\/ or smtps:\/\//));
});

test("Resend gets the email as JSON with the key", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const mailer = resendMailer({
    apiKey: "re_test",
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return new Response('{"id":"1"}', { status: 200 });
    },
  });
  await mailer.send({ ...mail, html: "<p>A line.</p>", tags: { rev: "2" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  assert.equal(calls[0]!.init.method, "POST");
  assert.equal((calls[0]!.init.headers as Record<string, string>).authorization, "Bearer re_test");
  assert.deepEqual(JSON.parse(calls[0]!.init.body as string), {
    from: "Northwind <sign@example.com>",
    to: ["sam@example.com"],
    subject: "Hello",
    text: mail.text,
    html: "<p>A line.</p>",
    tags: [{ name: "rev", value: "2" }],
  });
});

test("Resend receives an idempotency header only for explicitly keyed mail", async () => {
  const keys: (string | null)[] = [];
  const mailer = resendMailer({
    apiKey: "re_test",
    fetch: async (_url, init) => {
      keys.push(new Headers(init!.headers).get("idempotency-key"));
      assert.ok(!("idempotencyKey" in JSON.parse(String(init!.body))));
      return new Response('{"id":"1"}');
    },
  });
  await mailer.send(mail);
  await mailer.send({ ...mail, idempotencyKey: "signup-a" });
  assert.deepEqual(keys, [null, "signup-a"]);
});

test("a short Resend timeout for owner notices leaves customer mail unchanged", async t => {
  const timeout = t.mock.method(AbortSignal, "timeout");
  const send = async (_url: unknown, init?: RequestInit) => {
    assert.ok(init?.signal);
    assert.ok(!("timeoutMs" in JSON.parse(String(init.body))));
    return new Response('{"id":"1"}');
  };
  const mailer = resendMailer({ apiKey: "re_test", fetch: send });
  await mailer.send({ ...mail, timeoutMs: 3000 });
  await mailer.send(mail);
  await resendMailer({ apiKey: "re_test", fetch: send, timeoutMs: 1000 }).send({ ...mail, timeoutMs: 3000 });
  assert.deepEqual(timeout.mock.calls.map(c => c.arguments[0]), [3000, 15_000, 1000]);
});

test("Reply-To is sent over SMTP and Resend, and malformed Reply-To fails cleanly", async () => {
  const server = await smtpServer();
  try {
    await smtpMailer({ url: `smtp://127.0.0.1:${server.port}` }).send({ ...mail, replyTo: "dana@northwind.ca" });
    assert.match(server.got[0]!.data, /^Reply-To: dana@northwind\.ca\r?$/m);
    await assert.rejects(smtpMailer({ url: `smtp://127.0.0.1:${server.port}` }).send({ ...mail, replyTo: "bad\r\nBcc: eve@example.com" }), isMailError(/Reply-To/));
  } finally {
    await server.close();
  }

  let body: Record<string, unknown> | undefined;
  const resend = resendMailer({
    apiKey: "re_test",
    fetch: async (_url, init) => {
      body = JSON.parse(String(init?.body));
      return new Response('{"id":"2"}', { status: 200 });
    },
  });
  await resend.send({ ...mail, replyTo: "Dana Okafor <dana@northwind.ca>" });
  assert.equal(body?.reply_to, "Dana Okafor <dana@northwind.ca>");
  await assert.rejects(resend.send({ ...mail, replyTo: "not-an-email" }), isMailError(/Reply-To/));
});

test("Resend failures are MailErrors", async () => {
  const refused = resendMailer({ apiKey: "re_test", fetch: async () => new Response('{"message":"domain not verified"}', { status: 403 }) });
  await assert.rejects(refused.send(mail), isMailError(/refused the email \(403\).*domain not verified/));
  const down = resendMailer({
    apiKey: "re_test",
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  await assert.rejects(down.send(mail), isMailError(/could not be reached/));
  const slow = resendMailer({
    apiKey: "re_test",
    timeoutMs: 20,
    // Never answers. The timer stands in for the open socket a real fetch holds.
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        const open = setTimeout(() => {}, 10_000);
        init!.signal!.addEventListener("abort", () => {
          clearTimeout(open);
          reject(init!.signal!.reason);
        });
      }),
  });
  await assert.rejects(slow.send(mail), isMailError(/could not be reached/));
  assert.throws(() => resendMailer({ apiKey: "" }), isMailError(/API key/));
});

test("the environment picks the mailer, and wrong settings fail at startup", () => {
  assert.equal(mailerFromEnv({}), undefined);
  assert.equal(codeSenderFromEnv({}), undefined);
  assert.equal(codeSenderFromEnv({ YESDOC_MAIL_FROM: "sign@example.com" }), undefined);
  assert.ok(mailerFromEnv({ YESDOC_SMTP_URL: "smtps://u:p@mail.example.com" }));
  assert.ok(mailerFromEnv({ YESDOC_RESEND_API_KEY: "re_test" }));
  assert.ok(codeSenderFromEnv({ YESDOC_RESEND_API_KEY: "re_test", YESDOC_MAIL_FROM: "Northwind <sign@example.com>" }));

  const both = { YESDOC_SMTP_URL: "smtps://u:p@mail.example.com", YESDOC_RESEND_API_KEY: "re_test" };
  assert.throws(() => mailerFromEnv(both), isMailError(/Both/));
  assert.ok(mailerFromEnv({ ...both, YESDOC_MAIL: "smtp" }));
  assert.ok(mailerFromEnv({ ...both, YESDOC_MAIL: "Resend" }));

  assert.throws(() => mailerFromEnv({ YESDOC_MAIL: "console" }), isMailError(/"smtp" or "resend"/));
  assert.throws(() => mailerFromEnv({ YESDOC_MAIL: "smtp" }), isMailError(/YESDOC_SMTP_URL/));
  assert.throws(() => mailerFromEnv({ YESDOC_MAIL: "resend" }), isMailError(/YESDOC_RESEND_API_KEY/));
  assert.throws(() => mailerFromEnv({ YESDOC_SMTP_URL: "mail.example.com" }), isMailError(/not a URL/));
  assert.throws(() => codeSenderFromEnv({ YESDOC_RESEND_API_KEY: "re_test" }), isMailError(/YESDOC_MAIL_FROM/));
  assert.throws(() => codeSenderFromEnv({ YESDOC_RESEND_API_KEY: "re_test", YESDOC_MAIL_FROM: "Northwind" }), isMailError(/From address/));
});

// The service with a mailer behind it.

const draft: DraftInput = {
  title: "Estimate",
  from: { name: "Northwind Plumbing" },
  to: { name: "Sam Rivera" },
  date: "2026-12-01",
  items: [{ id: "labour", text: "Labour", qty: 4, unit: "hr", unitCents: 9500 }],
  taxBps: 0,
  currency: "CAD",
  signers: [{ id: "s1", name: "Sam Rivera", email: "sam@example.com" }],
};

const home = mkdtempSync(join(tmpdir(), "yesdoc-mailer-"));
test.after(() => rmSync(home, { recursive: true, force: true }));
const sealKey = fileSealKey({ dir: join(home, "key") });

test("the code in the email signs the document", async () => {
  const mailer = memoryMailer();
  const service = new SigningService({ store: new SqliteStore(":memory:"), sealKey, sender: mailCodeSender(mailer, { from: "Northwind <sign@example.com>" }) });
  const { docId } = await service.create(draft);
  const { n } = await service.freeze(docId, 1);
  const request = await service.requestCode(docId, n);
  assert.equal(request.demoCode, undefined);
  assert.equal(mailer.sent.length, 1);
  assert.equal(mailer.sent[0]!.to, "sam@example.com");
  const code = /^ {4}(\d{6})$/m.exec(mailer.sent[0]!.text)![1]!;
  const signed = await service.sign(docId, { challengeId: request.challengeId, code, typedName: "Sam Rivera", mark: [[[10, 10], [200, 120]]], agree: true });
  assert.equal(signed.n, n);
});

test("a code that could not be sent is logged, and the signer can ask again", async () => {
  let down = true;
  const mailer = memoryMailer();
  const service = new SigningService({
    store: new SqliteStore(":memory:"),
    sealKey,
    sender: mailCodeSender(
      { send: async (m) => (down ? Promise.reject(new MailError("SMTP delivery through mail.example.com failed: timeout")) : mailer.send(m)) },
      { from: "sign@example.com" },
    ),
  });
  const { docId } = await service.create(draft);
  const { n } = await service.freeze(docId, 1);
  await assert.rejects(
    service.requestCode(docId, n),
    (error) => error instanceof YesdocError && error.code === "code_not_sent" && !/mail\.example\.com/.test(error.message) && Object.keys(error.details).length === 0,
  );
  const { lines, check } = await service.audit(docId);
  assert.equal(check.ok, true);
  assert.deepEqual(lines.slice(-2).map((l) => l.kind), ["code.sent", "code.unsent"]);
  assert.equal(lines.at(-1)!.data.challenge, lines.at(-2)!.data.challenge);
  assert.match(lines.at(-1)!.data.error as string, /timeout/);
  // The failed try counts toward the limit, and the document still waits.
  const state = await service.state(docId);
  assert.equal(state.status, "frozen");
  assert.equal(state.codes, 1);

  down = false;
  const request = await service.requestCode(docId, n);
  const code = /^ {4}(\d{6})$/m.exec(mailer.sent[0]!.text)![1]!;
  await service.sign(docId, { challengeId: request.challengeId, code, typedName: "Sam Rivera", mark: [[[10, 10], [200, 120]]], agree: true });
  assert.equal((await service.state(docId)).status, "signed");
});
