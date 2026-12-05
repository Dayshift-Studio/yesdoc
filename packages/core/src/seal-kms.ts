// A seal key held in Google Cloud KMS (HSM protection), for a certificate a
// certificate authority on Adobe's trust list issued for it. The private key
// never leaves the HSM: YesDoc sends a SHA-256 digest and gets the signature
// back. That is what makes a seal show as trusted in Adobe Acrobat, where a
// certificate each install makes for itself shows the signer as unknown.
//
// Setting up (once): make an RSA 3072 PKCS#1 SHA-256 signing key with HSM
// protection in Cloud KMS, give a service account "Cloud KMS CryptoKey
// Signer/Verifier" on it, make a certificate request with
// apps/cloud/make-seal-csr.ts, and send the request and the key's attestation
// to the certificate authority. apps/cloud/README.md has the steps.

import { createHash, createSign, createVerify, X509Certificate } from "node:crypto";

import forge from "node-forge";

import type { SealKey } from "./seal-key.ts";
import type { SealIdentity } from "./seal/pdf-seal.ts";

/** A service account key file, as Google Cloud gives it (JSON). */
export type GcpCredentials = { client_email: string; private_key: string; token_uri?: string };

export type CloudKmsOptions = {
  /** projects/…/locations/…/keyRings/…/cryptoKeys/…/cryptoKeyVersions/… */
  keyVersion: string;
  credentials: GcpCredentials;
  fetch?: typeof fetch;
  now?: () => Date;
};

export class CloudKmsError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CloudKmsError";
  }
}

const KMS = "https://cloudkms.googleapis.com/v1";
const TIMEOUT_MS = 10_000;

/** Signs digests with a Cloud KMS key version: RSA PKCS#1 v1.5 over SHA-256. */
export function cloudKmsSigner(options: CloudKmsOptions): {
  sign(data: Uint8Array): Promise<Uint8Array>;
  publicKeyPem(): Promise<string>;
} {
  if (!/^projects\/[^/]+\/locations\/[^/]+\/keyRings\/[^/]+\/cryptoKeys\/[^/]+\/cryptoKeyVersions\/[^/]+$/.test(options.keyVersion))
    throw new CloudKmsError("The KMS key must be a full key version name: projects/…/cryptoKeyVersions/N");
  if (!options.credentials?.client_email || !options.credentials?.private_key)
    throw new CloudKmsError("The KMS credentials must be a service account key with client_email and private_key");
  const call = options.fetch ?? fetch;
  const now = options.now ?? (() => new Date());
  let token: { value: string; until: number } | undefined;

  async function accessToken(): Promise<string> {
    if (token && token.until > now().getTime()) return token.value;
    const { client_email, private_key, token_uri = "https://oauth2.googleapis.com/token" } = options.credentials;
    const iat = Math.floor(now().getTime() / 1000);
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: client_email, scope: "https://www.googleapis.com/auth/cloudkms", aud: token_uri, iat, exp: iat + 3600 })}`;
    const jwt = `${unsigned}.${createSign("sha256").update(unsigned).sign(private_key).toString("base64url")}`;
    const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt });
    const answer = await ask(token_uri, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: body.toString() });
    const { access_token, expires_in } = answer as { access_token?: string; expires_in?: number };
    if (!access_token) throw new CloudKmsError("Google gave no access token for the KMS key");
    // Renew a minute early.
    token = { value: access_token, until: now().getTime() + Math.max(0, (expires_in ?? 3600) - 60) * 1000 };
    return access_token;
  }

  async function ask(url: string, init: RequestInit): Promise<unknown> {
    let response: Response;
    try {
      response = await call(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new CloudKmsError(`${new URL(url).host} could not be reached: ${(error as Error).message}`, { cause: error });
    }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new CloudKmsError(`${new URL(url).host} answered ${response.status}: ${text.slice(0, 300)}`);
    }
    return response.json();
  }

  return {
    async sign(data) {
      const digest = createHash("sha256").update(data).digest("base64");
      const answer = (await ask(`${KMS}/${options.keyVersion}:asymmetricSign`, {
        method: "POST",
        headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
        body: JSON.stringify({ digest: { sha256: digest } }),
      })) as { signature?: string };
      if (!answer.signature) throw new CloudKmsError("Cloud KMS gave no signature");
      return new Uint8Array(Buffer.from(answer.signature, "base64"));
    },
    async publicKeyPem() {
      const answer = (await ask(`${KMS}/${options.keyVersion}/publicKey`, {
        method: "GET",
        headers: { authorization: `Bearer ${await accessToken()}` },
      })) as { pem?: string };
      if (!answer.pem) throw new CloudKmsError("Cloud KMS gave no public key");
      return answer.pem;
    },
  };
}

/** The seal key: the certificate chain the authority issued (signing
 * certificate first), and the KMS key it was issued for. Each signature is
 * checked against the certificate before it is used, so a key and a
 * certificate that don't belong together fail loudly instead of sealing
 * files nobody can verify. */
export function cloudKmsSealKey(options: CloudKmsOptions & { certificateChainPem: string }): SealKey {
  const chain = options.certificateChainPem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)?.map((one) => `${one}\n`) ?? [];
  if (!chain.length) throw new CloudKmsError("The seal certificate chain holds no certificate");
  const certificate = new X509Certificate(chain[0]!);
  const signer = cloudKmsSigner(options);
  const identity: SealIdentity = {
    certificateChainPem: chain,
    async sign(data) {
      const signature = await signer.sign(data);
      if (!createVerify("sha256").update(data).verify(certificate.publicKey, signature))
        throw new CloudKmsError("The KMS key's signature does not match the seal certificate: check that the certificate was issued for this key version");
      return signature;
    },
  };
  return { identity: async () => identity };
}

/** A certificate request (PKCS#10, PEM) for a key held elsewhere: the public
 * key, the organization's name as its registration gives it, and a signature
 * made by the key itself. This is what the certificate authority asks for. */
export async function sealCertificateRequest(options: {
  publicKeyPem: string;
  organization: string;
  /** Two letters, e.g. CA. */
  country: string;
  /** The province or state, written out. */
  province?: string;
  locality?: string;
  /** Defaults to the organization. */
  commonName?: string;
  email?: string;
  sign: (data: Uint8Array) => Promise<Uint8Array>;
}): Promise<string> {
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = forge.pki.publicKeyFromPem(options.publicKeyPem);
  csr.setSubject([
    { name: "commonName", value: options.commonName ?? options.organization },
    { name: "organizationName", value: options.organization },
    ...(options.locality ? [{ name: "localityName", value: options.locality }] : []),
    ...(options.province ? [{ name: "stateOrProvinceName", value: options.province }] : []),
    { name: "countryName", value: options.country },
    ...(options.email ? [{ name: "emailAddress", value: options.email }] : []),
  ]);
  // Typed in node-forge's code but not in its type definitions.
  const info = (forge.pki as unknown as { getCertificationRequestInfo(csr: unknown): forge.asn1.Asn1 }).getCertificationRequestInfo(csr);
  const signature = await options.sign(new Uint8Array(Buffer.from(forge.asn1.toDer(info).getBytes(), "binary")));
  const signed = csr as unknown as { certificationRequestInfo: unknown; signatureOid: string; signature: string; siginfo: { algorithmOid: string } };
  signed.certificationRequestInfo = info;
  signed.signatureOid = forge.pki.oids.sha256WithRSAEncryption!;
  signed.siginfo.algorithmOid = forge.pki.oids.sha256WithRSAEncryption!;
  signed.signature = Buffer.from(signature).toString("binary");
  const pem = forge.pki.certificationRequestToPem(csr);
  // Read it back and check the signature, so a request the authority would refuse never leaves here.
  const back = forge.pki.certificationRequestFromPem(pem);
  if (!back.verify()) throw new CloudKmsError("The certificate request's signature does not match its public key");
  return pem;
}
