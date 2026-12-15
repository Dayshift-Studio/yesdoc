// Run from the repo root with node --no-warnings apps/demo/stripe-rehearsal.ts.
// Start a connected-account test webhook listener first. Its signing secret
// and the Stripe test key are the only settings this disposable host reads.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { SigningService, SqliteStore } from "@yesdoc/core";
import { createSelfSignedSealIdentity } from "../../packages/core/src/seal/pdf-seal.ts";
import { createApp } from "./src/app.ts";
import { bookkeepingDay } from "./src/bookkeeping.ts";
import { sqliteDocIndex } from "./src/docs.ts";
import { stripeGateway, type StripeGateway } from "./src/stripe-gateway.ts";

export async function startRehearsal(stripe: StripeGateway, port: 8181 | 0 = 8181) {
  const businessKey = randomBytes(18).toString("base64url");
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
  const sealedBy = "YesDoc local rehearsal only";
  const identity = createSelfSignedSealIdentity({ commonName: sealedBy, privateKeyPem: privateKey, publicKeyPem: publicKey });
  const store = new SqliteStore(":memory:");
  const docs = sqliteDocIndex(store.db);
  const server = createServer();
  server.once("close", () => store.close());
  try {
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    const publicUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const service = new SigningService({
      store, sealedBy, demo: true, sealKey: { identity: async () => identity }, verifyUrl: publicUrl + "/check",
    });
    const now = new Date();
    const { docId } = await service.create({
      yesdoc: 1, title: "Garage painting", date: bookkeepingDay(now), currency: "CAD",
      from: { name: "West End Painting" }, to: { name: "Lee Martin" },
      signers: [{ id: "client", name: "Lee Martin", email: "lee@example.test" }],
      tax: { bps: 500, label: "GST", number: "000000000 RT0001" },
      parts: [
        { kind: "notice", id: "test", text: "Fictional job. No work or payment is due." },
        { kind: "lines", id: "work", items: [{ id: "paint", text: "Prepare and paint the garage walls", qty: 1, unitCents: 100000 }] },
        { kind: "schedule", id: "payments", title: "Payments", steps: [
          { id: "deposit", text: "Deposit", percent: 2500, due: { afterSigning: 0 } },
          { id: "balance", text: "Balance", rest: true, due: { afterSigning: 14 } },
        ] },
      ],
    });
    await docs.add(docId, now.toISOString());
    server.on("request", createApp({ service, store, docs, businessKey, stripe, publicUrl, sealedBy, demo: true }));
    return { server, publicUrl, businessKey, docId };
  } catch (error) {
    server.close();
    throw error;
  }
}

if (import.meta.main) {
  const { YESDOC_STRIPE_KEY, YESDOC_STRIPE_WEBHOOK_SECRET } = process.env;
  if (!YESDOC_STRIPE_KEY || !YESDOC_STRIPE_WEBHOOK_SECRET)
    throw Error("Set YESDOC_STRIPE_KEY and YESDOC_STRIPE_WEBHOOK_SECRET for the same Stripe test environment.");
  const stripe = stripeGateway(YESDOC_STRIPE_KEY, YESDOC_STRIPE_WEBHOOK_SECRET);
  const { publicUrl, businessKey, docId } = await startRehearsal(stripe);
  console.log([
    "YesDoc test mode. No email or real payments. Stopping clears all local records.",
    "Forward Stripe test events for connected accounts to " + publicUrl + "/api/stripe/webhook",
    "1. Business  " + publicUrl + "/business/bookkeeping#stripe",
    "   Temporary local sign-in key  " + businessKey,
    "   Connect Stripe, complete test setup, check status and enable test checkout.",
    "2. Client  " + publicUrl + "/d/" + docId,
    "   Sign as Lee Martin using the on-screen code. Try the CAD $262.50 deposit.",
    "3. Business records  " + publicUrl + "/business/d/" + docId,
  ].join("\n"));
}
