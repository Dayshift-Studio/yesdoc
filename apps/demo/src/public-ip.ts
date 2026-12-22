import { isIP } from "node:net";

/** True only for globally routable unicast IPv4 and IPv6 addresses. */
export function publicIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").split("%")[0]!.toLowerCase();
  const v = isIP(clean);
  if (v === 4) {
    const p = clean.split(".").map(Number);
    if (p.length !== 4 || p.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return false;
    const [a, b, c] = p as [number, number, number, number];
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) return false;
    if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return false;
    if (a === 203 && b === 0 && c === 113) return false;
    return true;
  }
  if (v === 6) {
    // Handle IPv4-embedded forms such as ::ffff:127.0.0.1 or 64:ff9b::10.0.0.1.
    const v4Tail = /:(\d+\.\d+\.\d+\.\d+)$/.exec(clean);
    if (v4Tail) {
      if (!publicIp(v4Tail[1]!)) return false;
      const prefix = clean.slice(0, v4Tail.index);
      if (prefix === "::ffff" || prefix === "0:0:0:0:0:ffff" || prefix === "::") return prefix !== "::";
    }
    const halves = clean.split("::");
    if (halves.length > 2) return false;
    const left = halves[0] ? halves[0].split(":") : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
    const expand = (parts: string[]) =>
      parts.flatMap((part) => {
        if (!part.includes(".")) return [parseInt(part, 16)];
        const o = part.split(".").map(Number);
        return [(o[0]! << 8) | o[1]!, (o[2]! << 8) | o[3]!];
      });
    const l = expand(left);
    const r = expand(right);
    const groups = halves.length === 2 ? [...l, ...Array<number>(Math.max(0, 8 - l.length - r.length)).fill(0), ...r] : l;
    if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return false;
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number];
    const v4FromWords = () => `${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`;
    if (groups.every((g) => g === 0)) return false; // ::
    if (groups.slice(0, 7).every((g) => g === 0) && g7 === 1) return false; // ::1
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) return g5 === 0xffff && publicIp(v4FromWords());
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return publicIp(v4FromWords()); // NAT64
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false; // 100::/64 discard
    if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
    if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7 ULA (includes Fly fdaa::/16)
    if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
    if ((g0 & 0xff00) === 0xff00) return false; // multicast
    return true;
  }
  return false;
}
