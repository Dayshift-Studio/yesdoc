// The demo host with no disk: everything it keeps is in Convex, the seal key
// is a secret setting, and the files its pages need are handed in already
// read. Settings come from the environment:
//
//   CONVEX_URL             the Convex deployment, e.g. https://happy-otter-123.convex.cloud
//   YESDOC_STORE_KEY       the same value set on that deployment (24 characters or more)
//   YESDOC_SEAL_PEM        the default seal key and certificate (make one with make-seal-key.ts).
//   Optional final seals:  YESDOC_FINAL_SEAL_{START,LIMIT,ACCOUNTS}, YESDOC_SEAL_KMS_KEY (a Cloud KMS key version),
//                          YESDOC_SEAL_CERT_PEM (the chain the authority issued for it) and
//                          YESDOC_GCP_CREDENTIALS (a service account key, JSON) — see README.md
//   YESDOC_TIMESTAMP_URL   an RFC 3161 time-stamping service for each seal; default http://ts.ssl.com, "off" for none
//   YESDOC_PUBLIC_URL      where people reach this install, e.g. https://yesdoc.app: every link people get starts with it
//   YESDOC_CONNECTOR_URL   where assistants connect (MCP and OAuth), if not the same, e.g. https://yesdoc.dev
//   YESDOC_BUSINESS_KEY    what the business types to sign in (12 characters or more)
//   YESDOC_CONNECTOR_KEY, YESDOC_API_KEYS, YESDOC_OPEN_SEND, YESDOC_ACCOUNTS, YESDOC_SEALED_BY, YESDOC_TIME_ZONE, YESDOC_TRUST_PROXY,
//   YESDOC_MAIL_FROM, YESDOC_RESEND_API_KEY / YESDOC_SMTP_URL, YESDOC_DEMO_SHOW_CODE,
//   YESDOC_SUPPORT_EMAIL, YESDOC_REVIEWER ("email passcode"), YESDOC_OPENAI_CHALLENGE,
//   YESDOC_EVENTS=off (no assistant can ask to be woken; set it on Convex too to stop those already asked for),
//   RESEND_WEBHOOK_SECRET (optional: Resend tells us when an email bounced),
//   CRON_SECRET (optional: only Vercel's scheduler can start the reminder run),
//   YESDOC_LISTEN=1 (the /show screen listens to the call)
//                          as in apps/demo/server.ts
//   YESDOC_STRIPE_SANDBOX=1 explicitly enables sandbox payments in an isolated
//                          single-business demo only. See stripeSandboxFrom.

import { assistantFromEnv } from "@yesdoc/demo/src/assemble.ts";
import { sketcherFromEnv } from "@yesdoc/demo/src/sketch.ts";
import { localZone } from "@yesdoc/demo/src/bookkeeping.ts";
import { cdpReader } from "@yesdoc/demo/src/brand-read.ts";
import { judgeFromEnv } from "@yesdoc/demo/src/brand-judge.ts";
import type { IncomingMessage, ServerResponse } from "node:http";

import { ConvexClient, ConvexHttpClient } from "convex/browser";

import { cloudKmsSealKey, eSignerSealKey, codeSenderFromEnv, decideFromEnv, demoFromEnv, mailerFromEnv, pemSealKey, SigningService, type GcpCredentials, type SealKey } from "@yesdoc/core";
import { apiKeysFrom, createApp, type Assets } from "@yesdoc/demo/src/app.ts";
import { plainReadMark, plainReaderFromEnv } from "@yesdoc/demo/src/plain-read.ts";
import { stripeGateway } from "@yesdoc/demo/src/stripe-gateway.ts";

import { ConvexStore, oneRequest, type ConvexCalls } from "./convex-store.ts";
import { meterKey, sealPolicy } from "./sealing.ts";

export class SettingError extends Error {}

function stripeSandboxFrom(env: NodeJS.ProcessEnv, publicUrl: string) {
  if (env.YESDOC_STRIPE_SANDBOX !== "1") return;
  const loopback = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/;
  const local = (!env.VERCEL_ENV || env.VERCEL_ENV === "development") && loopback.test(publicUrl);
  const preview = env.VERCEL_ENV === "preview" && /^[a-z0-9-]+\.vercel\.app$/.test(env.VERCEL_URL ?? "") &&
    publicUrl === "https://" + env.VERCEL_URL;
  if ((!local && !preview) || env.VERCEL_TARGET_ENV === "production")
    throw new SettingError("Stripe sandbox requires loopback or the exact Vercel preview URL.");

  // Visible demo codes cannot authenticate an account owner. Keep the business
  // key as the only sign-in method, and never send mail from these fixtures.
  if (!demoFromEnv(env) || env.YESDOC_ACCOUNTS === "1" ||
      env.YESDOC_MAIL?.trim() || env.YESDOC_SMTP_URL?.trim() || env.YESDOC_RESEND_API_KEY?.trim())
    throw new SettingError("Stripe sandbox requires YESDOC_DEMO_SHOW_CODE=1 with accounts and mail delivery disabled.");

  // Pin the demo independently, so copying a production CONVEX_URL into either
  // a preview or a developer shell cannot silently mix test and real payments.
  const convex = env.CONVEX_URL?.trim() ?? "";
  const deployment = env.CONVEX_DEPLOYMENT?.trim();
  const name = /^(?:dev|preview):([a-z0-9-]+)$/.exec(deployment ?? "")?.[1];
  const remoteStore = name && convex === "https://" + name + ".convex.cloud";
  const localStore = local && loopback.test(convex) && (!deployment || deployment.startsWith("local:"));
  if ((!localStore && !remoteStore) || env.YESDOC_STRIPE_SANDBOX_CONVEX_URL?.trim() !== convex)
    throw new SettingError("Pin YESDOC_STRIPE_SANDBOX_CONVEX_URL to the isolated local or dev/preview Convex deployment.");
  try {
    return stripeGateway(env.YESDOC_STRIPE_KEY?.trim() ?? "", env.YESDOC_STRIPE_WEBHOOK_SECRET?.trim() ?? "");
  } catch {
    throw new SettingError("Stripe sandbox requires a test YESDOC_STRIPE_KEY and YESDOC_STRIPE_WEBHOOK_SECRET.");
  }
}

export function cloudApp(env: NodeJS.ProcessEnv, assets: Assets, calls?: ConvexCalls): (req: IncomingMessage, res: ServerResponse) => Promise<unknown> {
  const need = (name: string, why: string) => {
    const value = env[name]?.trim();
    if (!value) throw new SettingError(`${name} is not set. ${why}`);
    return value;
  };
  const publicUrl = need("YESDOC_PUBLIC_URL", "Set it to where people reach this install, such as https://yesdoc.app.").replace(/\/+$/, "");
  const businessKey = need("YESDOC_BUSINESS_KEY", "Set it to what the business types to sign in.");
  if (businessKey.length < 12) throw new SettingError("YESDOC_BUSINESS_KEY is too short to keep anyone out. Use 12 characters or more.");
  const connectorKey = env.YESDOC_CONNECTOR_KEY?.trim() || undefined;
  if (connectorKey && (connectorKey.length < 24 || connectorKey === businessKey))
    throw new SettingError("YESDOC_CONNECTOR_KEY must be 24 characters or more, and not the business key.");

  const stripe = stripeSandboxFrom(env, publicUrl);
  const sender = codeSenderFromEnv(env);
  // A mailer wins: codes are shown on screen only when there is no way to send them.
  const demo = !sender && demoFromEnv(env);
  if (!sender && !demo)
    throw new SettingError("yesdoc has no way to send one-time codes. Set YESDOC_MAIL_FROM with YESDOC_RESEND_API_KEY or YESDOC_SMTP_URL, or YESDOC_DEMO_SHOW_CODE=1 to try it with codes on screen.");

  const storage = env.YESDOC_PDF_STORAGE?.trim() || "database";
  if (storage !== "database" && storage !== "files") throw new SettingError("YESDOC_PDF_STORAGE must be database or files.");
  const store = new ConvexStore(
    calls ?? convexCalls(need("CONVEX_URL", "Set it to the Convex deployment's address.")),
    need("YESDOC_STORE_KEY", "Set it to the same value as on the Convex deployment."),
    { pdfStorage: storage === "files" },
  );
  const docs = store.docIndex();
  const founderEmail = env.VERCEL_ENV === "production" && publicUrl === "https://yesdoc.app"
    ? env.YESDOC_FOUNDER_EMAIL?.trim() : undefined;
  const mailer = mailerFromEnv(env);
  const from = env.YESDOC_MAIL_FROM?.trim();
  const policy = sealPolicy(env, docs);
  const kms = env.YESDOC_SEAL_KMS_KEY?.trim(), esigner = env.YESDOC_ESIGNER_USERNAME?.trim();
  if (kms && esigner) throw new SettingError("Choose only one managed provider for paid final seals.");
  if (esigner && env.YESDOC_ESIGNER_SANDBOX === "1") throw new SettingError("Sandbox credentials cannot provide paid final seals.");
  if ((kms || esigner) && !policy) throw new SettingError("Set the final seal policy before using a managed key.");
  if (policy && (demo || !founderEmail || !mailer || !from || (!kms && !esigner)))
    throw new SettingError("Paid final sealing requires an explicit managed key, production email and founder alerts.");
  const sealKey = pemSealKey(need("YESDOC_SEAL_PEM", "Keep an independent default key for standard copies.").replace(/\\n/g, "\n"));
  const finalSealKey = policy ? meterKey(sealKeyFrom(env, need), store, policy.period, async text => {
    await mailer!.send({ from: from!, to: founderEmail!, timeoutMs: 3000, subject: "YesDoc · Review paid seal usage",
      text: text + "\n\nReview provider usage and the approved limit before more agreements are signed. At the limit, completed copies use the standard seal.\n\n" + publicUrl + "/business/usage" });
  }) : undefined;
  const timestamp = env.YESDOC_TIMESTAMP_URL?.trim() || DEFAULT_TIMESTAMP_URL;
  const timestampUrl = timestamp === "off" ? undefined : timestamp;
  const sealedBy = env.YESDOC_SEALED_BY?.trim() || `the yesdoc install at ${new URL(publicUrl).host}`;
  const reads = store.plainReads();
  const service: SigningService = new SigningService({ store, sealKey, finalSealKey, useFinalSeal: policy?.useFinalSeal,
    onFinalSealFallback: policy ? async ({ docId, n, title, reason }) => {
      await mailer!.send({ from: from!, to: founderEmail!, timeoutMs: 3000, subject: "YesDoc · A completed copy used the standard seal",
        text: `"${title}" (version ${n}) was signed, but the completed-copy certificate couldn't seal it, so it carries the standard seal.\n\nReason: ${reason}\n\nCheck the allowance and the provider before more agreements are signed.\n\n${publicUrl}/business/usage\n${publicUrl}/d/${docId}` });
    } : undefined,
    sender, demo, sealedBy, verifyUrl: `${publicUrl}/check`, timestampUrl, timeZone: env.YESDOC_TIME_ZONE?.trim() || localZone, decide: decideFromEnv(env), plainRead: plainReadMark(reads, store, () => service) });
  const reviewer = reviewerFrom(env.YESDOC_REVIEWER, businessKey);
  const app = createApp({
    ...(stripe ? { stripe } : {}),
    supportEmail: env.YESDOC_SUPPORT_EMAIL?.trim() || undefined,
    pilot: publicUrl === "https://yesdoc.app" && env.YESDOC_PILOT !== "off",
    reviewer,
    appsChallenge: env.YESDOC_OPENAI_CHALLENGE?.trim() || undefined,
    // Hosted MCP keeps emailed authentication codes outside the plugin.
    mcpSigning: "page",
    // Vercel sends this with each scheduled run once it is set.
    scheduleKey: env.CRON_SECRET?.trim() || undefined,
    // From the webhook made in Resend for /api/resend/webhook. Without it a bounce goes unnoticed.
    mailHookSecret: env.RESEND_WEBHOOK_SECRET?.trim() || undefined,
    service,
    store,
    docs,
    founderEmail,
    usage: async () => ({
      ...await store.usage(),
      pdfStorage: storage === "files",
      term: policy ? { ...policy.period, ...await store.sealTerm(policy.period.start) } : undefined,
    }),
    businessKey,
    connectorKey,
    apiKeys: apiKeysFrom(env.YESDOC_API_KEYS),
    proposals: store.proposals(),
    drafts: store.drafts(),
    screens: store.screens(),
    brands: store.brands(),
    usualPrefs: store.usualPrefs(),
    // A hosted browser (Chrome DevTools over WebSocket) reads a business's site as it is drawn.
    reader: env.YESDOC_BROWSER_WS?.trim() ? cdpReader(env.YESDOC_BROWSER_WS.trim()) : undefined,
    // A cheap model with eyes checks what was picked from the site against how it looks.
    judge: judgeFromEnv(env),
    assistant: assistantFromEnv(env),
    sketcher: sketcherFromEnv(env),
    readerNotes: store.readerNotes(),
    desk: store.desk(),
    plainReader: plainReaderFromEnv(env),
    plainReads: reads,
    // Off the main path for the pilot; set to 1 to offer them again.
    hidden: { listening: env.YESDOC_LISTEN !== "1" },
    accounts: env.YESDOC_ACCOUNTS === "1" ? store.accounts() : undefined,
    oauth: env.YESDOC_ACCOUNTS === "1" ? store.oauth() : undefined,
    events: env.YESDOC_EVENTS === "off" ? undefined : store.eventSubs(),
    publicUrl,
    connectorUrl: env.YESDOC_CONNECTOR_URL?.trim() || undefined,
    demo,
    sealedBy,
    links: mailer && from ? { mailer, from } : undefined,
    trustProxy: env.YESDOC_TRUST_PROXY === "1",
    openSend: env.YESDOC_OPEN_SEND === "1" ? { sends: store.waitingSends() } : undefined,
    assets,
  });
  // Each request reads a document's log and blobs from Convex once, however often the page asks.
  return (req, res) => oneRequest(() => app(req, res));
}

/** Calls go over HTTP. A live draft's page waits on Convex's socket, opened the first time one waits. */
function convexCalls(url: string): ConvexCalls {
  const http = new ConvexHttpClient(url);
  let socket: ConvexClient | undefined;
  return {
    query: (fn, args) => http.query(fn, args),
    mutation: (fn, args) => http.mutation(fn, args),
    onUpdate: (fn, args, then, failed) => {
      socket ??= new ConvexClient(url, { unsavedChangesWarning: false });
      return socket.onUpdate(fn, args, then, failed);
    },
  };
}

/** SSL.com's time-stamping service: free, and on Adobe's trust list. */
export const DEFAULT_TIMESTAMP_URL = "http://ts.ssl.com";

/** The seal key: a Cloud KMS key with a certificate Adobe trusts when one is
 * set up, otherwise the install's own key and certificate as PEM text. */
export function sealKeyFrom(env: NodeJS.ProcessEnv, need: (name: string, why: string) => string): SealKey {
  // In a setting, a PEM's line breaks often arrive as the two characters \n.
  const pem = (value: string) => value.replace(/\\n/g, "\n");
  const esigner = env.YESDOC_ESIGNER_USERNAME?.trim();
  if (esigner)
    return eSignerSealKey({
      username: esigner,
      password: need("YESDOC_ESIGNER_PASSWORD", "Set it to the SSL.com account's password."),
      clientId: need("YESDOC_ESIGNER_CLIENT_ID", "Register an application for the eSigner CSC API in the SSL.com account."),
      clientSecret: need("YESDOC_ESIGNER_CLIENT_SECRET", "It comes with the application's client id."),
      credentialId: env.YESDOC_ESIGNER_CREDENTIAL_ID?.trim() || undefined,
      totpSecret: env.YESDOC_ESIGNER_TOTP_SECRET?.trim() || undefined,
      sandbox: env.YESDOC_ESIGNER_SANDBOX === "1",
    });
  const kmsKey = env.YESDOC_SEAL_KMS_KEY?.trim();
  if (!kmsKey) return pemSealKey(pem(need("YESDOC_SEAL_PEM", "Make one with apps/cloud/make-seal-key.ts.")));
  let credentials: GcpCredentials;
  try {
    credentials = JSON.parse(need("YESDOC_GCP_CREDENTIALS", "Set it to the JSON key of the service account that may sign with the KMS key.")) as GcpCredentials;
  } catch (error) {
    if (error instanceof SettingError) throw error;
    throw new SettingError("YESDOC_GCP_CREDENTIALS must be the service account's JSON key, as Google Cloud gives it.");
  }
  return cloudKmsSealKey({
    keyVersion: kmsKey,
    credentials,
    certificateChainPem: pem(need("YESDOC_SEAL_CERT_PEM", "Set it to the certificate chain the authority issued for the KMS key, signing certificate first.")),
  });
}

/** YESDOC_REVIEWER is "email passcode": one account a directory reviewer signs in to. */
export function reviewerFrom(value: string | undefined, businessKey: string): { email: string; passcode: string } | undefined {
  const [email, passcode, ...rest] = (value ?? "").trim().split(/\s+/);
  if (!email) return undefined;
  if (!passcode || rest.length || !email.includes("@") || passcode.length < 16 || passcode === businessKey)
    throw new SettingError('YESDOC_REVIEWER must be "email passcode", with a passcode of 16 characters or more that is not the business key.');
  return { email, passcode };
}
