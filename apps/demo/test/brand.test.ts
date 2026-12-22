import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";

import { assertPublicHost, cleanSvg, fetchable, get, palePng, sniffImage } from "../src/brand-pull.ts";
import { publicIp } from "../src/public-ip.ts";

/** A w x h RGBA PNG, every pixel the colour given. */
type Rgba = [number, number, number, number];
function png(w: number, h: number, rgba: Rgba | ((x: number) => Rgba)): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (tag: string, body: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const tagged = Buffer.concat([Buffer.from(tag), body]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(tagged));
    return Buffer.concat([head, tagged, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.from([0, ...Array.from({ length: w }, (_, x) => (typeof rgba === "function" ? rgba(x) : rgba)).flat()])));
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]));
}

test("the brand puller fetches only public websites", () => {
  assert.equal(fetchable("harbourpine.com")?.href, "https://harbourpine.com/");
  assert.equal(fetchable("https://www.harbourpine.com/about")?.hostname, "www.harbourpine.com");
  for (const bad of [
    "http://127.0.0.1/",
    "http://localhost:3000",
    "https://10.0.0.4",
    "http://[::1]/",
    "file:///etc/passwd",
    "https://intranet/",
    "https://harbourpine.com:8443/",
    "https://user:pw@harbourpine.com/",
    "https://printer.local/",
    "http://127.0.0.1.nip.io/",
    "https://169.254.169.254.sslip.io/",
    "https://app.localtest.me/",
    "https://10.0.0.1.evil.com/",
  ])
    assert.equal(fetchable(bad), undefined, bad);

  // Public vs private/reserved IPs (including IPv6 ULA/Fly fdaa::, link-local, NAT64 and IPv4-mapped).
  for (const ok of ["93.184.216.34", "1.1.1.1", "2606:2800:220:1:248:1893:25c8:1946", "::ffff:93.184.216.34"])
    assert.equal(publicIp(ok), true, ok);
  for (const bad of ["127.0.0.1", "10.0.0.1", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::", "fe80::1", "fdaa:0:1::3", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "64:ff9b::10.0.0.1"])
    assert.equal(publicIp(bad), false, bad);
});

test("DNS rebinding to private addresses is refused before fetching", async () => {
  await assert.rejects(
    assertPublicHost("rebind.attacker.org", async () => [{ address: "93.184.216.34" }, { address: "169.254.169.254" }]),
    /isn't a public website/,
  );
  await assert.doesNotReject(assertPublicHost("harbourpine.com", async () => [{ address: "93.184.216.34" }]));
  let called = false;
  const res = await get(
    (async () => {
      called = true;
      return new Response("secret", { status: 200 });
    }) as unknown as typeof fetch,
    "https://rebind.attacker.org/",
    10_000,
    "text/html",
    AbortSignal.timeout(2000),
    async () => [{ address: "127.0.0.1" }],
  );
  assert.equal(res, undefined);
  assert.equal(called, false);
});

test("logos: told apart by their bytes, SVGs cleaned, and white logos found so they sit on a band", () => {
  const red = png(40, 20, [200, 30, 30, 255]);
  assert.deepEqual(sniffImage(red), { type: "image/png", w: 40, h: 20 });
  assert.equal(sniffImage(new TextEncoder().encode("<html>not a logo</html>")), undefined);

  const svg = cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><a href="&#x6a;avascript:x()"><rect onload="y()" width="10" height="10" fill="#123"/></a><a href=javascript:z()><circle r="2"/></a><image href="https://tracker.example/p.png"/><style>@import url("https://evil.org/x.css");</style><foreignObject><div>x</div></foreignObject></svg>`);
  assert.ok(!/script|onload|javascript|&#x6a;|tracker|foreignObject|@import/i.test(svg), svg);
  assert.match(svg, /<rect/);

  // A PNG whose compressed IDAT inflates far past its IHDR pixel count is refused without blowing memory.
  const bombIhdr = Buffer.alloc(13);
  bombIhdr.writeUInt32BE(10, 0);
  bombIhdr.writeUInt32BE(10, 4);
  bombIhdr[8] = 8;
  bombIhdr[9] = 6;
  const chunk = (tag: string, body: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    return Buffer.concat([head, Buffer.from(tag), body, Buffer.alloc(4)]);
  };
  const bomb = new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", bombIhdr), chunk("IDAT", deflateSync(Buffer.alloc(200_000))), chunk("IEND", Buffer.alloc(0))]));
  assert.equal(palePng(bomb), false);

  // A white logo on a clear background would vanish on white paper; an opaque picture would not.
  assert.equal(palePng(png(40, 20, [255, 255, 255, 255])), false);
  assert.equal(palePng(png(40, 20, [0, 0, 0, 0])), false);
  assert.equal(palePng(red), false);
  // White letters on a clear background: a white logo.
  assert.equal(palePng(png(40, 20, (x) => (x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]))), true);
  // Dark letters on a clear background: fine on paper.
  assert.equal(palePng(png(40, 20, (x) => (x % 2 ? [20, 40, 90, 255] : [0, 0, 0, 0]))), false);
});
