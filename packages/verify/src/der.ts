// A small DER reader: just enough to walk a CMS signature and a certificate.
//
// It works on byte offsets into the original bytes, so a part can be hashed
// or handed to WebCrypto exactly as it was signed. Only definite lengths and
// single-byte tags are read, which is all DER uses.

export type Node = {
  /** The identifier byte: class, constructed bit and tag number. */
  tag: number;
  /** Where the element starts, at its tag byte. */
  start: number;
  /** Where its content starts. */
  contentStart: number;
  /** One past its last byte. */
  end: number;
};

export class DerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DerError";
  }
}

export const TAG = {
  integer: 0x02,
  bitString: 0x03,
  octetString: 0x04,
  null: 0x05,
  oid: 0x06,
  utf8String: 0x0c,
  printableString: 0x13,
  t61String: 0x14,
  ia5String: 0x16,
  utcTime: 0x17,
  generalizedTime: 0x18,
  bmpString: 0x1e,
  sequence: 0x30,
  set: 0x31,
} as const;

/** The identifier byte of a context-specific tag, [n]. */
export function context(number: number, constructed = true): number {
  return 0x80 | (constructed ? 0x20 : 0) | number;
}

export function read(bytes: Uint8Array, offset = 0, limit = bytes.length): Node {
  if (offset + 2 > limit) throw new DerError("The data ends inside an element.");

  const tag = bytes[offset]!;

  if ((tag & 0x1f) === 0x1f) throw new DerError("Multi-byte tags are not supported.");

  const first = bytes[offset + 1]!;
  let length = first;
  let header = 2;

  if (first >= 0x80) {
    const count = first & 0x7f;

    if (count === 0) throw new DerError("Indefinite lengths are not DER.");
    if (count > 4) throw new DerError("The element is too long.");
    if (offset + 2 + count > limit) throw new DerError("The data ends inside a length.");

    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[offset + 2 + i]!;
    header = 2 + count;
  }

  const contentStart = offset + header;
  const end = contentStart + length;

  if (end > limit) throw new DerError("The element runs past its parent.");

  return { tag, start: offset, contentStart, end };
}

export function children(bytes: Uint8Array, parent: Node): Node[] {
  const out: Node[] = [];

  for (let offset = parent.contentStart; offset < parent.end; ) {
    const node = read(bytes, offset, parent.end);

    out.push(node);
    offset = node.end;
  }

  return out;
}

export function expect(node: Node | undefined, tag: number, what: string): Node {
  if (!node || node.tag !== tag) throw new DerError(`Expected ${what}.`);
  return node;
}

export function whole(bytes: Uint8Array, node: Node): Uint8Array {
  return bytes.subarray(node.start, node.end);
}

export function content(bytes: Uint8Array, node: Node): Uint8Array {
  return bytes.subarray(node.contentStart, node.end);
}

export function oid(bytes: Uint8Array, node: Node): string {
  expect(node, TAG.oid, "an object identifier");

  const value = content(bytes, node);

  if (value.length === 0) throw new DerError("An empty object identifier.");

  const parts: number[] = [];
  let current = 0;

  for (const byte of value) {
    current = current * 128 + (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      if (parts.length === 0) {
        const first = current < 80 ? Math.floor(current / 40) : 2;

        parts.push(first, current - first * 40);
      } else {
        parts.push(current);
      }
      current = 0;
    }
  }

  return parts.join(".");
}

/** A string type in a certificate name, decoded for display. */
export function text(bytes: Uint8Array, node: Node): string {
  const value = content(bytes, node);

  if (node.tag === TAG.bmpString) {
    let out = "";

    for (let i = 0; i + 1 < value.length; i += 2) out += String.fromCharCode((value[i]! << 8) | value[i + 1]!);
    return out;
  }

  if (node.tag === TAG.utf8String) return new TextDecoder().decode(value);

  return Array.from(value, (byte) => String.fromCharCode(byte)).join("");
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
