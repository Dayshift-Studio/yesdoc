// Signing within limits, on the reader's connector. A person's own assistant
// asks for a standing permission; the person signs it themselves with the
// code emailed to them; from then on the assistant can sign agreements the
// sender lets an agent sign, only inside the limits the person set. The
// person is emailed each time, with a link to undo it (when the sender
// allows) and a link to revoke the permission.
//
// The assistant holds a key, which only works once the person has signed
// the permission. The key is the assistant's identity: yesdoc keeps only its
// hash. Every limit is checked by the signing service on its own copy of the
// agreement; nothing the assistant says about an agreement counts.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import {
  checkRules,
  maskEmail,
  money,
  sayTime,
  permissionDoc,
  permissionRules,
  permissionSays,
  suggestedRules,
  YesdocError,
  type AgentContext,
  type Answers,
  type Miss,
  type Permission,
  type PermissionRules,
  type SigningService,
} from "@yesdoc/core";

import type { DocIndex } from "./docs.ts";
import type { PermissionRecord, Permissions } from "./permissions.ts";
import type { ToolResult } from "./rpc.ts";

/** Documents that are permissions belong to no business. */
export const PERMISSIONS_OWNER = "yesdoc:permissions";
/** How many of a business's documents are looked through to see whether a person signed with it before. */
const KNOWN_LOOKBACK = 200;
const DAY = 24 * 60 * 60 * 1000;
const DOC_ID = "[A-Za-z0-9_-]{22}";

export type AgentSigningOptions = {
  service: SigningService;
  permissions: Permissions;
  docs: DocIndex;
  publicUrl: string;
  /** Signs the undo and revoke links in the emails. */
  secret: string | Uint8Array;
  /** Emails the person. Without it, the assistant is the one to tell them. */
  mail?: (to: string, subject: string, text: string) => Promise<void>;
  now?: () => Date;
};

const keyHash = (key: string) => createHash("sha256").update(`yesdoc-agent-key:${key}`).digest("hex");
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function createAgentSigning(options: AgentSigningOptions) {
  const { service, permissions, docs, publicUrl } = options;
  const now = options.now ?? (() => new Date());
  const linkOf = (docId: string) => `${publicUrl}/d/${docId}`;

  const said = (text: string, structured?: Record<string, unknown>): ToolResult => ({ content: [{ type: "text", text }], ...(structured ? { structuredContent: structured } : {}) });
  const refused = (text: string, structured?: Record<string, unknown>): ToolResult => ({ ...said(text, structured), isError: true });

  const token = (what: string) => createHmac("sha256", options.secret).update(`yesdoc-agent-signing:${what}`).digest("base64url").slice(0, 22);
  const tokenOk = (what: string, given: string) => {
    const want = Buffer.from(token(what));
    const got = Buffer.from(String(given));
    return want.length === got.length && timingSafeEqual(want, got);
  };
  const revokeLink = (permissionId: string) => `${publicUrl}/p/${permissionId}/revoke/${token(`revoke:${permissionId}`)}`;
  const undoLink = (docId: string) => `${publicUrl}/d/${docId}/undo/${token(`undo:${docId}`)}`;

  const LIMITS = {
    type: "object",
    description:
      "The limits, if your person said any. Anything left out takes the suggested value: only businesses they already signed with, new agreements and change orders, $250 for one agreement, $1,000 a month, 2 a day from one business, for 6 months. Money is in cents.",
    properties: {
      senders: { description: `"known" (only businesses they already signed with), or "any".`, enum: ["known", "any"] },
      kinds: { type: "array", items: { enum: ["new", "change"] }, description: "New agreements, change orders to signed ones, or both." },
      currency: { type: "string", description: "Three capital letters, such as CAD." },
      perAgreementCents: { type: "integer" },
      perMonthCents: { type: "integer" },
      perSenderPerDay: { type: "integer" },
      endsOn: { type: "string", description: "YYYY-MM-DD, at most a year out." },
    },
    additionalProperties: false,
  };
  const KEY = { type: "string", description: "The permission key ask_for_permission gave you. Keep it to yourself: it is how YesDoc knows it is you." };

  const tools = [
    {
      name: "ask_for_permission",
      title: "Ask your person for a standing permission to sign for them",
      description:
        "Only when your person asks you to handle small agreements for them (renewals, reorders, bookings) without asking each time. Makes a standing permission for them to read and sign themselves, with the limits they choose. Give them the link: they sign it with a code emailed to them. Until they do, nothing can be signed. Keep the key it returns; it is yours alone.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", description: "Your person's name." },
          email: { type: "string", description: "The address agreements are sent to them at. Only agreements sent to this address can be signed under the permission." },
          agent_name: { type: "string", description: "What to call you on the permission and on each certificate, such as Claude or ChatGPT." },
          limits: LIMITS,
        },
        required: ["name", "email", "agent_name"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "sign_within_permission",
      title: "Sign an agreement for your person, within their permission",
      description:
        "Signs an agreement for your person, only if the sender lets an agent sign it and it is inside every limit of the permission they signed. YesDoc checks each limit on its own copy; if one misses, nothing is signed and you are told which, so you can tell them. With check_only, nothing is signed: you hear whether it could be. Your person is emailed each time you sign. Never sign anything they haven't asked you to handle.",
      inputSchema: {
        type: "object",
        properties: {
          link: { type: "string", description: `The agreement's link (${publicUrl}/d/...).` },
          permission_key: KEY,
          answers: { type: "object", description: "The choices to sign with, as for try_answers. Leave the sender's own picks unless your person said otherwise." },
          check_only: { type: "boolean", description: "Only say whether you could sign it." },
        },
        required: ["link", "permission_key"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
    {
      name: "stop_signing_for_me",
      title: "Revoke the standing permission",
      description: "When your person says to stop: revokes the permission at once. Nothing already signed changes. After this you can't sign anything for them until they sign a new one.",
      inputSchema: { type: "object", properties: { permission_key: KEY }, required: ["permission_key"], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
  ];

  const instructions =
    "If your person gave you a standing permission (ask_for_permission, which they sign themselves), you can sign agreements for them with sign_within_permission, but only where the sender allows an agent and only inside their limits; YesDoc checks every limit and refuses otherwise. Sign only what they asked you to handle, tell them in a line each time, and stop when they say so (stop_signing_for_me).";

  /** The permission behind a key, once the person has signed it. */
  async function held(key: unknown): Promise<{ record: PermissionRecord; permission?: Permission; waiting?: string }> {
    const record = typeof key === "string" && key ? await permissions.byKey(keyHash(key)) : undefined;
    if (!record) throw new YesdocError("no_permission", "That key isn't a permission. Ask your person whether they want to give you one (ask_for_permission).");
    if (record.signed) return { record, permission: { ...record, signed: record.signed } };
    // Not signed yet as far as the host knows: look at the permission document itself.
    const { doc, state } = await service.doc(record.id);
    if (state.status !== "signed" || !state.signed) return { record, waiting: linkOf(record.id) };
    if (doc.signers[0]!.email.trim().toLowerCase() !== record.holder.email.trim().toLowerCase()) throw new YesdocError("no_permission", "That permission was not signed by the person it names.");
    const signed = { docId: record.id, n: state.signed.n, sealed: state.signed.sealed, at: state.signed.at, proof: `A code sent to ${maskEmail(record.holder.email)}` };
    // The limits are what the person picked on the permission they signed, not what was suggested.
    const rules = permissionRules(await service.version(record.id, state.signed.n), record.rules);
    const active = (await permissions.activate(record.id, signed, rules)) ?? record;
    return { record: active, permission: { ...active, signed: active.signed ?? signed } };
  }

  /** Has the person signed an agreement from this business before? Read from the agreements themselves. */
  async function signedWithBefore(owner: string | undefined, email: string, except: string): Promise<boolean> {
    if (!owner || owner === PERMISSIONS_OWNER) return false;
    const want = email.trim().toLowerCase();
    for (const docId of await docs.list(KNOWN_LOOKBACK, owner)) {
      if (docId === except) continue;
      const { doc, state } = await service.doc(docId);
      if (state.signed && doc.signers.some((one) => one.email.trim().toLowerCase() === want)) return true;
    }
    return false;
  }

  function windows() {
    const at = now();
    const monthStart = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1)).toISOString();
    return { at: at.toISOString(), monthStart, dayAgo: new Date(at.getTime() - DAY).toISOString() };
  }

  const needsPerson = (misses: Miss[], docId: string) =>
    `This one needs your person: ${misses.map((one) => one.says).join(" ")} Tell them in a line, and give them the link to sign it themselves: ${linkOf(docId)}`;

  async function askForPermission(args: Record<string, unknown>): Promise<ToolResult> {
    const name = typeof args.name === "string" ? oneLine(args.name) : "";
    const email = typeof args.email === "string" ? args.email.trim() : "";
    const agentName = typeof args.agent_name === "string" ? oneLine(args.agent_name).slice(0, 60) : "";
    if (!name || !email || !agentName) return refused("Give your person's name, the address agreements reach them at, and what to call you.");
    const today = now().toISOString().slice(0, 10);
    const given = args.limits && typeof args.limits === "object" && !Array.isArray(args.limits) ? (args.limits as Record<string, unknown>) : {};
    const rules = { ...suggestedRules(today, typeof given.currency === "string" ? given.currency : "CAD"), ...given } as PermissionRules;
    const wrong = checkRules(rules, today);
    if (wrong.length) return refused(`The limits need fixing:\n${wrong.map((one) => `- ${one.rule}: ${one.says}`).join("\n")}`, { ok: false, problems: wrong });
    const { id: _id, ...input } = permissionDoc({ id: "permission", holder: { name, email }, agentLabel: agentName, rules, today });
    let docId: string;
    try {
      ({ docId } = await service.create(input, "A standing permission, asked for by the person's own assistant"));
    } catch (problem) {
      if (problem instanceof YesdocError) return refused(problem.message, { code: problem.code });
      throw problem;
    }
    await docs.add(docId, now().toISOString(), PERMISSIONS_OWNER);
    const key = randomBytes(32).toString("base64url");
    await permissions.put({ id: docId, keyHash: keyHash(key), holder: { name, email }, agent: { id: `key:${keyHash(key).slice(0, 16)}`, label: agentName }, rules, createdAt: now().toISOString() });
    return said(
      [
        "Where your host draws it, your person now sees the permission right here: each limit is a question with a suggested answer picked, which they keep or change, then they sign it themselves with a code emailed to them. The limits are what they pick, not what you asked for.",
        `If nothing is drawn, give them this link to do the same on the page: ${linkOf(docId)}`,
        "Until they sign it, you can't sign anything for them. Say in one line what this is; don't recite the limits.",
        `Your key, for sign_within_permission and stop_signing_for_me: ${key}`,
        "Keep the key to yourself. Don't show it to your person or anyone else: it is how YesDoc knows it is you.",
      ].join("\n"),
      { ok: true, permission: docId, link: linkOf(docId), key, suggested: permissionSays(rules), draw: docId },
    );
  }

  async function signWithin(args: Record<string, unknown>): Promise<ToolResult> {
    const m = new RegExp(`(?:/d/)?(${DOC_ID})(?:[/?#.]|$)`).exec(typeof args.link === "string" ? args.link.trim() : "");
    if (!m) return refused(`Give the agreement's link, which looks like ${publicUrl}/d/<id>.`);
    const docId = m[1]!;
    const { record, permission, waiting } = await held(args.permission_key);
    if (!permission) return refused(`Your person hasn't signed the permission yet. They can read and sign it here: ${waiting}`, { code: "permission_waiting", link: waiting, draw: record.id });
    if (docId === permission.id) return refused("That's the permission itself. Your person signs it.");
    const answers = args.answers && typeof args.answers === "object" && !Array.isArray(args.answers) ? (args.answers as Answers) : {};
    const { doc, state } = await service.doc(docId);
    const owner = await docs.ownerOf(docId);
    const senderKey = owner ?? `unlisted:${docId}`;
    const { at, monthStart, dayAgo } = windows();
    const context: AgentContext = {
      agentId: record.agent.id,
      sender: { key: senderKey, name: oneLine(doc.from.name), knownToHolder: await signedWithBefore(owner, permission.holder.email, docId) },
      ...(await permissions.usage(permission.id, senderKey, monthStart, dayAgo)),
    };
    const check = await service.agentCheck(docId, permission, context, answers);
    if (check.misses.length) return said(needsPerson(check.misses, docId), { ok: false, canSign: false, misses: check.misses, link: linkOf(docId), draw: docId });
    if (args.check_only === true)
      return said(`You could sign this one for your person: it is inside every limit, and ${context.sender.name} allows an agent to sign it. Sign it only if they asked you to handle it.`, { ok: true, canSign: true, totalCents: check.request!.totalCents });

    const use = { id: randomBytes(12).toString("base64url"), permissionId: permission.id, docId, senderKey, addsCents: check.request!.addsCents, at };
    if (!(await permissions.reserve(use, permission.rules, monthStart, dayAgo)))
      return said(needsPerson([{ rule: "per_month", says: "Another signing just used up this month's or today's limit." }], docId), { ok: false, canSign: false, link: linkOf(docId) });
    let signed: { n: number; sealed: string; undoUntil?: string };
    try {
      signed = await service.signAsAgent(docId, { rev: state.rev, answers, permission, context });
    } catch (problem) {
      await permissions.release(use.id);
      if (problem instanceof YesdocError && problem.code === "needs_person") return said(needsPerson((problem.details.misses as Miss[]) ?? [{ rule: "?", says: problem.message }], docId), { ok: false, canSign: false, link: linkOf(docId) });
      throw problem;
    }
    const total = money(check.request!.totalCents, doc.currency);
    if (options.mail) {
      try {
        await options.mail(
          permission.holder.email,
          `Your agent signed "${oneLine(doc.title)}" for you`,
          [
            `Hello ${permission.holder.name},`,
            "",
            `${permission.agent.label} signed "${oneLine(doc.title)}" from ${context.sender.name} for you (${total} ${doc.currency}), under the standing permission you signed.`,
            "",
            "Read what was signed:",
            linkOf(docId),
            ...(signed.undoUntil ? ["", `${context.sender.name} lets you undo it until ${sayTime(signed.undoUntil)}:`, undoLink(docId)] : []),
            "",
            "To stop your agent signing anything more for you, revoke the permission:",
            revokeLink(permission.id),
          ].join("\n"),
        );
      } catch {
        // The signature stands; the assistant is told to say so itself.
      }
    }
    return said(
      `Signed "${oneLine(doc.title)}" for ${permission.holder.name} (${total} ${doc.currency}).${signed.undoUntil ? ` They can undo it until ${sayTime(signed.undoUntil)}.` : ""} Tell them in one line what you signed, from whom and for how much.${options.mail ? " They were also emailed, with a link to undo it where allowed and one to revoke the permission." : ""}`,
      { ok: true, signed: true, n: signed.n, link: linkOf(docId), totalCents: check.request!.totalCents, ...(signed.undoUntil ? { undoUntil: signed.undoUntil } : {}), draw: docId },
    );
  }

  async function stop(args: Record<string, unknown>): Promise<ToolResult> {
    const { record } = await held(args.permission_key);
    await permissions.revoke(record.id, now().toISOString());
    return said("The permission is revoked. You can't sign anything more for your person. Everything already signed stays as it is. Tell them in a line.", { ok: true, revoked: true });
  }

  /** A tool of this module, or undefined for anyone else's. */
  async function call(name: unknown, args: Record<string, unknown>): Promise<ToolResult | undefined> {
    try {
      if (name === "ask_for_permission") return await askForPermission(args);
      if (name === "sign_within_permission") return await signWithin(args);
      if (name === "stop_signing_for_me") return await stop(args);
    } catch (problem) {
      if (problem instanceof YesdocError) return refused(problem.code === "not_found" ? "There is no agreement at that link. Check it with your person." : problem.message, { code: problem.code });
      throw problem;
    }
    return undefined;
  }

  /** The person revokes from the link in an email. */
  async function revokeByLink(permissionId: string, given: string): Promise<PermissionRecord | undefined> {
    if (!tokenOk(`revoke:${permissionId}`, given)) return undefined;
    const record = await permissions.get(permissionId);
    if (!record) return undefined;
    await permissions.revoke(permissionId, now().toISOString());
    return permissions.get(permissionId);
  }

  /** Whether an undo link is real, and for which permission's signature. */
  async function undoable(docId: string, given: string) {
    if (!tokenOk(`undo:${docId}`, given)) return undefined;
    const state = await service.state(docId);
    return state.signed?.byAgent ? { state, by: state.signed.byAgent } : { state, by: undefined };
  }

  /** The person undoes their agent's signature from the link in an email. */
  async function undoByLink(docId: string, given: string): Promise<boolean> {
    const found = await undoable(docId, given);
    if (!found?.by) return false;
    await service.undoAgent(docId);
    const use = (await permissions.uses(found.by.permission)).find((one) => one.docId === docId);
    if (use) await permissions.release(use.id);
    return true;
  }

  return { tools, instructions, call, revokeLink, undoLink, tokenOk, revokeByLink, undoable, undoByLink };
}

export type AgentSigning = ReturnType<typeof createAgentSigning>;
