// Reads a business's look off its website as a browser draws it: the logo in
// its header (a picture, an inline SVG, or a name set in type), the colour of
// the page, of its dark bands and of its main button, and the face, weight and
// tracking of its headings. Metadata (og:image, JSON-LD) goes stale when a site
// is redone; what is drawn does not, so this reads only what is drawn.
//
// `readPage` runs inside the page, in a real browser. It must stay one
// self-contained function: it is sent to the browser as its source text.

import { type Brand, luminance, parseColor, typefaceOf } from "@yesdoc/core";

import { assertPublicHost, fetchable, get, googleFont, type HostLookup, keepImage, PullError, type Pulled, pullWebsite } from "./brand-pull.ts";
import { type Reading, readPage } from "./brand-read-page.ts";

export type { Reading };
export { readPage };

// --- On the server -----------------------------------------------------------


type Put = (bytes: Uint8Array) => Promise<string>;
/** Opens a site in a real browser and gives back what `readPage` read there. */
export type SiteReader = (url: URL) => Promise<Reading>;

/** A brand from what a browser read: the logo as drawn, the site's own colours, faces and corners. */
export async function brandFromReading(reading: Reading, o: { fetch: typeof fetch; put: Put; timeoutMs?: number }): Promise<Pulled> {
  const signal = AbortSignal.timeout(o.timeoutMs ?? 8000);
  const found: string[] = [];
  const brand: Partial<Brand> = { name: reading.name, source: { kind: "website", ref: reading.url }, paper: reading.page, ink: reading.ink };
  if (reading.accent) [brand.accent] = [reading.accent, found.push("colour")];
  if (reading.stage) brand.stage = reading.stage;
  if (reading.radius !== undefined) brand.radius = reading.radius;
  const display = reading.display ?? (reading.logo?.kind === "text" ? { family: reading.logo.family, weight: 700, tracking: 0 } : undefined);
  if (display) {
    brand.type = typefaceOf(display.family) ?? "sans";
    brand.font = { family: display.family, weight: display.weight, tracking: display.tracking };
    // Openly licensed faces are carried along; any other is named, and the closest kind stands in.
    const blob = await googleFont(o.fetch, o.put, display.family, signal).catch(() => undefined);
    if (blob) brand.font.blob = blob;
    found.push("type");
  }
  const logo = reading.logo;
  if (logo?.kind === "text") {
    brand.wordmark = { parts: logo.parts, tracking: logo.tracking, w: logo.w, h: logo.h };
    found.push("logo");
  } else if (logo) {
    const bytes =
      logo.kind === "svg"
        ? new TextEncoder().encode(logo.markup)
        : fetchable(logo.src)
          ? (await get(o.fetch, logo.src, 600_000, "image/svg+xml,image/png,image/webp,image/*", signal).catch(() => undefined))?.bytes
          : undefined;
    const kept = bytes && (await keepImage(o.put, bytes));
    if (kept) {
      const { pale, ...image } = kept;
      brand.logo = image;
      brand.choices = { logos: [image] };
      // A light logo made for a dark header sits on the site's dark colour.
      if (pale) [brand.letterhead, brand.band] = ["band", reading.stage ?? (reading.accent && luminance(reading.accent) < 0.2 ? reading.accent : "#111111")];
      found.push("logo");
    }
  }
  if (reading.icon && fetchable(reading.icon)) {
    const got = await get(o.fetch, reading.icon, 300_000, "image/png,image/*", signal).catch(() => undefined);
    const kept = got && (await keepImage(o.put, got.bytes));
    if (kept && kept.type !== "image/svg+xml") brand.icon = { blob: kept.blob, type: kept.type, w: kept.w, h: kept.h };
  }
  const colors = [reading.accent, reading.stage, reading.ink, reading.muted].map((one) => parseColor(one)).filter((one): one is string => Boolean(one));
  brand.choices = { ...brand.choices, colors: [...new Set(colors)] };
  return { brand, found };
}

/**
 * A browser reached over the Chrome DevTools Protocol: a hosted one, or one on
 * this machine started with --remote-debugging-port. `endpoint` is its
 * browser-level WebSocket address. Each read opens a fresh tab and closes it.
 */
export function cdpReader(raw: string, o: { timeoutMs?: number; /** Resolves the site's name; tests pass their own. */ lookup?: HostLookup } = {}): SiteReader {
  const endpoint = browserEndpoint(raw);
  return async (url) => {
    if (!fetchable(url.href)) throw new PullError("That address isn't a public website YesDoc can open.");
    await assertPublicHost(url.hostname, o.lookup);
    if (!endpoint) throw new PullError(`YESDOC_BROWSER_WS isn't a browser address (${shapeOf(raw)}). Set it to wss://production-sfo.browserless.io?token=YOUR_TOKEN, or to the token alone.`);
    const ws = new WebSocket(endpoint);
    let next = 0;
    const waiting = new Map<number, { done: (value: any) => void; fail: (error: Error) => void }>();
    const events: ((message: any) => void)[] = [];
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id && waiting.has(message.id)) {
        const one = waiting.get(message.id)!;
        waiting.delete(message.id);
        if (message.error) one.fail(new Error(message.error.message));
        else one.done(message.result);
      } else for (const listen of events) listen(message);
    });
    // A connection that closes (or the time running out) ends every call still waiting.
    ws.addEventListener("close", (event) => {
      for (const [id, one] of waiting) {
        waiting.delete(id);
        one.fail(new PullError(`The browser that reads websites closed the connection (${event.code}${event.reason ? ` ${event.reason}` : ""}) before it finished.`));
      }
    });
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<any>((done, fail) => {
        const id = (next += 1);
        waiting.set(id, { done, fail });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    const timer = setTimeout(() => ws.close(), o.timeoutMs ?? 20_000);
    try {
      await new Promise<void>((done, fail) => {
        ws.addEventListener("open", () => done(), { once: true });
        ws.addEventListener("error", (event) => fail(new PullError(`The browser that reads websites isn't answering (${(event as { message?: string }).message ?? "no connection"}). Try again in a minute.`)), { once: true });
        ws.addEventListener("close", (event) => fail(new PullError(`The browser that reads websites closed the connection (${event.code}${event.reason ? ` ${event.reason}` : ""}).`)), { once: true });
      });
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      await send("Page.enable", {}, sessionId);
      await send("Emulation.setDeviceMetricsOverride", { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
      const loaded = new Promise<void>((done) => events.push((m) => m.sessionId === sessionId && m.method === "Page.loadEventFired" && done()));
      const went = await send("Page.navigate", { url: url.href }, sessionId);
      if (went?.errorText) throw new PullError(`YesDoc couldn't open ${url.hostname}. Check the address.`);
      await Promise.race([loaded, new Promise((done) => setTimeout(done, 12_000))]);
      // Fonts and late styles settle; a cookie banner is left as it is.
      await send("Runtime.evaluate", { expression: "document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 600)))", awaitPromise: true }, sessionId);
      const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: `(${readPage.toString()})()`, returnByValue: true }, sessionId);
      await send("Target.closeTarget", { targetId }).catch(() => undefined);
      if (exceptionDetails || !result?.value) throw new PullError("YesDoc couldn't read that website's look.");
      return result.value as Reading;
    } finally {
      clearTimeout(timer);
      ws.close();
    }
  };
}

/**
 * The browser's address as people paste it: the full wss:// address, the
 * https:// one a dashboard shows, the setting's whole line, quoted, or a
 * Browserless token alone. Undefined when it is none of these.
 */
export function browserEndpoint(raw: string): string | undefined {
  let value = raw.trim().replace(/^[A-Z_]+\s*=\s*/, "").replace(/^(["'`])(.*)\1$/, "$2").trim();
  if (!value) return undefined;
  // A token alone: Browserless's own address, in its US region.
  if (/^[A-Za-z0-9_-]{16,}$/.test(value)) value = `wss://production-sfo.browserless.io?token=${value}`;
  const at = value.search(/(wss?|https?):\/\//);
  if (at > 0) value = value.slice(at);
  if (!/^[a-z]+:\/\//i.test(value) && /^[a-z0-9.-]+\.[a-z]{2,}([/?]|$)/i.test(value)) value = `wss://${value}`;
  value = value.replace(/^https:\/\//i, "wss://").replace(/^http:\/\//i, "ws://");
  try {
    const url = new URL(value);
    return url.protocol === "wss:" || url.protocol === "ws:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** What a setting looks like, with nothing of its value in it. */
const shapeOf = (raw: string) => `${raw.trim().length} characters${raw.includes("://") ? ", has a scheme" : ", no scheme"}${/\s/.test(raw.trim()) ? ", has spaces" : ""}`;

/**
 * A business's look from its website. With a browser to read it in, the site is
 * read as it is drawn (its header, its type, its colours as shown); without one,
 * or when the browser can't open it, from the page's HTML.
 */
export async function pullSite(raw: string, o: { reader?: SiteReader; fetch: typeof fetch; put: Put; timeoutMs?: number }): Promise<Pulled> {
  const url = fetchable(raw);
  let browserError: string | undefined;
  if (o.reader && url) {
    try {
      return { ...(await brandFromReading(await o.reader(url), o)), via: "browser" };
    } catch (problem) {
      // The browser couldn't open it: the HTML still knows something. Say why, with no key in it.
      browserError = (problem instanceof Error ? `${problem.name}: ${problem.message}` : String(problem)).replace(/(token|key)=[^&\s]+/gi, "$1=…").slice(0, 300);
      console.warn(`brand: the browser couldn't read ${url.hostname}, reading its HTML instead: ${browserError}`);
    }
  }
  return { ...(await pullWebsite(raw, o)), via: "html", ...(browserError ? { browserError } : {}) };
}
