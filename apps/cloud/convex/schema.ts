// What yesdoc keeps, as Convex tables. The first five are the core's `Store`
// (packages/core/src/store.ts); the rest are the demo host's own lists.
// Anything a sender or a reader wrote is kept as a JSON string, never as a
// Convex object: their ids may start with "_" or "$", which Convex field
// names may not.

import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  versions: defineTable({ docId: v.string(), n: v.number(), bytes: v.string(), fingerprint: v.string() }).index("by_doc", ["docId", "n"]),
  log: defineTable({
    docId: v.string(),
    seq: v.number(),
    at: v.string(),
    kind: v.string(),
    /** The line's data as canonical JSON. */
    data: v.string(),
    prev: v.string(),
    hash: v.string(),
  }).index("by_doc", ["docId", "seq"]).index("by_doc_kind", ["docId", "kind", "seq"]),
  /** One content address space. Older data keeps its bytes in the original row. */
  blobs: defineTable(v.union(
    v.object({ sha256: v.string(), part: v.number(), parts: v.number(), bytes: v.bytes() }),
    v.object({ sha256: v.string(), part: v.number(), parts: v.number(), file: v.id("_storage"), size: v.number() }),
  )).index("by_sha", ["sha256", "part"]),
  challenges: defineTable({
    id: v.string(),
    docId: v.string(),
    n: v.number(),
    fingerprint: v.string(),
    to: v.string(),
    codeHash: v.string(),
    expiresAt: v.number(),
    maxTries: v.number(),
    tries: v.number(),
    usedAt: v.optional(v.number()),
  }).index("by_challenge", ["id"]),
  seals: defineTable({ sha256: v.string(), docId: v.string(), n: v.number(), sealedAt: v.string(), final: v.optional(v.boolean()) }).index("by_sha", ["sha256"]),
  usageDays: defineTable({
    day: v.string(), bytes: v.number(), agreements: v.number(), changes: v.number(), interim: v.number(),
    invoices: v.number(), receipts: v.number(), paid: v.number(), fileBytes: v.optional(v.number()),
  }).index("by_day", ["day"]),
  sealTerms: defineTable({ start: v.string(), attempted: v.number(), returned: v.number(), errors: v.number() })
    .index("by_start", ["start"]),
  // A successful provider response still holds the revision until the PDF commits.
  sealReservations: defineTable({ term: v.id("sealTerms"), docId: v.string(), head: v.string(), returned: v.boolean() })
    .index("by_revision", ["docId", "head"]),

  hookDeliveries: defineTable({
    owner: v.string(), docId: v.string(), route: v.string(), event: v.string(), at: v.string(),
    ask: v.optional(v.number()), attempt: v.number(), state: v.string(), status: v.optional(v.number()),
  }),
  /** Assistants that asked to be woken when a client does something. The secret signs each post, so it is kept as given. */
  hostEventSubs: defineTable({
    id: v.string(), owner: v.string(), grant: v.string(), name: v.string(), docId: v.optional(v.string()),
    url: v.string(), secret: v.string(), expiresAt: v.string(),
  }).index("by_sub", ["id"]).index("by_owner", ["owner"]),
  /** Callback addresses tried in the last hour, so an account can't have many strangers posted to. */
  hostEventChecks: defineTable({ owner: v.string(), at: v.string() }).index("by_owner", ["owner", "at"]),
  hostDocs: defineTable({ docId: v.string(), createdAt: v.string(), owner: v.string(), delivery: v.optional(v.string()),
    /** Reminders the sender turned on, as JSON, and when the next is due. Both or neither. */
    reminders: v.optional(v.string()), remindAt: v.optional(v.string()) })
    .index("by_doc", ["docId"])
    .index("by_remind", ["remindAt"])
    .index("by_created", ["createdAt"])
    .index("by_owner", ["owner", "createdAt"]),
  /** Payment reminders the sender turned on for a signed agreement: `row` is JSON, `dueAt` when a run next reads it. */
  hostPayReminders: defineTable({ docId: v.string(), dueAt: v.string(), row: v.string() })
    .index("by_doc", ["docId"])
    .index("by_due", ["dueAt"]),
  // Anything else a daily run comes back to, by what it is for.
  hostDueRows: defineTable({ kind: v.string(), docId: v.string(), dueAt: v.string(), row: v.string() })
    .index("by_doc", ["kind", "docId"])
    .index("by_due", ["kind", "dueAt"]),
  hostAccounts: defineTable({ id: v.string(), email: v.string(), createdAt: v.string(), mergedInto: v.optional(v.string()) })
    .index("by_created", ["createdAt"])
    .index("by_account", ["id"])
    .index("by_email", ["email"])
    .index("by_merged_into", ["mergedInto"]),
  hostSignInLinks: defineTable({ hash: v.string(), email: v.string(), createdAt: v.string(), expiresAt: v.string(), used: v.boolean(), code: v.optional(v.string()), misses: v.optional(v.number()) })
    .index("by_hash", ["hash"])
    .index("by_created", ["createdAt"])
    .index("by_email", ["email", "createdAt"]),
  hostProposals: defineTable({
    id: v.string(),
    kind: v.string(),
    docId: v.optional(v.string()),
    baseRev: v.optional(v.number()),
    /** The proposed document as JSON. */
    input: v.string(),
    note: v.string(),
    at: v.string(),
    status: v.string(),
    sentDocId: v.optional(v.string()),
    owner: v.string(),
  })
    .index("by_proposal", ["id"])
    .index("by_owner", ["owner", "status", "at"]),
  /** Agreements an assistant is building live. `body` is the whole draft as JSON; `rev` is kept beside it to save only on top of the revision read. */
  hostScreens: defineTable({ token: v.string(), code: v.string(), createdAt: v.string(), draftId: v.optional(v.string()), owner: v.optional(v.string()), heard: v.optional(v.number()) })
    .index("by_token", ["token"])
    .index("by_code", ["code", "createdAt"])
    .index("by_owner", ["owner"]),
  /** The brand each business uses now: the id of a brand blob. */
  hostBrands: defineTable({ owner: v.string(), brand: v.string(), at: v.string() }).index("by_owner", ["owner"]),
  /** What each business chose about its usual agreements (a name, forget, a draft that changes one): one row per usual, `body` the choice as JSON. The usuals themselves are learned from what it sent. */
  hostUsuals: defineTable({ owner: v.string(), key: v.string(), body: v.string() }).index("by_usual", ["owner", "key"]),
  hostDrafts: defineTable({ id: v.string(), owner: v.string(), rev: v.number(), createdAt: v.string(), body: v.string() })
    .index("by_draft", ["id"])
    .index("by_owner", ["owner", "createdAt"]),
  hostWaitingSends: defineTable({
    statusHash: v.string(),
    confirmHash: v.string(),
    /** The posted document as JSON. */
    input: v.string(),
    senderEmail: v.string(),
    createdAt: v.string(),
    expiresAt: v.string(),
    docId: v.optional(v.string()),
    mailed: v.optional(v.boolean()),
    mailUntil: v.optional(v.string()),
  })
    .index("by_status", ["statusHash"])
    .index("by_confirm", ["confirmHash"])
    .index("by_doc_expiry", ["docId", "expiresAt"])
    .index("by_created", ["createdAt"])
    .index("by_sender", ["senderEmail", "createdAt"]),
  /** Each person's desk for their own agent: agreements sent to them ("sent"), questions they asked it ("ask"), when it last checked ("seen"). */
  hostDesk: defineTable({ email: v.string(), kind: v.string(), ref: v.string(), at: v.string(), body: v.string() })
    .index("by_ref", ["email", "kind", "ref"])
    .index("by_at", ["email", "kind", "at"]),
  /** Notes a reader's own assistant left for them. Found only by the hash of the reader's private key. */
  hostReaderNotes: defineTable({
    keyHash: v.string(),
    docId: v.string(),
    createdAt: v.string(),
    /** The whole set as JSON: its notes name part and line ids the sender chose. */
    body: v.string(),
  })
    .index("by_key", ["keyHash"])
    .index("by_doc", ["docId", "createdAt"]),
  /** YesDoc's plain read of an agreement, one per wording: `readKey` is a hash of what the model read, `body` the read as JSON. */
  hostPlainReads: defineTable({ readKey: v.string(), body: v.string() }).index("by_key", ["readKey"]),
  /** Retired 2026-12-07 with agent signing (people always sign). Kept so any rows already stored still match; nothing reads or writes them. */
  hostPermissions: defineTable({ id: v.string(), keyHash: v.string(), body: v.string() })
    .index("by_permission", ["id"])
    .index("by_key", ["keyHash"]),
  /** Retired with hostPermissions. */
  hostPermissionUses: defineTable({ id: v.string(), permissionId: v.string(), docId: v.string(), senderKey: v.string(), addsCents: v.number(), at: v.string() })
    .index("by_use", ["id"])
    .index("by_permission", ["permissionId", "at"]),
  /** The connector's OAuth side: assistants that registered, codes a business approved, and tokens. Only hashes of codes and tokens. */
  hostOAuthClients: defineTable({ id: v.string(), name: v.string(), redirectUris: v.array(v.string()), createdAt: v.string() })
    .index("by_client", ["id"])
    .index("by_created", ["createdAt"]),
  hostOAuthCodes: defineTable({
    hash: v.string(),
    clientId: v.string(),
    account: v.string(),
    redirectUri: v.string(),
    challenge: v.string(),
    resource: v.optional(v.string()),
    expiresAt: v.string(),
  }).index("by_hash", ["hash"]),
  hostOAuthTokens: defineTable({
    hash: v.string(),
    kind: v.union(v.literal("access"), v.literal("refresh")),
    clientId: v.string(),
    account: v.string(),
    grant: v.string(),
    createdAt: v.string(),
    expiresAt: v.string(),
  })
    .index("by_hash", ["hash"])
    .index("by_account", ["account", "grant"]),
});
