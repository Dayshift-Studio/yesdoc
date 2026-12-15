// Where the seal key comes from. Each install makes its own key on first run
// and keeps it outside the repo; a host that would rather keep it in a secret
// manager implements SealKey itself, or hands over a PKCS#12 bundle.

import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { createSelfSignedSealIdentity, sealIdentityFromPkcs12, type SealIdentity } from "./seal/pdf-seal.ts";

export interface SealKey {
  /** The key and certificate chain that seal PDFs for this install. */
  identity(revision?: { docId: string; head: string }): Promise<SealIdentity>;
}

/** YESDOC_HOME if set, otherwise ~/.yesdoc. */
export function defaultHome(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.YESDOC_HOME || join(homedir(), ".yesdoc"));
}

export class SealKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SealKeyError";
  }
}

const FILE = "seal.pem";

/** A key kept in `dir/seal.pem`, made on first use. The file holds the private
 * key, so it is written readable by its owner only. */
export function fileSealKey(options: { dir?: string; commonName?: string; organization?: string } = {}): SealKey {
  const dir = resolve(options.dir ?? defaultHome());
  const path = join(dir, FILE);
  let loaded: Promise<SealIdentity> | undefined;

  async function load(): Promise<SealIdentity> {
    const inRepo = gitWorkTree(dir);
    if (inRepo) throw new SealKeyError(`The seal key must live outside a repository, but ${dir} is inside ${inRepo}`);
    try {
      return parse(await readFile(path, "utf8"), path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const made = makeIdentity(options.commonName ?? "yesdoc seal", options.organization);
    const pem = `${made.privateKeyPem.trim()}\n${made.certificateChainPem.map((c) => c.trim()).join("\n")}\n`;
    // Write aside, then link into place: link fails if the file exists, so two
    // processes starting at once still end up sharing one key.
    const temp = join(dir, `.${FILE}.${randomBytes(6).toString("hex")}`);
    await writeFile(temp, pem, { mode: 0o600, flag: "wx" });
    try {
      await link(temp, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    } finally {
      await unlink(temp);
    }
    return parse(await readFile(path, "utf8"), path);
  }

  return {
    identity() {
      loaded ??= load().catch((error: unknown) => {
        loaded = undefined;
        throw error;
      });
      return loaded;
    },
  };
}

/** A key and its certificate as PEM text, the way `seal.pem` holds them. For a
 * host with no disk, which keeps the text as a secret setting. */
export function pemSealKey(pem: string): SealKey {
  const identity = parse(pem, "The seal key");
  return { identity: async () => identity };
}

/** A key and certificate from a certificate authority, as a PKCS#12 bundle. */
export function pkcs12SealKey(p12: Uint8Array, passphrase: string): SealKey {
  const identity = sealIdentityFromPkcs12(p12, passphrase);
  return { identity: async () => identity };
}

function makeIdentity(commonName: string, organization?: string): SealIdentity & { privateKeyPem: string } {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
    publicKeyEncoding: { format: "pem", type: "spki" },
  });
  const { certificateChainPem, privateKeyPem } = createSelfSignedSealIdentity({
    commonName,
    organization,
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
  });
  return { certificateChainPem, privateKeyPem };
}

function parse(pem: string, path: string): SealIdentity {
  const key = pem.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/)?.[0];
  const certificates = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (!key || certificates.length === 0) throw new SealKeyError(`${path} must hold a private key and its certificate`);
  return { privateKeyPem: `${key}\n`, certificateChainPem: certificates.map((c) => `${c}\n`) };
}

/** The work tree that holds `dir`, if any. */
function gitWorkTree(dir: string): string | undefined {
  for (let at = dir; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) return at;
    if (dirname(at) === at) return undefined;
  }
}
