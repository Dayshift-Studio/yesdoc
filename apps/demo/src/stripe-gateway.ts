import { createHash } from "node:crypto";
import Stripe from "stripe";

// The business accepting payment is the Stripe merchant. Checkout and every
// lookup of its payment records run in that same connected account.
type Checkout = {
  account: string;
  attempt: string;
  /** Epoch seconds from the saved attempt, never the current retry time. */
  createdAt: number;
  amount: number;
  currency: string;
  returnUrl: string;
  cancelUrl: string;
};

export type StripeGateway = {
  createAccount(input: { email: string; country: "CA" | "US"; key: string }): Promise<string>;
  onboard(account: string, returnUrl: string, refreshUrl: string): Promise<string>;
  ready(account: string): Promise<boolean>;
  checkout(input: Checkout): Promise<{ id: string; url: string }>;
  session(account: string, id: string): Promise<Stripe.Checkout.Session>;
  expire(account: string, id: string): Promise<void>;
  refund(account: string, id: string): Promise<Stripe.Refund>;
  intent(account: string, id: string): Promise<Stripe.PaymentIntent>;
  verify(raw: Buffer, signature: string): Stripe.Event;
};

/** This call created no session. A previous or concurrent call for the same
 * attempt may still have succeeded, so this cannot clear a retry's uncertainty. */
export class CheckoutNotCreated extends Error {}

const invalidParameters = new Set([
  "parameter_missing",
  "parameter_unknown",
  "parameter_invalid_empty",
  "parameter_invalid_integer",
  "parameter_invalid_string_blank",
  "parameter_invalid_string_empty",
  "amount_too_large",
  "amount_too_small",
]);

function accountId(value: string) {
  if (!/^acct_[a-zA-Z0-9]+$/.test(value)) throw Error("A connected Stripe account is required.");
  return value;
}

function sandbox(value: { livemode: boolean }) {
  if (value.livemode !== false) throw Error("Expected a Stripe sandbox response.");
}

function hosted(url: string | null, ...domains: string[]) {
  if (!url) throw Error("Stripe returned no hosted link.");
  const parsed = new URL(url);
  if (!domains.some((domain) => parsed.origin === "https://" + domain) || parsed.username || parsed.password)
    throw Error("Unexpected Stripe link.");
  return url;
}

function returns(first: string, second: string) {
  const a = new URL(first),
    b = new URL(second);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(a.hostname);
  if (
    a.origin !== b.origin ||
    a.username ||
    a.password ||
    b.username ||
    b.password ||
    (a.protocol !== "https:" && !(local && a.protocol === "http:")) ||
    /(^|\.)yesdoc\.(app|dev)\.?$/i.test(a.hostname)
  )
    throw Error("Use a local or preview origin for sandbox payments.");
}

// Checkout retries with the same attempt must have exactly the same parameters.
// Derive the identifier suffix from the random, non-sensitive attempt key.
function identifier(attempt: string) {
  const bytes = createHash("sha256").update(attempt).digest().subarray(0, 8);
  return "yesdoc_" + Array.from(bytes, (byte) => String.fromCharCode(97 + (byte % 26))).join("");
}

export function stripeGateway(key: string, webhookSecret: string, transport?: typeof fetch): StripeGateway {
  if (!/^(rk|sk|rkcs)_test_[A-Za-z0-9_]+$/.test(key) || !/^whsec_[A-Za-z0-9_]+$/.test(webhookSecret))
    throw Error("A Stripe test key and a sandbox webhook signing secret are required.");
  const stripe = new Stripe(key, {
    apiVersion: "2026-11-18.endive",
    timeout: 10000,
    maxNetworkRetries: 1,
    ...(transport ? { httpClient: Stripe.createFetchHttpClient(transport) } : {}),
  });

  async function ready(account: string) {
    const found = await stripe.v2.core.accounts.retrieve(accountId(account), { include: ["configuration.merchant", "defaults"] });
    sandbox(found);
    const merchant = found.configuration?.merchant;
    const terms = found.defaults?.responsibilities;
    return (
      found.id === account &&
      !found.closed &&
      found.dashboard === "full" &&
      terms?.fees_collector === "stripe" &&
      terms.losses_collector === "stripe" &&
      merchant?.applied === true &&
      merchant.capabilities?.card_payments?.status === "active"
    );
  }

  return {
    async createAccount({ email, country, key }) {
      if (!key || !["CA", "US"].includes(country)) throw Error("Invalid merchant setup.");
      const created = await stripe.v2.core.accounts.create(
        {
          contact_email: email,
          dashboard: "full",
          identity: { country: country.toLowerCase() },
          configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
          defaults: {
            currency: country === "CA" ? "cad" : "usd",
            responsibilities: { fees_collector: "stripe", losses_collector: "stripe" },
          },
        },
        { idempotencyKey: key },
      );
      sandbox(created);
      return accountId(created.id);
    },
    async onboard(account, returnUrl, refreshUrl) {
      returns(returnUrl, refreshUrl);
      const link = await stripe.v2.core.accountLinks.create({
        account: accountId(account),
        use_case: { type: "account_onboarding", account_onboarding: { return_url: returnUrl, refresh_url: refreshUrl } },
      });
      sandbox(link);
      if (link.account !== account) throw Error("Unexpected Stripe merchant.");
      return hosted(link.url, "accounts.stripe.com", "connect.stripe.com");
    },
    ready,
    async checkout({ account, attempt, createdAt, amount, currency, returnUrl, cancelUrl }) {
      try {
        returns(returnUrl, cancelUrl);
        if (
          !Number.isSafeInteger(amount) ||
          amount < 50 ||
          amount > 99999999 ||
          !/^(cad|usd)$/i.test(currency) ||
          !Number.isSafeInteger(createdAt) ||
          !/^[a-zA-Z0-9_-]{16,200}$/.test(attempt)
        )
          throw Error("Invalid checkout details.");
        if (!(await ready(account))) throw Error("Stripe merchant is not ready for payment.");
      } catch {
        throw new CheckoutNotCreated("Could not verify the checkout details and merchant.");
      }
      const metadata = { yesdoc_attempt: attempt };
      const session = await stripe.checkout.sessions
        .create(
          {
            mode: "payment",
            adaptive_pricing: { enabled: false },
            expires_at: createdAt + 3600,
            integration_identifier: identifier(attempt),
            metadata,
            payment_intent_data: { metadata },
            line_items: [
              {
                quantity: 1,
                price_data: {
                  currency: currency.toLowerCase(),
                  unit_amount: amount,
                  product_data: { name: "Signed agreement payment" },
                },
              },
            ],
            success_url: returnUrl,
            cancel_url: cancelUrl,
          },
          { stripeAccount: account, idempotencyKey: attempt, maxNetworkRetries: 0 },
        )
        .catch((error: unknown) => {
          // Stripe validates these before executing the API request. In every
          // other case preserve the attempt for reconciliation or a safe retry.
          if (
            error instanceof Stripe.errors.StripeInvalidRequestError &&
            error.statusCode === 400 &&
            error.code &&
            invalidParameters.has(error.code)
          )
            throw new CheckoutNotCreated("Stripe rejected the checkout parameters.");
          throw error;
        });
      sandbox(session);
      if (
        !session.id.startsWith("cs_test_") ||
        session.status !== "open" ||
        session.payment_status !== "unpaid" ||
        session.mode !== "payment" ||
        session.metadata?.yesdoc_attempt !== attempt ||
        session.amount_total !== amount ||
        session.currency !== currency.toLowerCase()
      )
        throw Error("Checkout does not match the signed payment.");
      return { id: session.id, url: hosted(session.url, "checkout.stripe.com") };
    },
    async session(account, id) {
      const result = await stripe.checkout.sessions.retrieve(
        id,
        { expand: ["payment_intent.latest_charge"] },
        { stripeAccount: accountId(account) },
      );
      sandbox(result);
      if (result.id !== id) throw Error("Unexpected Checkout session.");
      return result;
    },
    async expire(account, id) {
      if (!/^cs_test_[A-Za-z0-9]+$/.test(id)) throw Error("Expected a test checkout.");
      const result = await stripe.checkout.sessions.expire(
        id,
        {},
        {
          stripeAccount: accountId(account),
          idempotencyKey: "close_" + id,
        },
      );
      sandbox(result);
      if (result.id !== id || result.status !== "expired" || result.payment_status !== "unpaid")
        throw Error("Unconfirmed checkout closure.");
    },
    async intent(account, id) {
      const result = await stripe.paymentIntents.retrieve(id, { expand: ["latest_charge"] }, { stripeAccount: accountId(account) });
      sandbox(result);
      if (result.id !== id) throw Error("Unexpected payment.");
      return result;
    },
    async refund(account, id) {
      const result = await stripe.refunds.retrieve(id, { expand: ["payment_intent"] }, { stripeAccount: accountId(account) });
      // A refund itself has no livemode field. Check its expanded payment.
      if (result.id !== id || !result.payment_intent || typeof result.payment_intent === "string") throw Error("Unverified refund.");
      sandbox(result.payment_intent);
      return result;
    },
    verify(raw, signature) {
      try {
        const event = stripe.webhooks.constructEvent(raw, signature, webhookSecret);
        // The SDK rejects old signatures. Bound future clock skew as well.
        const timestamps = signature
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s.startsWith("t="));
        const signedAt = Number(timestamps[0]?.slice(2));
        if (timestamps.length !== 1 || !Number.isSafeInteger(signedAt) || signedAt > Math.floor(Date.now() / 1000) + 300)
          throw Error("Unexpected timestamp.");
        sandbox(event);
        return event;
      } catch {
        // Verification errors from the SDK can contain the payload and headers.
        throw Error("Invalid Stripe sandbox webhook.");
      }
    },
  };
}
