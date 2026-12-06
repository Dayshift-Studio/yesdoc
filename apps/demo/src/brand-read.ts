// Reads a business's look off its website as a browser draws it: the logo in
// its header (a picture, an inline SVG, or a name set in type), the colour of
// the page, of its dark bands and of its main button, and the face, weight and
// tracking of its headings. Metadata (og:image, JSON-LD) goes stale when a site
// is redone; what is drawn does not, so this reads only what is drawn.
//
// `readPage` runs inside the page, in a real browser. It must stay one
// self-contained function: it is sent to the browser as its source text.

import { type Brand, type BrandImage, contrast, luminance, parseColor, typefaceOf } from "@yesdoc/core";

import { assertPublicHost, fetchable, get, googleFont, type HostLookup, keepImage, PullError, type Pulled, pullWebsite } from "./brand-pull.ts";
import { type Reading, readPage, type Shots } from "./brand-read-page.ts";
import { type DrawnMark, type Found, judgeByEye, type JudgeOptions, type Picks, pickByRules, usableMarks } from "./brand-judge.ts";
import { coverage, decodePng, encodePng, inkOf, onColor, trim } from "./png.ts";

export type { Reading, Shots };

export { readPage };

// --- On the server -----------------------------------------------------------


type Put = (bytes: Uint8Array) => Promise<string>;
/** Opens a site in a real browser and gives back what `readPage` read there. */
export type SiteReader = (url: URL) => Promise<Reading>;

/**
 * A brand from what a browser read. With the pictures it took, every mark is
 * drawn as the site draws it, the rules pick the logo, the colours and the
 * faces from where each was seen, and a model with eyes (when there is one)
 * checks the picks against the first screen. Without pictures, from the parts.
 */
export async function brandFromReading(reading: Reading, o: { fetch: typeof fetch; put: Put; timeoutMs?: number; judge?: JudgeOptions }): Promise<Pulled> {
  const drawn = drawnMarks(reading);
  if (!drawn.length) return brandFromTypeAlone(reading, o);
  const host = (() => {
    try {
      return new URL(reading.url).hostname.replace(/^www\./, "");
    } catch {
      return reading.url;
    }
  })();
  const found: Found = { host, name: reading.name, page: reading.page, ink: reading.ink, marks: drawn, colors: reading.colors ?? [], faces: reading.faces ?? [], ...(reading.shots?.screen ? { screen: Buffer.from(reading.shots.screen, "base64") } : {}) };
  const rules = pickByRules(found);
  const picks = o.judge ? await judgeByEye(found, rules, o.judge) : rules;
  return brandFromPicks(found, picks, reading, o);
}

/** Each mark the browser drew alone: trimmed to what it draws, and what it is like. */
export function drawnMarks(reading: Reading): DrawnMark[] {
  const out: DrawnMark[] = [];
  for (const one of reading.marks ?? []) {
    const data = reading.shots?.marks[one.id];
    const px = data ? decodePng(Buffer.from(data, "base64"), 6_000_000) : undefined;
    const tight = px && trim(px, 4);
    if (!tight || tight.w < 16 || tight.h < 10) continue;
    const opaque = coverage(tight);
    const inks = inkOf(tight, { greys: true });
    // Pale: nearly everything drawn is light, so it was made for a dark ground.
    let seen = 0, light = 0;
    for (let i = 0; i < tight.w * tight.h; i++) {
      if (tight.rgba[i * 4 + 3]! < 160) continue;
      seen++;
      if ((0.2126 * tight.rgba[i * 4]! + 0.7152 * tight.rgba[i * 4 + 1]! + 0.0722 * tight.rgba[i * 4 + 2]!) / 255 > 0.8) light++;
    }
    out.push({
      ...one,
      png: encodePng(tight),
      onSite: encodePng(onColor(tight, one.behind)),
      // Drawn for a dark ground: mostly light, or set on a dark colour at the site (a white name beside a coloured badge).
      pale: (seen > 0 && opaque < 0.95 && light / seen > 0.55) || (luminance(one.behind) < 0.2 && opaque < 0.95),
      // A picture that fills its box edge to edge, away from the home link, is a photo or a banner.
      photo: opaque > 0.97 && one.how !== "home" && one.w * one.h > 40_000,
      inks: inkOf(tight).length ? inkOf(tight) : inks,
      pw: tight.w,
      ph: tight.h,
    });
  }
  return out;
}

/** A light version of a dark mark, for the dark spine: whatever wouldn't read on it turns white; its colours stay. */
export function markOnDark(png: Uint8Array, ground: string): Uint8Array | undefined {
  const px = decodePng(png, 6_000_000);
  if (!px) return undefined;
  const cache = new Map<number, boolean>();
  let changed = 0;
  for (let i = 0; i < px.w * px.h; i++) {
    if (!px.rgba[i * 4 + 3]) continue;
    const key = (px.rgba[i * 4]! << 16) | (px.rgba[i * 4 + 1]! << 8) | px.rgba[i * 4 + 2]!;
    let sinks = cache.get(key);
    if (sinks === undefined) {
      sinks = contrast(`#${key.toString(16).padStart(6, "0")}`, ground) < 3;
      cache.set(key, sinks);
    }
    if (sinks) {
      px.rgba.set([255, 255, 255], i * 4);
      changed++;
    }
  }
  return changed ? encodePng(px) : undefined;
}

async function brandFromPicks(found: Found, picks: Picks, reading: Reading, o: { fetch: typeof fetch; put: Put; timeoutMs?: number }): Promise<Pulled> {
  const signal = AbortSignal.timeout(o.timeoutMs ?? 8000);
  const said: string[] = [];
  const brand: Partial<Brand> = { name: picks.name, source: { kind: "website", ref: reading.url }, paper: picks.paper, ink: reading.ink };
  if (picks.accent) [brand.accent] = [picks.accent, said.push("colour")];
  if (picks.spine) brand.stage = picks.spine;
  if (reading.radius !== undefined) brand.radius = reading.radius;

  // The marks, the picked one first, each kept as the site draws it.
  const usable = usableMarks(found.marks);
  const order = [...(picks.logo !== undefined && found.marks[picks.logo] ? [found.marks[picks.logo]!] : []), ...usable.filter((one) => one !== found.marks[picks.logo ?? -1])];
  const kept: BrandImage[] = [];
  for (const one of order.slice(0, 5)) {
    const blob = await o.put(one.png);
    kept.push({ blob, type: "image/png", w: one.pw, h: one.ph, ...(one.pale ? { pale: true } : {}), ground: one.behind });
  }
  const logoMark = picks.logo !== undefined ? found.marks[picks.logo] : undefined;
  if (logoMark && kept[0]) {
    const image = kept[0];
    const pale = Boolean(image.pale);
    brand.logo = image;
    said.push("logo");
    const ground = picks.spine ?? "#111111";
    if (pale) [brand.letterhead, brand.band] = ["band", ground];
    else {
      // A dark mark gets a light version for the spine, its colours kept.
      const light = markOnDark(logoMark.png, ground);
      if (light) brand.logoOnDark = { blob: await o.put(light), type: "image/png", w: logoMark.pw, h: logoMark.ph };
    }
  }
  brand.choices = { logos: kept, colors: picks.colors, spines: picks.spines, faces: picks.faces.map((one) => one.family).slice(0, 5) };

  // Faces: the titles' face, carried along when it is openly licensed.
  const title = picks.title ?? (reading.display ? { family: reading.display.family, weight: reading.display.weight, tracking: reading.display.tracking, role: "display" as const, loaded: true } : undefined);
  if (title) {
    brand.type = typefaceOf(title.family) ?? "sans";
    brand.font = { family: title.family, weight: title.weight, tracking: title.tracking };
    const blob = await googleFont(o.fetch, o.put, title.family, signal).catch(() => undefined);
    if (blob) brand.font.blob = blob;
    said.push("type");
  }
  if (reading.icon && fetchable(reading.icon)) {
    const got = await get(o.fetch, reading.icon, 300_000, "image/png,image/*", signal).catch(() => undefined);
    const icon = got && (await keepImage(o.put, got.bytes));
    if (icon && icon.type !== "image/svg+xml") brand.icon = { blob: icon.blob, type: icon.type, w: icon.w, h: icon.h };
  }
  return { brand, found: said, judged: picks.by };
}

/** A brand from a reading without pictures: the logo as its parts (a wordmark, an SVG, a file), the colours read off the page. */
async function brandFromTypeAlone(reading: Reading, o: { fetch: typeof fetch; put: Put; timeoutMs?: number }): Promise<Pulled> {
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
      if (exceptionDetails || !result?.value) {
        await send("Target.closeTarget", { targetId }).catch(() => undefined);
        throw new PullError("YesDoc couldn't read that website's look.");
      }
      const reading = result.value as Reading;
      // What the site looks like, for a judge with eyes; then each mark drawn alone, on nothing.
      reading.shots = await shoot(reading, (method, params) => send(method, params, sessionId)).catch(() => undefined);
      await send("Target.closeTarget", { targetId }).catch(() => undefined);
      return reading;
    } finally {
      clearTimeout(timer);
      ws.close();
    }
  };
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;

/**
 * The first screen as a picture, and every mark the page tagged drawn alone at
 * four times its size with everything else on the page hidden and nothing
 * behind it, so a logo set in type, an SVG coloured by the site's CSS or a
 * picture with a mark beside it all come out as the site draws them.
 */
export async function shoot(reading: Reading, send: Send): Promise<Shots> {
  const shots: Shots = { marks: {} };
  await send("Runtime.evaluate", { expression: "scrollTo(0, 0)" });
  shots.screen = (await send("Page.captureScreenshot", { format: "jpeg", quality: 70 }))?.data;
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const one of (reading.marks ?? []).slice(0, 6)) {
    const css = `html,body{background:transparent!important;background-image:none!important}body *{visibility:hidden!important;transition:none!important;animation:none!important}[data-yd-logo="${one.id}"],[data-yd-logo="${one.id}"] *{visibility:visible!important}`;
    const { result } = await send("Runtime.evaluate", {
      expression: `(() => {
        let s = document.getElementById("yd-alone");
        if (!s) { s = document.createElement("style"); s.id = "yd-alone"; document.head.append(s); }
        s.textContent = ${JSON.stringify(css)};
        const el = document.querySelector('[data-yd-logo="${one.id}"]');
        if (!el) return null;
        el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
        // What it draws can spill past its own box: take in everything inside it.
        let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const one of [el, ...el.querySelectorAll("*")]) {
          const q = one.getBoundingClientRect();
          if (q.width < 1 || q.height < 1) continue;
          [l, t, r, b] = [Math.min(l, q.left), Math.min(t, q.top), Math.max(r, q.right), Math.max(b, q.bottom)];
        }
        const box = el.getBoundingClientRect();
        [l, t, r, b] = [Math.max(l, box.left - 120), Math.max(t, box.top - 60), Math.min(r, box.right + 120), Math.min(b, box.bottom + 60)];
        return r > l && b > t ? [l + scrollX, t + scrollY, r - l, b - t] : null;
      })()`,
      returnByValue: true,
    });
    const box = result?.value as [number, number, number, number] | null;
    if (!box) continue;
    const [x, y, w, h] = box;
    const pad = 6;
    // Four times its size for a crisp print, but never a huge file.
    const scale = Math.max(1, Math.min(4, 1400 / (w + pad * 2), 700 / (h + pad * 2)));
    const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, x - pad), y: Math.max(0, y - pad), width: w + pad * 2, height: h + pad * 2, scale } }).catch(() => undefined);
    if (shot?.data) shots.marks[one.id] = shot.data;
  }
  await send("Runtime.evaluate", { expression: `document.getElementById("yd-alone")?.remove(); scrollTo(0, 0)` }).catch(() => undefined);
  await send("Emulation.setDefaultBackgroundColorOverride", {}).catch(() => undefined);
  return shots;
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
export async function pullSite(raw: string, o: { reader?: SiteReader; fetch: typeof fetch; put: Put; timeoutMs?: number; judge?: JudgeOptions }): Promise<Pulled> {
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
