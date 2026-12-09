// The record page: the agreement's history as both sides read it, oldest
// first. Who moved (a person, or their agent), what each revision changed,
// and the locked copy of what was signed, with the sealed file to check.

import { byWords, type AgreementRecord } from "@yesdoc/core";

import { html, type Html } from "./html.ts";

const when = (iso: string): Html => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return html`${iso}`;
  return html`<time datetime="${iso}" data-local>${date.toLocaleString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })} UTC</time>`;
};

/** Small steps that don't change the agreement fold under the one before. */
const QUIET = new Set(["code.sent", "code.unsent", "code.wrong"]);

export function recordPage(o: { record: AgreementRecord; title: string; business: string; signer: string; link: string }): Html {
  const { record } = o;
  const names = { business: o.business, signer: o.signer };
  const pdf = (n: number) => `${o.link}/signed/${n}.pdf`;
  return html`<article class="card record">
    <p class="record-back"><a href="${o.link}">← ${o.title}</a></p>
    <h1>The record</h1>
    <p class="record-lede">Every step on this agreement, in order, and who took it. Each line is chained to the one before, so none can be changed or left out without it showing.</p>
    ${
      record.intact
        ? html`<p class="record-check ok">The record checks out: ${String(record.entries.length)} steps, none changed.</p>`
        : html`<p class="record-check broken">This record doesn't check out: a step was changed or is missing. Rely on the sealed PDF.</p>`
    }
    ${
      record.signed
        ? html`<section class="record-signed">
            <h2>What was signed</h2>
            <p>Version ${String(record.signed.n)}, signed ${when(record.signed.at)}. This copy is locked: it can't change.</p>
            <dl>
              <dt>Fingerprint of the signed version</dt><dd><code>${record.signed.fingerprint}</code></dd>
              <dt>SHA-256 of the sealed PDF</dt><dd><code>${record.signed.sealed}</code></dd>
            </dl>
            <p><a class="button quiet" href="${pdf(record.signed.n)}">The sealed PDF</a> <a class="button quiet" href="/check">Check a PDF</a></p>
          </section>`
        : ""
    }
    <ol class="record-steps">
      ${record.entries.map((entry) => {
        const by = byWords(entry.by, names);
        return html`<li class="${QUIET.has(entry.kind) ? "quiet" : ""}${entry.by?.via === "agent" ? " by-agent" : ""}">
          <p class="record-says">${entry.says}</p>
          <p class="record-meta">${when(entry.at)}${by ? html` · ${by}` : ""}${entry.kind === "signed" && entry.n ? html` · <a href="${pdf(entry.n)}">sealed PDF</a>` : ""}</p>
          ${entry.changes?.length ? html`<ul class="changes">${entry.changes.map((c) => html`<li class="${c.change}">${c.say}</li>`)}</ul>` : ""}
        </li>`;
      })}
    </ol>
    <p class="record-foot">An agent can read this record as data at <a href="${o.link}/record.json">${o.link}/record.json</a>. Only the agreement's own text binds anyone: what an agent says beside it isn't agreed until it's in a version someone signs.</p>
  </article>`;
}
