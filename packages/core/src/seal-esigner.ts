// A seal key held by SSL.com's eSigner, for a Document Signing certificate on
// Adobe's trust list. SSL.com keeps the private key in its own HSM; YesDoc
// sends a SHA-256 digest over the Cloud Signature Consortium (CSC) API and gets
// the signature back. Compared with a key in our own Cloud KMS, this needs no
// HSM attestation, only an eSigner plan.
//
// Setting up (once): order the OV Document Signing certificate with "Enable
// eSigner cloud signing" ticked, register an application for the CSC API in
// the SSL.com account (that gives the client id and secret), and turn the
// certificate into an eSeal ("Remove 2FA") so signing needs no phone code. A
// certificate that keeps its 2FA can still sign unattended if the install
// holds its TOTP secret. apps/cloud/README.md has the steps.

import { createHash, createHmac, createVerify, X509Certificate } from "node:crypto";

import type { SealKey } from "./seal-key.ts";
import type { SealIdentity } from "./seal/pdf-seal.ts";

export type ESignerOptions = {
  /** The SSL.com account that owns the certificate. */
  username: string;
  password: string;
  /** From the application registered for the eSigner CSC API. */
  clientId: string;
  clientSecret: string;
  /** Which credential to sign with. Defaults to the account's first eSeal, then its first document signing credential. */
  credentialId?: string;
  /** Base32 TOTP secret, for a certificate that still asks for a one-time code. Not needed for an eSeal. */
  totpSecret?: string;
  /** SSL.com's sandbox instead of production. */
  sandbox?: boolean;
  fetch?: typeof fetch;
  now?: () => Date;
};

export class ESignerError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ESignerError";
  }
}

const TIMEOUT_MS = 15_000;
/** sha256WithRSAEncryption: PKCS#1 v1.5 over a SHA-256 digest. */
const SHA256_WITH_RSA = "1.2.840.113549.1.1.11";

function hosts(sandbox: boolean | undefined) {
  return sandbox
    ? { token: "https://oauth-sandbox.ssl.com/oauth2/token", csc: "https://cs-try.ssl.com/csc/v0" }
    : { token: "https://login.ssl.com/oauth2/token", csc: "https://cs.ssl.com/csc/v0" };
}

/** RFC 6238 code (SHA-1, 6 digits, 30 s), from a base32 secret. */
export function totp(secret: string, at: Date): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of secret.replace(/[\s=-]/g, "").toUpperCase()) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new ESignerError("The eSigner TOTP secret must be base32 (letters A-Z and digits 2-7)");
    bits += value.toString(2).padStart(5, "0");
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at.getTime() / 30_000)));
  const mac = createHmac("sha1", key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0xf;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, "0");
}

/** Signs digests with an eSigner credential, and gives its certificate chain. */
export function eSignerSigner(options: ESignerOptions): {
  sign(data: Uint8Array): Promise<Uint8Array>;
  certificateChainPem(): Promise<string[]>;
} {
  for (const name of ["username", "password", "clientId", "clientSecret"] as const)
    if (!options[name]) throw new ESignerError(`eSigner needs ${name}`);
  const call = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  const { token: tokenUrl, csc } = hosts(options.sandbox);
  let token: { value: string; until: number } | undefined;
  let credential: Promise<string> | undefined;

  async function ask(url: string, body: object, bearer?: string): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await call(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new ESignerError(`${new URL(url).host} could not be reached: ${(error as Error).message}`, { cause: error });
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new ESignerError(`${new URL(url).host} answered ${response.status} to ${new URL(url).pathname}: ${text.slice(0, 300)}`);
    }
    return (await response.json()) as Record<string, unknown>;
  }

  async function accessToken(): Promise<string> {
    if (token && token.until > now().getTime()) return token.value;
    const answer = await ask(tokenUrl, {
      client_id: options.clientId,
      client_secret: options.clientSecret,
      grant_type: "password",
      username: options.username,
      password: options.password,
    });
    const value = answer.access_token;
    if (typeof value !== "string" || !value) throw new ESignerError("SSL.com gave no access token: check the eSigner username, password, client id and secret");
    const life = typeof answer.expires_in === "number" ? answer.expires_in : 3600;
    // Renew a minute early.
    token = { value, until: now().getTime() + Math.max(0, life - 60) * 1000 };
    return value;
  }

  async function credentialId(): Promise<string> {
    if (options.credentialId) return options.credentialId;
    credential ??= (async () => {
      const bearer = await accessToken();
      for (const clientData of ["DS_ESEAL", "DS"]) {
        const answer = await ask(`${csc}/credentials/list`, { clientData }, bearer);
        const ids = answer.credentialIDs;
        if (Array.isArray(ids) && typeof ids[0] === "string") return ids[0];
      }
      throw new ESignerError("The SSL.com account has no document signing credential enrolled in eSigner");
    })();
    credential.catch(() => (credential = undefined));
    return credential;
  }

  return {
    async certificateChainPem() {
      const id = await credentialId();
      const answer = await ask(`${csc}/credentials/info`, { credentialID: id, certificates: "chain", certInfo: true }, await accessToken());
      const certificates = (answer.cert as { certificates?: unknown } | undefined)?.certificates;
      if (!Array.isArray(certificates) || !certificates.length) throw new ESignerError("eSigner gave no certificate for the credential");
      return certificates.map((der) => `-----BEGIN CERTIFICATE-----\n${String(der).match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`);
    },
    async sign(data) {
      const id = await credentialId();
      const bearer = await accessToken();
      const hash = createHash("sha256").update(data).digest("base64");
      const authorized = await ask(
        `${csc}/credentials/authorize`,
        { credentialID: id, numSignatures: 1, hash: [hash], ...(options.totpSecret ? { OTP: totp(options.totpSecret, now()) } : {}) },
        bearer,
      );
      if (typeof authorized.SAD !== "string") throw new ESignerError("eSigner did not authorize the signature");
      const signed = await ask(`${csc}/signatures/signHash`, { credentialID: id, SAD: authorized.SAD, hash: [hash], signAlgo: SHA256_WITH_RSA }, bearer);
      const signature = Array.isArray(signed.signatures) ? signed.signatures[0] : undefined;
      if (typeof signature !== "string") throw new ESignerError("eSigner gave no signature");
      return new Uint8Array(Buffer.from(signature, "base64"));
    },
  };
}

/** The seal key: eSigner's credential and the chain it reports (or the chain
 * given). Each signature is checked against the certificate before it is used,
 * so a mismatch fails loudly instead of sealing files nobody can verify. */
export function eSignerSealKey(options: ESignerOptions & { certificateChainPem?: string }): SealKey {
  const signer = eSignerSigner(options);
  let loaded: Promise<SealIdentity> | undefined;
  async function load(): Promise<SealIdentity> {
    const given = options.certificateChainPem?.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)?.map((one) => `${one}\n`);
    const chain = given?.length ? given : await signer.certificateChainPem();
    const certificate = new X509Certificate(chain[0]!);
    return {
      certificateChainPem: chain,
      async sign(data) {
        const signature = await signer.sign(data);
        if (!createVerify("sha256").update(data).verify(certificate.publicKey, signature))
          throw new ESignerError("eSigner's signature does not match the seal certificate: check the credential id");
        return signature;
      },
    };
  }
  return {
    identity() {
      loaded ??= load();
      loaded.catch(() => (loaded = undefined));
      return loaded;
    },
  };
}
