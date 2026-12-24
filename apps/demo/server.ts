// Starts the demo host. Settings come from the environment:
//
//   PORT                   where to listen (default 8787)
//   YESDOC_PUBLIC_URL      where people reach this install, e.g. https://sign.example.com
//   YESDOC_CONNECTOR_URL   where assistants connect (MCP and OAuth), if not the same address
//   YESDOC_BUSINESS_KEY    what the business types to sign in (made up and printed if unset)
//   YESDOC_ACCOUNTS=1      businesses sign in by a code (or link) emailed to them, and each sees only its own documents;
//                          an assistant then connects at /mcp by OAuth, as the business that allows it
//   YESDOC_CONNECTOR_KEY   what the business's assistant presents at /mcp (no connector if unset)
//   YESDOC_API_KEYS        <sha256 of key>=<account email>, comma separated: keys for POST /api/in-person
//   YESDOC_HOME            where the seal key and the database live (default ~/.yesdoc)
//   YESDOC_SEALED_BY       how signature pages name this install
//   YESDOC_TIME_ZONE       where days are counted when an agreement names no time zone (default America/Edmonton)
//   YESDOC_TRUST_PROXY=1   behind one reverse proxy: read the client address from X-Forwarded-For
//   YESDOC_MAIL_FROM, YESDOC_SMTP_URL / YESDOC_RESEND_API_KEY   the mailer (see the README)
//   YESDOC_OPEN_SEND=1     take a first send with no account at POST /api/send; the sender confirms it by email
//   YESDOC_DEMO_SHOW_CODE=1   demo mode: codes on screen, signatures that prove nothing
//   YESDOC_LISTEN=1           the /show screen can listen to the call (off the main path for now)

import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

import { codeSenderFromEnv, decideFromEnv, defaultHome, demoFromEnv, fileSealKey, mailerFromEnv, SigningService, SqliteStore } from "@yesdoc/core";

import { apiKeysFrom, createApp } from "./src/app.ts";
import { localZone } from "./src/bookkeeping.ts";
import { cdpReader } from "./src/brand-read.ts";
import { judgeFromEnv } from "./src/brand-judge.ts";
import { sqliteAccounts } from "./src/accounts.ts";
import { sqliteDocIndex } from "./src/docs.ts";
import { sqliteOAuth } from "./src/oauth.ts";
import { sqliteWaitingSends } from "./src/sends.ts";
import { sqliteProposals } from "./src/proposals.ts";
import { sqliteDrafts } from "./src/drafts.ts";
import { sqliteUsualPrefs } from "./src/usuals.ts";
import { assistantFromEnv } from "./src/assemble.ts";
import { sqliteScreens } from "./src/screens.ts";
import { sqliteBrands } from "./src/brands.ts";
import { sketcherFromEnv } from "./src/sketch.ts";
import { sqliteReaderNotes } from "./src/notes.ts";
import { sqliteDesk } from "./src/desk.ts";
import { plainReadMark, plainReaderFromEnv, sqlitePlainReads } from "./src/plain-read.ts";

const env = process.env;
const port = Number(env.PORT ?? 8787);
const publicUrl = (env.YESDOC_PUBLIC_URL?.trim() || `http://localhost:${port}`).replace(/\/+$/, "");
const sender = codeSenderFromEnv(env);
// A mailer wins: codes are shown on screen only when there is no way to send them.
const demo = !sender && demoFromEnv(env);
if (!sender && !demo) {
  console.error(
    [
      "yesdoc has no way to send one-time codes, so it will not start.",
      "Set YESDOC_MAIL_FROM with YESDOC_SMTP_URL or YESDOC_RESEND_API_KEY to email them (see the README),",
      "or set YESDOC_DEMO_SHOW_CODE=1 to try it with codes shown on screen. Demo signatures prove nothing.",
    ].join("\n"),
  );
  process.exit(1);
}

const home = defaultHome(env);
mkdirSync(home, { recursive: true, mode: 0o700 });
const store = new SqliteStore(join(home, "yesdoc.sqlite"));
const sealedBy = env.YESDOC_SEALED_BY?.trim() || `the yesdoc install at ${new URL(publicUrl).host}`;
// YesDoc's plain read: kept in the same database, and named on the signature page of the revision both sides saw.
const reads = sqlitePlainReads(store.db);
const service: SigningService = new SigningService({ store, sealKey: fileSealKey({ dir: home }), sender, demo, sealedBy, verifyUrl: `${publicUrl}/check`, timestampUrl: env.YESDOC_TIMESTAMP_URL?.trim() || undefined, timeZone: env.YESDOC_TIME_ZONE?.trim() || localZone, decide: decideFromEnv(env), plainRead: plainReadMark(reads, store, () => service) });

let businessKey = env.YESDOC_BUSINESS_KEY?.trim();
if (businessKey && businessKey.length < 12) {
  console.error("YESDOC_BUSINESS_KEY is too short to keep anyone out. Use 12 characters or more.");
  process.exit(1);
}
if (!businessKey) {
  businessKey = randomBytes(18).toString("base64url");
  console.log(`No YESDOC_BUSINESS_KEY is set. For this run the business key is: ${businessKey}`);
}

const connectorKey = env.YESDOC_CONNECTOR_KEY?.trim() || undefined;
if (connectorKey && (connectorKey.length < 24 || connectorKey === businessKey)) {
  console.error("YESDOC_CONNECTOR_KEY must be 24 characters or more, and not the business key.");
  process.exit(1);
}

const mailer = mailerFromEnv(env);
const from = env.YESDOC_MAIL_FROM?.trim();
const app = createApp({
  service,
  store,
  docs: sqliteDocIndex(store.db),
  businessKey,
  supportEmail: env.YESDOC_SUPPORT_EMAIL?.trim() || undefined,
  founderEmail: env.YESDOC_FOUNDER_EMAIL?.trim() || undefined,
  accounts: env.YESDOC_ACCOUNTS === "1" ? sqliteAccounts(store.db) : undefined,
  connectorKey,
  apiKeys: apiKeysFrom(env.YESDOC_API_KEYS),
  // With accounts on, an assistant connects by OAuth: each business signs in and allows its own.
  oauth: env.YESDOC_ACCOUNTS === "1" ? sqliteOAuth(store.db) : undefined,
  proposals: sqliteProposals(store.db),
  drafts: sqliteDrafts(store.db),
  usualPrefs: sqliteUsualPrefs(store.db),
  screens: sqliteScreens(store.db),
  brands: sqliteBrands(store.db),
  // A browser reached over Chrome DevTools (a local Chrome with --remote-debugging-port, or a hosted one) reads brands as drawn.
  reader: env.YESDOC_BROWSER_WS?.trim() ? cdpReader(env.YESDOC_BROWSER_WS.trim()) : undefined,
    // A cheap model with eyes checks what was picked from the site against how it looks.
    judge: judgeFromEnv(env),
  assistant: assistantFromEnv(env),
  sketcher: sketcherFromEnv(env),
  readerNotes: sqliteReaderNotes(store.db),
  desk: sqliteDesk(store.db),
  plainReader: plainReaderFromEnv(env),
  plainReads: reads,
  hidden: { listening: env.YESDOC_LISTEN !== "1" },
  publicUrl,
  connectorUrl: env.YESDOC_CONNECTOR_URL?.trim() || undefined,
  demo,
  sealedBy,
  links: mailer && from ? { mailer, from } : undefined,
  trustProxy: env.YESDOC_TRUST_PROXY === "1",
  openSend: env.YESDOC_OPEN_SEND === "1" ? { sends: sqliteWaitingSends(store.db) } : undefined,
});

// Make the seal key now, so the first signature doesn't wait for it.
await service.sealCertificate();

createServer((req, res) => void app(req, res)).listen(port, () => {
  console.log(`yesdoc is at ${publicUrl} (business side: ${publicUrl}/business)`);
  if (connectorKey || env.YESDOC_ACCOUNTS === "1") console.log(`The connector is on at ${publicUrl}/mcp`);
  console.log(`The reader's connector is at ${publicUrl}/mcp/reader`);
  // The hosted build has a daily schedule for this. Here the process looks every hour.
  setInterval(() => void fetch(`http://127.0.0.1:${port}/scheduled/reminders`).catch(() => {}), 3_600_000);
  if (demo) console.log("Demo mode: codes are shown on screen and signatures carry no proof of who signed.");
});
