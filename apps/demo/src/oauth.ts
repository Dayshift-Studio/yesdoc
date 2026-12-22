// What the OAuth side of the connector keeps: the assistants (clients) that
// registered, the one-time codes a business approved, and the tokens those
// were traded for. Only hashes of codes and tokens are kept.
//
// The flow is OAuth 2.1 as the Model Context Protocol asks for it: public
// clients that register themselves, the authorization code grant with PKCE
// (S256), and refresh tokens that are replaced each time they are used.
//
// Every check-then-write is one method (`useCode`, `useRefresh`), so a store
// that runs each call as one transaction stays correct.

import { createHash, randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Accounts } from "./accounts.ts";

export type OAuthClient = {
  id: string;
  name: string;
  redirectUris: string[];
  createdAt: string;
};

/** A business said yes: this code can be traded once for tokens. */
export type OAuthCode = {
  hash: string;
  clientId: string;
  account: string;
  redirectUri: string;
  /** The PKCE challenge (S256) the token request must answer. */
  challenge: string;
  resource?: string;
  expiresAt: string;
};

export type OAuthToken = {
  hash: string;
  kind: "access" | "refresh";
  clientId: string;
  account: string;
  /** Tokens that came from one approval share a grant, so they can be ended together. */
  grant: string;
  createdAt: string;
  expiresAt: string;
};

/** An assistant a business connected, for the business to see and disconnect. */
export type OAuthGrant = { grant: string; clientId: string; clientName: string; since: string };

export interface OAuthStore {
  addClient(client: OAuthClient): Promise<void>;
  client(id: string): Promise<OAuthClient | undefined>;
  /** How many clients registered since a time. */
  countClientsSince(since: string): Promise<number>;
  putCode(code: OAuthCode): Promise<void>;
  /** Uses a code up and returns it. Nothing the second time, or once it has run out. */
  useCode(hash: string, now: string): Promise<OAuthCode | undefined>;
  putToken(token: OAuthToken): Promise<void>;
  /** An access token that still holds. */
  access(hash: string, now: string): Promise<OAuthToken | undefined>;
  /** Uses a refresh token up and returns it. Nothing the second time, or once it has run out. */
  useRefresh(hash: string, now: string): Promise<OAuthToken | undefined>;
  /** The assistants one business has connected, newest first. */
  grants(account: string, now: string): Promise<OAuthGrant[]>;
  /** Ends a grant: every token from that approval stops working. Only the business it belongs to can. */
  endGrant(account: string, grant: string): Promise<void>;
}

export function memoryOAuth(): OAuthStore {
  const clients = new Map<string, OAuthClient>();
  const codes = new Map<string, OAuthCode>();
  let tokens: OAuthToken[] = [];
  return {
    addClient: async (client) => void clients.set(client.id, { ...client }),
    client: async (id) => clients.get(id),
    countClientsSince: async (since) => [...clients.values()].filter((client) => client.createdAt > since).length,
    putCode: async (code) => void codes.set(code.hash, { ...code }),
    async useCode(hash, now) {
      const code = codes.get(hash);
      codes.delete(hash);
      return code && code.expiresAt >= now ? code : undefined;
    },
    putToken: async (token) => void tokens.push({ ...token }),
    access: async (hash, now) => tokens.find((token) => token.hash === hash && token.kind === "access" && token.expiresAt >= now),
    async useRefresh(hash, now) {
      const token = tokens.find((one) => one.hash === hash && one.kind === "refresh");
      tokens = tokens.filter((one) => one !== token && !(token && one.account === token.account && one.grant === token.grant && one.kind === "access" && one.expiresAt < now));
      return token && token.expiresAt >= now ? token : undefined;
    },
    async grants(account, now) {
      const live = tokens.filter((token) => token.account === account && token.kind === "refresh" && token.expiresAt >= now);
      const byGrant = new Map<string, OAuthToken>();
      for (const token of live) if (!byGrant.has(token.grant) || byGrant.get(token.grant)!.createdAt > token.createdAt) byGrant.set(token.grant, token);
      return [...byGrant.values()]
        .map((token) => ({ grant: token.grant, clientId: token.clientId, clientName: clients.get(token.clientId)?.name ?? "An assistant", since: token.createdAt }))
        .sort((a, b) => (a.since < b.since ? 1 : -1));
    },
    async endGrant(account, grant) {
      tokens = tokens.filter((token) => !(token.account === account && token.grant === grant));
    },
  };
}

/** Keeps them in the same SQLite file as the reference store. */
export function sqliteOAuth(db: DatabaseSync): OAuthStore {
  db.exec(`CREATE TABLE IF NOT EXISTS host_oauth_clients (id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS host_oauth_codes (hash TEXT PRIMARY KEY, body TEXT NOT NULL, expires_at TEXT NOT NULL) STRICT;
    CREATE TABLE IF NOT EXISTS host_oauth_tokens (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, client_id TEXT NOT NULL, account TEXT NOT NULL, grant_id TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL) STRICT;
    CREATE INDEX IF NOT EXISTS host_oauth_tokens_account ON host_oauth_tokens (account, grant_id)`);
  const token = (row: Record<string, unknown> | undefined): OAuthToken | undefined =>
    row
      ? { hash: String(row.hash), kind: row.kind as OAuthToken["kind"], clientId: String(row.client_id), account: String(row.account), grant: String(row.grant_id), createdAt: String(row.created_at), expiresAt: String(row.expires_at) }
      : undefined;
  return {
    async addClient(client) {
      db.prepare("INSERT INTO host_oauth_clients (id, name, redirect_uris, created_at) VALUES (?, ?, ?, ?)").run(client.id, client.name, JSON.stringify(client.redirectUris), client.createdAt);
    },
    async client(id) {
      const row = db.prepare("SELECT * FROM host_oauth_clients WHERE id = ?").get(id);
      return row ? { id: String(row.id), name: String(row.name), redirectUris: JSON.parse(String(row.redirect_uris)) as string[], createdAt: String(row.created_at) } : undefined;
    },
    async countClientsSince(since) {
      return Number(db.prepare("SELECT COUNT(*) AS n FROM host_oauth_clients WHERE created_at > ?").get(since)?.n ?? 0);
    },
    async putCode(code) {
      db.prepare("INSERT INTO host_oauth_codes (hash, body, expires_at) VALUES (?, ?, ?)").run(code.hash, JSON.stringify(code), code.expiresAt);
    },
    async useCode(hash, now) {
      const row = db.prepare("DELETE FROM host_oauth_codes WHERE hash = ? RETURNING body, expires_at").get(hash);
      return row && String(row.expires_at) >= now ? (JSON.parse(String(row.body)) as OAuthCode) : undefined;
    },
    async putToken(t) {
      db.prepare("INSERT INTO host_oauth_tokens (hash, kind, client_id, account, grant_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(t.hash, t.kind, t.clientId, t.account, t.grant, t.createdAt, t.expiresAt);
    },
    async access(hash, now) {
      return token(db.prepare("SELECT * FROM host_oauth_tokens WHERE hash = ? AND kind = 'access' AND expires_at >= ?").get(hash, now));
    },
    async useRefresh(hash, now) {
      const used = token(db.prepare("DELETE FROM host_oauth_tokens WHERE hash = ? AND kind = 'refresh' RETURNING *").get(hash));
      if (used) db.prepare("DELETE FROM host_oauth_tokens WHERE account = ? AND grant_id = ? AND kind = 'access' AND expires_at < ?").run(used.account, used.grant, now);
      return used && used.expiresAt >= now ? used : undefined;
    },
    async grants(account, now) {
      const rows = db
        .prepare(
          `SELECT t.grant_id, t.client_id, MIN(t.created_at) AS since, c.name FROM host_oauth_tokens t LEFT JOIN host_oauth_clients c ON c.id = t.client_id
           WHERE t.account = ? AND t.kind = 'refresh' AND t.expires_at >= ? GROUP BY t.grant_id ORDER BY since DESC`,
        )
        .all(account, now);
      return rows.map((row) => ({ grant: String(row.grant_id), clientId: String(row.client_id), clientName: row.name ? String(row.name) : "An assistant", since: String(row.since) }));
    },
    async endGrant(account, grant) {
      db.prepare("DELETE FROM host_oauth_tokens WHERE account = ? AND grant_id = ?").run(account, grant);
    },
  };
}

// The rules of the flow, with no HTTP in them. The app turns what these
// return into responses.


const CODE_MS = 5 * 60_000;
const ACCESS_MS = 60 * 60_000;
const REFRESH_MS = 60 * 24 * 60 * 60_000;
const CLIENTS_PER_HOUR = 60;

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
const secret = () => randomBytes(32).toString("base64url");

/** A redirect address an assistant may register: https, or this computer (a desktop app listening locally). */
export function redirectOk(uri: unknown): uri is string {
  if (typeof uri !== "string" || uri.length > 500) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}

/** A request to connect that holds up: the client is known and the redirect is one it registered. */
export type ConnectRequest = { client: OAuthClient; redirectUri: string; state?: string; challenge: string; resource?: string };

function consentBinding(request: ConnectRequest, scope: string) {
  return hashOf(JSON.stringify([request.challenge, request.state, request.resource, scope]));
}

export type TokenReply = { status: number; body: Record<string, unknown> };

export function createOAuth(options: { store: OAuthStore; accounts?: Accounts; publicUrl: string; now: () => Date }) {
  const { store, now } = options;
  const issuer = options.publicUrl;
  const resource = `${issuer}/mcp`;
  const iso = (ms = 0) => new Date(now().getTime() + ms).toISOString();
  // Refresh keeps the original token owner. Resolve current ownership for both
  // actions, including approvals issued before guest adoption was visible.
  const grantOwners = (account: string) => options.accounts?.grantOwners?.(account) ?? [account];
  const bad = (error: string, error_description: string, status = 400): TokenReply => ({ status, body: { error, error_description } });

  /** Where the client is sent back to, with the answer in the query. */
  function back(request: { redirectUri: string; state?: string }, answer: Record<string, string>) {
    const url = new URL(request.redirectUri);
    for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
    if (request.state !== undefined) url.searchParams.set("state", request.state);
    url.searchParams.set("iss", issuer);
    return url.toString();
  }

  async function issue(clientId: string, account: string, grant: string, grantedAt?: string): Promise<TokenReply> {
    const access = secret();
    const refresh = secret();
    const createdAt = iso();
    await store.putToken({ hash: hashOf(access), kind: "access", clientId, account, grant, createdAt, expiresAt: iso(ACCESS_MS) });
    await store.putToken({ hash: hashOf(refresh), kind: "refresh", clientId, account, grant, createdAt: grantedAt ?? createdAt, expiresAt: iso(REFRESH_MS) });
    return { status: 200, body: { access_token: access, token_type: "Bearer", expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: SCOPE } };
  }

  return {
    resource,
    /** RFC 9728: where to get a token for /mcp. */
    resourceMetadata: () => ({ resource, authorization_servers: [issuer], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: "yesdoc" }),
    /** RFC 8414: how to get one. */
    serverMetadata: () => ({
      issuer,
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}/oauth/token`,
      registration_endpoint: `${issuer}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [SCOPE],
      authorization_response_iss_parameter_supported: true,
    }),

    /** RFC 7591: an assistant introduces itself. It gets an id and no secret. */
    async register(body: unknown): Promise<TokenReply> {
      const asked = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
      if (!asked) return bad("invalid_client_metadata", "Send the client's metadata as a JSON object.");
      const uris = asked.redirect_uris;
      if (!Array.isArray(uris) || uris.length < 1 || uris.length > 10) return bad("invalid_redirect_uri", "Give between 1 and 10 redirect_uris.");
      if (!uris.every(redirectOk)) return bad("invalid_redirect_uri", "Each redirect URI must be https, or http on localhost, with no fragment.");
      const method = asked.token_endpoint_auth_method;
      if (method !== undefined && method !== "none") return bad("invalid_client_metadata", "Only public clients are taken: token_endpoint_auth_method must be none.");
      if ((await store.countClientsSince(iso(-60 * 60_000))) >= CLIENTS_PER_HOUR) return bad("temporarily_unavailable", "Too many clients registered in the last hour. Try again later.", 429);
      // The name is shown to a person on the consent page, so it is kept to one plain line.
      const name = (typeof asked.client_name === "string" ? asked.client_name : "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 80) || "An assistant";
      const client: OAuthClient = { id: randomBytes(16).toString("base64url"), name, redirectUris: uris, createdAt: iso() };
      await store.addClient(client);
      return {
        status: 201,
        body: {
          client_id: client.id,
          client_name: client.name,
          redirect_uris: client.redirectUris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          client_id_issued_at: Math.floor(now().getTime() / 1000),
        },
      };
    },

    /** Reads a request to connect. A request that names no known client and redirect is
     * answered on the page (`problem`); any other fault goes back to the client (`redirect`). */
    async connect(params: URLSearchParams): Promise<{ request: ConnectRequest } | { problem: string } | { redirect: string }> {
      const client = await store.client(params.get("client_id") ?? "");
      if (!client) return { problem: "The assistant that sent you here is not one this install knows. Remove the connector in the assistant and add it again." };
      const redirectUri = params.get("redirect_uri") ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : "");
      if (!client.redirectUris.includes(redirectUri)) return { problem: "The assistant asked to be sent back to an address it did not register, so nothing was connected." };
      const state = params.get("state") ?? undefined;
      const fault = (error: string, error_description: string) => ({ redirect: back({ redirectUri, state }, { error, error_description }) });
      if (params.get("response_type") !== "code") return fault("unsupported_response_type", "Only response_type=code is supported.");
      const challenge = params.get("code_challenge") ?? "";
      if (params.get("code_challenge_method") !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return fault("invalid_request", "PKCE is required: send code_challenge with code_challenge_method=S256.");
      const asked = params.get("resource") ?? undefined;
      if (asked !== undefined && asked.replace(/\/+$/, "") !== resource && asked.replace(/\/+$/, "") !== issuer) return fault("invalid_target", `This server only gives access to ${resource}.`);
      return { request: { client, redirectUri, state, challenge, resource: asked } };
    },

    // Use the existing atomic, expiring code store. Consent handles have
    // a distinct namespace and can never be exchanged for tokens.
    async consent(request: ConnectRequest, account: string, scope: string) {
      const handle = secret();
      await store.putCode({
        hash: "consent:" + hashOf(handle), clientId: request.client.id, account,
        redirectUri: request.redirectUri, challenge: consentBinding(request, scope), expiresAt: iso(15 * 60_000),
      });
      return handle;
    },
    async consumeConsent(handle: string, request: ConnectRequest, account: string, scope: string) {
      if (!handle) return false;
      const shown = await store.useCode("consent:" + hashOf(handle), iso());
      return !!shown && shown.account === account && shown.clientId === request.client.id &&
        shown.redirectUri === request.redirectUri && shown.challenge === consentBinding(request, scope);
    },

    /** The business said yes. Returns where to send them, carrying a one-time code. */
    async approve(request: ConnectRequest, account: string): Promise<string> {
      const code = secret();
      await store.putCode({ hash: hashOf(code), clientId: request.client.id, account, redirectUri: request.redirectUri, challenge: request.challenge, resource: request.resource, expiresAt: iso(CODE_MS) });
      return back(request, { code });
    },

    /** The business said no. */
    deny: (request: ConnectRequest) => back(request, { error: "access_denied", error_description: "The business did not allow it." }),

    /** The token endpoint: a code, or a refresh token, traded for tokens. */
    async token(form: URLSearchParams): Promise<TokenReply> {
      const grantType = form.get("grant_type");
      const clientId = form.get("client_id") ?? "";
      if (grantType === "authorization_code") {
        const code = await store.useCode(hashOf(form.get("code") ?? ""), iso());
        if (!code) return bad("invalid_grant", "That code is wrong, was already used, or has run out.");
        if (code.clientId !== clientId) return bad("invalid_grant", "That code was given to another client.");
        if (code.redirectUri !== (form.get("redirect_uri") ?? code.redirectUri)) return bad("invalid_grant", "redirect_uri is not the one the code was sent to.");
        const verifier = form.get("code_verifier") ?? "";
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || createHash("sha256").update(verifier).digest("base64url") !== code.challenge)
          return bad("invalid_grant", "code_verifier does not answer the code_challenge.");
        const asked = form.get("resource");
        if (asked !== null && code.resource !== undefined && asked !== code.resource) return bad("invalid_target", "resource is not the one that was approved.");
        return issue(code.clientId, code.account, randomBytes(12).toString("base64url"));
      }
      if (grantType === "refresh_token") {
        // A refresh token works once: each use hands back the next one.
        const used = await store.useRefresh(hashOf(form.get("refresh_token") ?? ""), iso());
        if (!used) return bad("invalid_grant", "That refresh token is wrong, was already used, or has run out.");
        if (used.clientId !== clientId) return bad("invalid_grant", "That refresh token was given to another client.");
        return issue(used.clientId, used.account, used.grant, used.createdAt);
      }
      return bad("unsupported_grant_type", "Use authorization_code or refresh_token.");
    },

    /** The business an access token speaks for, if the token holds. */
    async accountFor(bearer: string): Promise<string | undefined> {
      return bearer ? (await store.access(hashOf(bearer), iso()))?.account : undefined;
    },

    /** The approval an access token came from, if the token holds. */
    async grantFor(bearer: string): Promise<string | undefined> {
      return bearer ? (await store.access(hashOf(bearer), iso()))?.grant : undefined;
    },

    /** The name the assistant holding this token registered with, if the token holds. */
    async clientNameFor(bearer: string): Promise<string | undefined> {
      const token = bearer ? await store.access(hashOf(bearer), iso()) : undefined;
      return token ? (await store.client(token.clientId))?.name : undefined;
    },

    async grants(account: string) {
      const at = iso();
      const lists = await Promise.all((await grantOwners(account)).map(owner => store.grants(owner, at)));
      return lists.flat().sort((a, b) => b.since.localeCompare(a.since));
    },
    async endGrant(account: string, grant: string) {
      await Promise.all((await grantOwners(account)).map(owner => store.endGrant(owner, grant)));
    },
  };
}

/** The one thing a token allows: what the connector does. */
export const SCOPE = "documents";

export type OAuth = ReturnType<typeof createOAuth>;
