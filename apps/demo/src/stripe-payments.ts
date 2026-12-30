// A checkout reserves one amount on one signed version. The private host
// logs bind the business and Stripe account to that session. Only a verified
// notification, checked against Stripe, can credit the agreement ledger.
import { createHash, randomBytes } from "node:crypto";
import type Stripe from "stripe";
import {
  billingLimits,
  LogConflict,
  nextLine,
  YesdocError,
  type DocState,
  type LogLine,
  type Store,
  type SigningService,
  type PaymentMethod,
} from "@yesdoc/core";
import { bookkeepingDay } from "./bookkeeping.ts";
import type { DocIndex } from "./docs.ts";
import { CheckoutNotCreated, type StripeGateway } from "./stripe-gateway.ts";
import type { CheckoutView } from "./views.ts";

type Merchant = { id: string; status: "setup" | "paused" | "ready" };
type Quote = { step: string; label: string; amount: number; currency: string; version: number; token: string };
type Attempt = Quote & {
  account: string;
  attempt: string;
  createdAt: number;
  session?: string;
  status: "creating" | "open" | "pending" | "closed" | "paid" | "review";
  reviewOf?: string;
};
type PaymentNotice = { docId: string; version: number; p: number; refund: boolean; label: string; amount: number; currency: string };
type Settings = {
  service: SigningService;
  docs: DocIndex;
  store: Store;
  gateway: StripeGateway;
  publicUrl: string;
  now: () => Date;
  notify: (event: PaymentNotice) => Promise<void>;
};
const hash = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const member = (owner: string) => "host:stripe:member:" + hash(owner);
const job = (doc: string) => "host:stripe:job:" + hash(doc);
const lookup = (attempt: string) => "host:stripe:attempt:" + hash(attempt);
const intentLookup = (account: string, intent: string) => "host:stripe:intent:" + hash(account, intent);
const value = (head: LogLine | undefined) => head?.data as Attempt | undefined;
const active = (a: Attempt) => a.status !== "closed" && a.status !== "paid";
const processorKey = (account: string, id: string) => hash("stripe-test", account, id);

export class CheckoutChanged extends Error {}

export function stripePayments(settings: Settings) {
  const { service, docs, store, gateway, publicUrl, now, notify } = settings;
  async function put(key: string, prior: LogLine | undefined, data: Record<string, unknown>) {
    const line = nextLine(key, prior, { kind: "stripe.sandbox", data, at: now() });
    await store.appendEvent(key, line, line.prev);
    return line;
  }
  async function merchant(owner: string) {
    return (await store.logHead(member(owner)))?.data as Merchant | undefined;
  }
  async function configure(owner: string, email: string, action: string, country: string) {
    const key = member(owner);
    const head = await store.logHead(key);
    let account = head?.data as Merchant | undefined;
    if (!account) {
      if (action !== "connect" || (country !== "CA" && country !== "US")) throw new CheckoutChanged();
      const id = await gateway.createAccount({ email, country, key: hash("create", publicUrl, owner, country) });
      account = { id, status: "setup" };
      await put(key, head, account);
    }
    if (action === "connect" && account.status === "setup") {
      const back = publicUrl + "/business/bookkeeping#stripe";
      return gateway.onboard(account.id, back, back);
    }
    if (action === "pause" && account.status === "ready") {
      await put(key, head, { id: account.id, status: "paused" });
    } else if ((action === "check" && account.status === "setup") || (action === "enable" && account.status === "paused")) {
      if (await gateway.ready(account.id)) await put(key, head, { id: account.id, status: action === "check" ? "paused" : "ready" });
      else if (account.status !== "setup") await put(key, head, { id: account.id, status: "setup" });
    } else throw new CheckoutChanged();
  }

  // Collect one currently due instalment. No automatic charges, early balance,
  // trust custody, uploaded forms, invoices or changing versions in this pilot.
  async function quote(state: DocState, account: string): Promise<Quote | undefined> {
    if (
      state.status !== "signed" ||
      !state.signed ||
      state.change ||
      state.invoicedCents ||
      state.stepPayments.some((p) => p.method === "trust")
    )
      return;
    const terms = await service.signedTerms(state);
    if (!terms?.due || terms.due.owedBackCents) return;
    const { frozen, due } = terms;
    if (frozen.form || !["CAD", "USD"].includes(frozen.currency) || !frozen.parts.some((p) => p.kind === "lines")) return;
    if (
      /\b(trust|escrow|brokerage|realtor|real estate|earnest money)\b/i.test(
        JSON.stringify([frozen.title, frozen.from.name, frozen.parts]),
      )
    )
      return;
    const step = due.steps.find((s) => s.leftCents && s.leftCents > 0);
    if (!step?.leftCents || !["today", "overdue"].includes(step.status)) return;
    const amount = step.leftCents;
    if (
      !Number.isSafeInteger(amount) ||
      amount < 50 ||
      amount > 99_999_999 ||
      amount > (billingLimits(state, frozen.totalCents).unbilledCents ?? 0)
    )
      return;
    return {
      step: step.id,
      label: step.text,
      version: state.signed.n,
      currency: frozen.currency,
      amount,
      token: hash(account, state.docId, state.signed.n, state.signed.fingerprint, state.payments, step.id, amount, frozen.currency),
    };
  }
  async function ownerOf(id: string) {
    const owner = await docs.ownerOf(id);
    return owner ? merchant(owner) : undefined;
  }
  async function offer(state: DocState, business = false): Promise<CheckoutView | undefined> {
    const account = await ownerOf(state.docId);
    if (!account) return;
    const last = value(await store.logHead(job(state.docId)));
    const hold = business && last?.status === "open" && last.session ? hash("close", last.attempt) : undefined;
    const next = account.status === "ready" ? await quote(state, account.id) : undefined;
    if (last && active(last)) {
      const review = last.status === "review" || (!!next && last.token !== next.token);
      if (review || !next || last.status === "pending")
        return { state: review ? "review" : "pending", step: last.step, amount: last.amount, label: last.label, token: "", hold };
    }
    if (next)
      return {
        state: "ready",
        step: next.step,
        amount: next.amount,
        label: next.label,
        token: next.token,
        reserved: !!last && active(last),
        hold,
      };
  }

  // Close only the specific checkout the contractor reviewed. A return from
  // the cancel URL alone cannot invalidate a link still open in another tab.
  async function close(docId: string, hold: string) {
    const key = job(docId);
    const head = await store.logHead(key);
    const current = value(head);
    if (
      current?.status !== "open" ||
      !current.session ||
      hash("close", current.attempt) !== hold ||
      (await ownerOf(docId))?.id !== current.account
    )
      throw new CheckoutChanged();
    const session = await gateway.session(current.account, current.session);
    if (session.id !== current.session || session.livemode !== false || session.payment_status !== "unpaid")
      throw new CheckoutChanged();
    if (session.status === "open") await gateway.expire(current.account, current.session);
    else if (session.status !== "expired") throw new CheckoutChanged();
    await put(key, head, { ...current, status: "closed" });
  }

  async function blocked(docId: string, step: string) {
    const last = value(await store.logHead(job(docId)));
    return !!last && active(last) && last.step === step;
  }

  // A provider response can predate a new receipt, a pause or a business
  // closing the checkout. Recheck the reservation last, after reading terms.
  async function checkRedirect(docId: string, account: string, token: string, opened: LogLine | undefined) {
    await store.logHead(docId, { fresh: true });
    const next = await quote(await service.state(docId), account);
    const merchant = await ownerOf(docId);
    if (!opened || next?.token !== token || merchant?.id !== account || merchant.status !== "ready" ||
        (await store.logHead(job(docId), { fresh: true }))?.hash !== opened.hash)
      throw new CheckoutChanged();
  }

  async function open(docId: string, token: string): Promise<string> {
    const account = await ownerOf(docId);
    if (account?.status !== "ready") throw new CheckoutChanged();
    const key = job(docId);
    let head = await store.logHead(key);
    let current = value(head);
    const next = await quote(await service.state(docId), account.id);
    if (!next || token !== next.token) throw new CheckoutChanged();
    const fresh = !current || !active(current);
    if (!current || !active(current)) {
      current = {
        ...next,
        status: "creating",
        account: account.id,
        attempt: randomBytes(24).toString("hex"),
        createdAt: Math.floor(now().getTime() / 1000),
      };
      head = await put(key, head, current);
    }
    if (current.token !== token || current.account !== account.id) throw new CheckoutChanged();
    if (current.status === "open" && current.session) {
      const session = await gateway.session(account.id, current.session);
      if (
        session.id !== current.session ||
        session.livemode !== false ||
        session.mode !== "payment" ||
        session.metadata?.yesdoc_attempt !== current.attempt ||
        session.currency !== current.currency.toLowerCase() ||
        session.amount_total !== current.amount
      ) {
        await put(key, head, { ...current, status: "review" });
        throw new CheckoutChanged();
      }
      if (session.status === "expired") await put(key, head, { ...current, status: "closed" });
      if (session.status === "complete") await put(key, head, { ...current, status: "pending" });
      if (
        session.status !== "open" ||
        session.payment_status !== "unpaid" ||
        !session.url ||
        new URL(session.url).origin !== "https://checkout.stripe.com"
      )
        throw new CheckoutChanged();
      await checkRedirect(docId, account.id, token, head);
      return session.url;
    }
    if (current.status !== "creating") throw new CheckoutChanged();
    const { attempt, createdAt, amount, currency } = current;
    if (now().getTime() / 1000 - createdAt >= 1800) {
      await put(key, head, { ...current, status: "review" });
      throw new CheckoutChanged();
    }
    // The index precedes the Stripe call. If the response is lost, retry
    // identical parameters with the same Stripe idempotency key.
    const prior = await store.logHead(lookup(attempt));
    if (!prior) await put(lookup(attempt), undefined, { docId });
    else if (prior.data.docId !== docId) throw new CheckoutChanged();
    // No second caller may release the reservation if the first call timed out.
    if (!fresh && now().getTime() / 1000 - createdAt < 30) throw new CheckoutChanged();
    const ref = "?ref=" + token.slice(0, 24);
    let session;
    try {
      session = await gateway.checkout({
        account: account.id,
        attempt,
        createdAt,
        amount,
        currency,
        returnUrl: publicUrl + "/payment/return" + ref,
        cancelUrl: publicUrl + "/payment/cancel" + ref,
      });
    } catch (error) {
      if (fresh && error instanceof CheckoutNotCreated && now().getTime() / 1000 - createdAt < 30)
        await put(key, head, { ...current, status: "closed" });
      throw error;
    }
    const opened = await put(key, head, { ...current, status: "open", session: session.id });
    await checkRedirect(docId, account.id, token, opened);
    return session.url;
  }

  // Ignore all activity outside this installation. The merchant can edit
  // metadata, so it locates a private reservation but never authorizes credit.
  async function handle(event: Stripe.Event) {
    const account = event.account;
    if (!account || event.livemode !== false) return;
    const kind = event.type;
    let attempt: string | undefined;
    let sessionId: string | undefined;
    let refund: Stripe.Refund | undefined;
    let disputed: string | undefined;
    let boundIntent: string | undefined;
    async function attemptFor(id: string) {
      const saved = (await store.logHead(intentLookup(account!, id)))?.data.attempt;
      if (typeof saved === "string") {
        boundIntent = id;
        return saved;
      }
    }
    if (
      kind === "checkout.session.completed" ||
      kind === "checkout.session.async_payment_succeeded" ||
      kind === "checkout.session.async_payment_failed" ||
      kind === "checkout.session.expired"
    ) {
      attempt = event.data.object.metadata?.yesdoc_attempt;
      sessionId = event.data.object.id;
    } else if (kind === "refund.created" || kind === "refund.updated" || kind === "refund.failed") {
      if (!event.data.object.payment_intent) return;
      refund = await gateway.refund(account, event.data.object.id);
      if (!refund.payment_intent || typeof refund.payment_intent === "string") return;
      attempt = (await attemptFor(refund.payment_intent.id)) ?? refund.payment_intent.metadata.yesdoc_attempt;
    } else if (kind === "charge.dispute.created") {
      const ref = event.data.object.payment_intent;
      if (!ref) return;
      disputed = typeof ref === "string" ? ref : ref.id;
      attempt = (await attemptFor(disputed)) ?? (await gateway.intent(account, disputed)).metadata.yesdoc_attempt;
    } else return;
    if (!attempt || !/^[a-f0-9]{48}$/.test(attempt)) return;
    const docId = (await store.logHead(lookup(attempt)))?.data.docId;
    if (typeof docId !== "string") return;
    const key = job(docId);
    const records = await store.readLog(key);
    const a = value(records.findLast((line) => line.data.attempt === attempt));
    if (!a || a.account !== account || (await ownerOf(docId))?.id !== account) return;
    if (!a.session) throw Error("Checkout binding pending");
    if (sessionId && sessionId !== a.session) return;
    const session = await gateway.session(account, a.session);
    async function update(status: Attempt["status"]) {
      const head = await store.logHead(key, { fresh: true });
      const latest = value(head);
      if (!latest || latest.status === "review" || latest.status === status) return;
      if (status !== "review" && (latest.attempt !== attempt || !active(latest))) return;
      await put(key, head, { ...latest, status, ...(status === "review" ? { reviewOf: attempt } : {}) });
    }
    if (
      session.id !== a.session ||
      session.livemode !== false ||
      session.mode !== "payment" ||
      (!boundIntent && session.metadata?.yesdoc_attempt !== attempt) ||
      session.currency !== a.currency.toLowerCase() ||
      session.amount_total !== a.amount
    )
      return update("review");
    if (session.status === "expired") return update("closed");
    if (session.status !== "complete") return;
    if (session.payment_status !== "paid") {
      if (refund || disputed) throw Error("Waiting for payment confirmation");
      return update(kind === "checkout.session.async_payment_failed" ? "closed" : "pending");
    }
    const pi = session.payment_intent;
    if (
      !pi ||
      typeof pi === "string" ||
      pi.status !== "succeeded" ||
      pi.livemode !== false ||
      pi.amount !== a.amount ||
      pi.amount_received !== a.amount ||
      pi.currency !== session.currency ||
      (boundIntent ? pi.id !== boundIntent : pi.metadata?.yesdoc_attempt !== attempt)
    )
      return update("review");
    const charge = pi.latest_charge;
    if (
      !charge ||
      typeof charge === "string" ||
      !charge.paid ||
      !charge.captured ||
      charge.livemode !== false ||
      charge.currency !== pi.currency ||
      charge.amount_captured !== a.amount
    )
      return update("review");
    if (disputed) return disputed === pi.id ? update("review") : undefined;
    if (charge.disputed) return update("review");
    if (refund) {
      const intent = refund.payment_intent;
      if (!intent || typeof intent === "string" || intent.id !== pi.id || refund.charge !== charge.id) return;
      if (refund.status === "failed" || refund.status === "canceled") return update("review");
      if (refund.status !== "succeeded") return;
      if (refund.currency !== pi.currency || !Number.isSafeInteger(refund.amount) || refund.amount <= 0 || refund.amount > a.amount)
        return update("review");
    }
    const method: PaymentMethod =
      ({ card: "card", acss_debit: "pad", us_bank_account: "ach" } as Record<string, PaymentMethod>)[
        charge.payment_method_details?.type ?? ""
      ] ?? "other";
    const paymentKey = processorKey(account, pi.id);
    // Once verified, retain the immutable account + PaymentIntent association.
    // Matching refunds must survive edits to Stripe's user-editable metadata.
    const binding = intentLookup(account, pi.id);
    const saved = await store.logHead(binding);
    if (!saved) {
      try {
        await put(binding, undefined, { attempt });
      } catch (error) {
        if (!(error instanceof LogConflict)) throw error;
        if ((await store.logHead(binding))?.data.attempt !== attempt) return update("review");
      }
    } else if (saved.data.attempt !== attempt) return update("review");
    const note = "Stripe test mode. No real money moved.";
    // The payment digest is committed on the very same line as the sealed
    // receipt. A retry after a lost response can never apply it a second time.
    const post = async (key: string, amount: number, created: number, returning: boolean) => {
      for (let i = 0; i < 4; i++) {
        const state = await service.state(docId);
        const lines = await store.readLog(state.docId);
        if (lines.some((line) => line.data.processorKey === key)) return true;
        const latest = value(await store.logHead(job(state.docId), { fresh: true }));
        if (
          !returning &&
          (latest?.status === "review" ||
            latest?.attempt !== attempt ||
            !active(latest) ||
            (await quote(state, account))?.token !== a.token)
        )
          return false;
        const paidOn = bookkeepingDay(new Date(created * 1000));
        let p: number;
        try {
          const input = { amountCents: amount, method, paidOn, note, source: "stripe" as const, processorKey: key };
          const done = returning
            ? await service.refundStep(state.docId, a.step, { ...input, processorPaymentKey: paymentKey }, state.head.hash)
            : await service.payStep(state.docId, a.step, input, state.head.hash);
          p = done.p;
        } catch (e) {
          if (e instanceof LogConflict) continue;
          if (e instanceof YesdocError && e.code === "duplicate_processor") return true;
          if (e instanceof YesdocError) return false;
          throw e;
        }
        await notify({ docId: state.docId, version: a.version, p, refund: returning, label: a.label, amount, currency: a.currency });
        return true;
      }
      throw Error("Agreement changing during settlement");
    };
    // Stripe can deliver a refund first. Verify and record the original charge
    // before applying the individual refund, even after an app restart.
    if (
      !(await post(paymentKey, a.amount, charge.created, false)) ||
      (refund && !(await post(processorKey(account, refund.id), refund.amount, refund.created, true)))
    )
      return update("review");
    await update("paid");
  }
  return { configure, status: async (owner: string) => (await merchant(owner))?.status ?? "off", offer, blocked, open, close, handle };
}
