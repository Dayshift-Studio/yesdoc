import { createHash } from "node:crypto";
import { dayIn, LogConflict, nextLine, type Store } from "@yesdoc/core";
import { html } from "./html.ts";

type Defaults = { business: string; tax: string; tax_label: string; tax_number: string };
type Profile = { revision: number; saved?: Defaults };

function register(owner: string) {
  // This namespace cannot be opened through an agreement URL.
  return "host:bookkeeping:" + createHash("sha256").update(owner).digest("hex");
}

export async function taxProfile(store: Store, owner: string): Promise<Profile> {
  const head = await store.logHead(register(owner));
  return { revision: head?.seq ?? 0, saved: head?.data.defaults as Defaults | undefined };
}

export async function saveProfile(store: Store, owner: string, form: URLSearchParams, at: Date): Promise<{ status: number; error: string; values?: Defaults } | undefined> {
  const key = register(owner);
  const head = await store.logHead(key);
  const stale = { status: 409, error: "Settings changed in another tab. Check the latest details and try again." };
  if (form.get("revision") !== String(head?.seq ?? 0)) return stale;
  const get = (field: string) => form.get(field)?.trim() ?? "";
  const defaults = { business: get("business"), tax: get("tax"), tax_label: get("tax_label"), tax_number: get("tax_number") };
  const clear = get("clear") === "1";
  if (!clear && (!defaults.business || defaults.business.length > 120 || !defaults.tax_label || defaults.tax_label.length > 32 ||
      !/^\d{1,2}(?:\.\d{1,4})?$/.test(defaults.tax) || !defaults.tax_number || defaults.tax_number.length > 40 ||
      Object.values(defaults).some(s => /[\u0000-\u001f\u007f]/.test(s)))) {
    return { status: 400, error: "Enter your business name, tax name, percentage (such as 5 or 9.75) and registration number.", values: defaults };
  }
  const line = nextLine(key, head, { at, kind: clear ? "tax.cleared" : "tax.saved", data: clear ? {} : { defaults } });
  try {
    await store.appendEvent(key, line, line.prev);
  } catch (e) {
    if (e instanceof LogConflict) return stale;
    throw e;
  }
  return undefined;
}

/** Where the books are kept, and where an agreement's days are counted unless it or the install says otherwise. */
export const localZone = "America/Edmonton";
export const bookkeepingDay = (at: Date) => dayIn(at, localZone);

type StripeSetup = "off" | "setup" | "ready" | "paused";

function stripePanel(status: StripeSetup) {
  const description = {
    off: "Connect a test account to try deposits and balances on signed jobs.",
    setup: "Finish setup in Stripe, then check your connection here.",
    ready: "Test checkout is on. Stripe confirmations update the agreement automatically.",
    paused: "Test checkout is paused. New payments through Stripe are unavailable.",
  }[status];
  return html`<section class="card books" id="stripe">
    <h2>Stripe payments</h2>
    <p><strong>Test mode</strong> · No real money moves. ${description}</p>
    <p class="hint">Applies to eligible signed payment schedules for this business. Trust deposits and brokerage payments are excluded. Use fictional jobs and test data only.</p>
    <form class="actions" method="post" action="/business/stripe">
      ${status === "off" ? html`
        <label class="field"><span>Business country</span><select name="country" required>
          <option value="CA">Canada</option><option value="US">United States</option>
        </select></label>
        <button name="action" value="connect">Connect Stripe</button>`
        : status === "setup" ? html`<button name="action" value="connect">Continue setup</button>
          <button class="quiet" name="action" value="check">Check status</button>`
        : status === "ready" ? html`<button class="quiet" name="action" value="pause">Pause test checkout</button>`
        : html`<button name="action" value="enable">Enable test checkout</button>`}
    </form>
  </section>`;
}

export function booksPage(profile: Profile, now: Date, message?: string, error?: string, values = profile.saved, stripe?: StripeSetup) {
  const month = bookkeepingDay(now).slice(0, 7);
  return html`<header><h1>Bookkeeping</h1></header>
    <section class="card books">
      <h2>Monthly activity</h2>
      <p>Download invoices, voids, payments and refunds across your jobs. ${stripe ? "Manual payments and refunds" : "Scheduled payments and refunds"} use the payment date you entered. Other activity uses Edmonton time.</p>
      <form class="actions" method="get" action="/business/bookkeeping/activity.csv" data-activity>
        <label class="field"><span>Month</span><input required name="month" type="month" pattern="[0-9]{4}-[0-9]{2}" placeholder="YYYY-MM" value="${month}"></label>
        <button>Download CSV</button>
        <button type="button" class="quiet" hidden>Cancel</button>
      </form>
      <output class="hint" data-export-status></output>
      <p class="hint">For the signed PDFs, change orders and receipts, open a <a href="/business?show=signed">signed agreement</a> and choose Download job records.</p>
    </section>
    ${stripe ? stripePanel(stripe) : ""}
    <section class="card books" id="tax">
      <h2>Tax registration</h2>
      <p>Prefill a <a href="/business/trades">trade quote</a> or the <a href="/business/new?form=1">proposal form</a> with your business details. Check them before sending. Your client will see the registration number.</p>
      ${message ? html`<p role="status" class="notice">${message}</p>` : ""}
      ${error ? html`<p role="alert" class="notice error">${error}</p>` : ""}
      <form action="/business/bookkeeping" method="post">
        <input type="hidden" name="revision" value="${profile.revision}">
        <label class="field"><span>Business name</span><input required name="business" autocomplete="organization" maxlength="120" value="${values?.business ?? ""}"></label>
        <div class="grid">
          <label class="field"><span>Tax name</span><input required name="tax_label" maxlength="32" placeholder="GST" value="${values?.tax_label ?? ""}"></label>
          <label class="field"><span>Rate (%)</span><input required name="tax" maxlength="7" inputmode="decimal" placeholder="5" value="${values?.tax ?? ""}"></label>
        </div>
        <label class="field"><span>Registration number</span><input required name="tax_number" maxlength="40" value="${values?.tax_number ?? ""}"></label>
        <p class="hint">Only new quotes use these defaults. Existing agreements, receipts and uploaded PDFs stay as they are.</p>
        <div class="actions"><button>Save details</button>${profile.saved ? html`<button class="quiet" name="clear" value="1" formnovalidate>Clear defaults</button>` : ""}</div>
      </form>
    </section>`;
}
