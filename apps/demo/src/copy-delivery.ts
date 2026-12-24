import { checkLog, LogConflict, nextLine, type DocState, type FrozenDoc, type LogLine, type Mailer, type SigningService, type Store } from "@yesdoc/core";
import { html, when } from "./html.ts";
import { letterHtml, plainLook } from "./email.ts";

// Private operational history. Slots refer only to a specific frozen version.
// No address, provider response or copy event goes in the agreement's log.
const register = (docId: string) => "host:copies:" + docId;
type Copy = { n: number; slot: string; sealed: string };

// A missing public sender address can still have a private delivery destination.
// Keep that destination out of the frozen document, reply headers and audit log.
export function copyRecipients(frozen: FrozenDoc, ownerEmail?: string) {
  const sender = frozen.from.email || ownerEmail;
  const seen = new Set<string>();
  return [
    ...frozen.signers.map(({ name, email }, i) => ({ name, email, slot: "s" + i, role: "Signer" })),
    ...(sender ? [{ name: frozen.from.name, email: sender, slot: frozen.from.email ? "from" : "account", role: "Sender" }] : []),
    ...(frozen.cc ?? []).map(({ name, email }, i) => ({ name: name || email, email, slot: "c" + i, role: "Copy" })),
  ].filter(person => {
    const key = person.email.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function history(store: Store, docId: string) {
  const lines = await store.readLog(register(docId));
  if (!checkLog(lines).ok) throw Error("Signed copy history unavailable");
  return lines;
}

export async function recordCopy(store: Store, docId: string, copy: Copy & { retry?: number }, kind: "accepted" | "unconfirmed", now: () => Date) {
  const id = register(docId);
  for (let attempt = 0; ; attempt++) {
    const head = await store.logHead(id);
    const line = nextLine(id, head, { kind, data: copy, at: now() });
    try {
      await store.appendEvent(id, line, line.prev);
      return;
    } catch (error) {
      if (!(error instanceof LogConflict) || attempt >= 4) throw error;
    }
  }
}

function versions(state: DocState) {
  const undone = new Set(state.nodes.flatMap(node => node.kind === "undone" ? [node.n] : []));
  return state.nodes.filter(node => node.kind === "signed" || node.kind === "change").filter(node => !undone.has(node.n)).reverse();
}

function forCopy(lines: LogLine[], copy: Copy) {
  return lines.filter(({ data }) => data.n === copy.n && data.slot === copy.slot && data.sealed === copy.sealed);
}

type CopyResult = { status: number; error: string } | { n: number };

export async function copyAction(store: Store, service: SigningService, docId: string, fields: URLSearchParams,
  now: () => Date, links?: { mailer: Mailer; from: string }): Promise<CopyResult> {
  const invalid = { status: 400, error: "Choose a signer and an existing signed version." };
  if ([...fields.keys()].some(key => !["slot", "n", "action", "confirm"].includes(key) || fields.getAll(key).length !== 1)) return invalid;
  const state = await service.state(docId);
  const node = versions(state).find(v => String(v.n) === fields.get("n"));
  if (!state.signed || !node) return invalid;
  const frozen = await service.version(docId, node.n);
  const signer = copyRecipients(frozen).find(p => p.slot === fields.get("slot") && p.role === "Signer");
  if (!signer) return invalid;
  const copy = { n: node.n, slot: signer.slot, sealed: node.sealed };
  const lines = await history(store, docId);
  const prior = forCopy(lines, copy);
  const id = register(docId);
  const at = now();
  if (fields.get("action") === "handoff") {
    if (fields.get("confirm") !== "1") return { status: 400, error: "Confirm that you gave this signer a paper copy." };
    if (prior.some(e => e.kind === "handoff")) return { n: node.n };
    const line = nextLine(id, lines.at(-1), { kind: "handoff", data: copy, at });
    await store.appendEvent(id, line, line.prev);
    return { n: node.n };
  }
  if (fields.get("action") !== "resend" || fields.has("confirm") || !links) return invalid;
  // sealedPdf checks the stored bytes against the signed event's digest.
  const bytes = await service.sealedPdf(docId, node.n).catch(() => undefined);
  if (!bytes) return { status: 409, error: "The signed PDF could not be verified. No email was sent." };

  // Reserve before sending. Concurrent submissions race on this exact head.
  // A lost provider response consumes a slot and stays visibly unconfirmed.
  const recent = prior.filter(line => line.kind === "retry" && at.getTime() - Date.parse(line.at) < 86_400_000);
  if (recent.length >= 3 || recent.some(line => at.getTime() - Date.parse(line.at) < 60_000))
    return { status: 429, error: "Wait a minute between resends. Each signer can get three resends per version in 24 hours." };
  const claim = nextLine(id, lines.at(-1), { kind: "retry", data: copy, at });
  try {
    await store.appendEvent(id, claim, claim.prev);
  } catch (error) {
    if (error instanceof LogConflict) return { status: 429, error: "Copy history changed. Reload before trying again." };
    throw error;
  }

  // Earlier versions may have different parties and balances. Send only the
  // requested version's exact bytes, without a link to the current agreement.
  let accepted = false;
  try {
    await links.mailer.send({
      from: links.from, to: signer.email,
      subject: `Signed copy of ${frozen.title.replace(/\s+/g, " ").trim()} (version ${node.n})`,
      text: `${frozen.from.name} sent you another copy of version ${node.n} of “${frozen.title}”. The signed PDF is attached. No new signature is requested.`,
      html: letterHtml(plainLook(), {
        lead: [`${frozen.from.name} sent you another copy of this signed agreement. The PDF is attached. No new signature is requested.`],
        card: { kicker: `Version ${node.n}`, title: frozen.title, from: frozen.from.name },
      }),
      attachments: [{ filename: `signed-version-${node.n}.pdf`, content: bytes }],
    });
    accepted = true;
  } catch {
    // The provider may have accepted the message before the connection failed.
  }
  await recordCopy(store, docId, { ...copy, retry: claim.seq }, accepted ? "accepted" : "unconfirmed", now);
  return { n: node.n };
}

function eventLabel(line: LogLine) {
  if (line.kind === "handoff") return "Paper handoff recorded by your business";
  if (line.kind === "accepted") return line.data.retry ? "Resend accepted by mail service" : "Mail service accepted";
  if (line.kind === "retry" || line.data.retry) return "Resend unconfirmed";
  return "Email unconfirmed";
}

export async function copyPanel(store: Store, service: SigningService, state: DocState, current: FrozenDoc, selected: string | null, mails: boolean, ownerEmail?: string) {
  const signed = versions(state);
  const node = signed.find(v => String(v.n) === selected) ?? signed[0]!;
  const frozen = node.n === current.n ? current : await service.version(state.docId, node.n);
  const lines = await history(store, state.docId);
  const path = "/business/d/" + state.docId;
  // Do not invent a sender delivery on a version signed before account copies existed.
  const accountCopy = lines.some(line => line.data.n === node.n && line.data.slot === "account" && line.data.sealed === node.sealed);
  const rows = copyRecipients(frozen, accountCopy ? ownerEmail : undefined).map(person => ({
    person, events: forCopy(lines, { n: node.n, slot: person.slot, sealed: node.sealed }),
  }));
  const unconfirmed = rows.some(row => ["retry", "unconfirmed"].includes(row.events.at(-1)?.kind ?? ""));
  const missing = rows.some(row => !row.events.length);
  return html`<details class="card" id="copies" ${selected || unconfirmed ? "open" : ""}>
      <summary><strong>Signed copies · Version ${node.n}</strong>${unconfirmed ? " · Email unconfirmed" : ""}</summary>
      ${signed.length > 1 ? html`<p class="hint">${signed.map(v => html`<a href="${path}?copyVersion=${v.n}#copies">Version ${v.n}</a> `)} </p>` : ""}
      <p class="hint">Only your business sees this history. An email status or a handoff you record does not prove receipt.</p>
      ${missing ? html`<p class="hint">Older copies may have been sent before tracking began.</p>` : ""}
      ${mails && (unconfirmed || missing) ? html`<p class="notice info">Check with the recipient before resending. The email may have arrived.</p>` : ""}
      ${rows.map(({ person, events }) => html`<p><strong>${person.name}</strong> · ${person.role}<br>${person.email}</p>
        ${events.length ? events.filter(e => e.kind !== "retry" || !events.some(result => result.data.retry === e.seq))
          .map(event => html`<p class="hint">${eventLabel(event)} · ${when(event.at)}</p>`)
          : html`<p class="hint">No delivery record for this version.</p>`}
        ${person.role === "Signer" && mails ? html`<form method="post" action="${path}/copy">
          <input type="hidden" name="n" value="${node.n}"><input type="hidden" name="slot" value="${person.slot}">
          <button class="quiet small" name="action" value="resend">Resend PDF to ${person.name}</button>
        </form>` : ""}
        ${person.role === "Signer" && !events.some(e => e.kind === "handoff") ? html`<details class="due-act">
          <summary>Record a paper handoff</summary>
          <form method="post" action="${path}/copy">
            <input type="hidden" name="n" value="${node.n}"><input type="hidden" name="slot" value="${person.slot}">
            <label><input type="checkbox" name="confirm" value="1" required> I gave ${person.name} a paper copy of version ${node.n}.</label>
            <button class="quiet small" name="action" value="handoff">Record handoff</button>
          </form>
        </details>` : ""}
      `)}
    </details>`;
}
