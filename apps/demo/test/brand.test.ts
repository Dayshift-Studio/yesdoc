import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";

import { cleanSvg, fetchable, palePng, sniffImage } from "../src/brand-pull.ts";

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
  for (const bad of ["http://127.0.0.1/", "http://localhost:3000", "https://10.0.0.4", "http://[::1]/", "file:///etc/passwd", "https://intranet/", "https://harbourpine.com:8443/", "https://user:pw@harbourpine.com/", "https://printer.local/"])
    assert.equal(fetchable(bad), undefined, bad);
});

test("logos: told apart by their bytes, SVGs cleaned, and white logos found so they sit on a band", () => {
  const red = png(40, 20, [200, 30, 30, 255]);
  assert.deepEqual(sniffImage(red), { type: "image/png", w: 40, h: 20 });
  assert.equal(sniffImage(new TextEncoder().encode("<html>not a logo</html>")), undefined);

  const svg = cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><a href="javascript:x()"><rect onload="y()" width="10" height="10" fill="#123"/></a><image href="https://tracker.example/p.png"/><foreignObject><div>x</div></foreignObject></svg>`);
  assert.ok(!/script|onload|javascript:|tracker|foreignObject/i.test(svg), svg);
  assert.match(svg, /<rect/);

  // A white logo on a clear background would vanish on white paper; an opaque picture would not.
  assert.equal(palePng(png(40, 20, [255, 255, 255, 255])), false);
  assert.equal(palePng(png(40, 20, [0, 0, 0, 0])), false);
  assert.equal(palePng(red), false);
  // White letters on a clear background: a white logo.
  assert.equal(palePng(png(40, 20, (x) => (x % 2 ? [255, 255, 255, 255] : [0, 0, 0, 0]))), true);
  // Dark letters on a clear background: fine on paper.
  assert.equal(palePng(png(40, 20, (x) => (x % 2 ? [20, 40, 90, 255] : [0, 0, 0, 0]))), false);
});
