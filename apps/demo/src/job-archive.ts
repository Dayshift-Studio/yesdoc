// Small, deterministic ZIP32 archive. STORE preserves the exact PDF bytes.
// The archive has no comments, timestamps from user data, symlinks or paths
// derived from titles or uploads. Node 22 supplies the ZIP checksum.
import { crc32 } from "node:zlib";

export class ExportError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function checkSize(bytes: number) {
  if (bytes > 4_400_000) throw new ExportError(413, "This export is too large. Download individual PDFs from the agreement history.");
}

export class JobArchive {
  private readonly parts: Uint8Array[] = [];
  private readonly directory: Buffer[] = [];
  private readonly names = new Set<string>();
  private offset = 0;
  private directoryBytes = 0;

  add(path: string, contents: Uint8Array | string) {
    if (!/^(?:[a-z]+\/)?[a-z0-9-]+\.[a-z]+$/i.test(path) || this.names.has(path)) throw new Error("Invalid archive path");
    if (this.names.size >= 250) throw new ExportError(413, "Too many files. Download individual PDFs from the agreement history.");
    const bytes = typeof contents === "string" ? Buffer.from(contents) : contents;
    const local = Buffer.alloc(30 + path.length);
    const central = Buffer.alloc(46 + path.length);
    checkSize(this.offset + this.directoryBytes + local.length + bytes.length + central.length + 22);
    this.names.add(path);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(33, 12); // DOS epoch 1980-01-01
    local.writeUInt32LE(crc32(bytes), 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(path.length, 26);
    local.write(path, 30, "ascii");
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(this.offset, 42);
    central.write(path, 46, "ascii");
    this.parts.push(local, bytes);
    this.directory.push(central);
    this.offset += local.length + bytes.length;
    this.directoryBytes += central.length;
  }

  finish() {
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(this.directory.length, 8);
    end.writeUInt16LE(this.directory.length, 10);
    end.writeUInt32LE(this.directoryBytes, 12);
    end.writeUInt32LE(this.offset, 16);
    return Buffer.concat([...this.parts, ...this.directory, end]);
  }
}
