// The privacy policy, terms and support pages. Written to match what the
// code does: if what is stored, who processes it or how long it is kept
// changes, change these pages in the same pull request.

import { shell } from "./guides.ts";
import { html, type Html } from "./html.ts";
import type { SiteFacts } from "./site.ts";

/** Where people write to us. Set where the site runs (YESDOC_SUPPORT_EMAIL). */
export type Contact = { email?: string };

const UPDATED = "December 3, 2026";

const write = (contact: Contact): Html =>
  contact.email ? html`<a href="mailto:${contact.email}">${contact.email}</a>` : html`us through <a href="https://dayshift.studio">dayshift.studio</a>`;

function page(facts: SiteFacts, path: string, title: string, description: string, body: Html): string {
  return shell(facts, {
    path,
    title,
    description,
    data: [{ "@context": "https://schema.org", "@type": "WebPage", name: `${title} · YesDoc`, url: `${facts.publicUrl}${path}`, dateModified: "2026-12-03" }],
    body: html`<article class="guide-body legal">
      <h1>${title}</h1>
      <p class="sub">Last updated ${UPDATED}</p>
      ${body}
    </article>`,
  });
}

export function privacyPage(facts: SiteFacts, contact: Contact): string {
  return page(
    facts,
    "/privacy",
    "Privacy policy",
    "What YesDoc keeps about the people who send and sign agreements, who processes it, and how to have it removed.",
    html`<p>YesDoc is made by Dayshift Studio. This page says what YesDoc keeps when you send, read or sign an agreement, why, and who else handles it. We don't sell data, show ads, or use your agreements to train AI models.</p>

    <h2>What we keep</h2>
    <ul>
      <li><strong>If you send agreements:</strong> your email address (to sign you in), the agreements you or your assistant write, the forms you upload, and the record of each one: who it went to, when it was opened, answered, signed and changed.</li>
      <li><strong>If you sign:</strong> your name and email address as the sender gave them, your answers, the name you type and the mark you draw as your signature, the one-time codes we email you (stored only as a scrambled check), and the time, IP address and browser of each signature. These go into the signing record so the signature can be proved later.</li>
      <li><strong>Notes from your own assistant:</strong> if your AI assistant leaves notes on an agreement for you, they are kept with a private link only you hold. The sender never sees them, and they are not part of what is signed.</li>
      <li><strong>Assistants you connect:</strong> when you connect Claude, ChatGPT or another assistant, we keep the connection and the tokens it uses, until you disconnect it from your Account page.</li>
    </ul>
    <p>We don't read your chats. An assistant only sends us what it passes to YesDoc's tools, such as an agreement it wrote or a form you attached.</p>

    <h2>Why</h2>
    <p>To show the agreement to the people it is for, to send them their link and codes, to make and seal the signed PDF, and to keep the record that proves who signed what and when. We use your email address only for these messages, never for marketing.</p>

    <h2>Who else handles it</h2>
    <ul>
      <li><strong>Vercel</strong> runs the website.</li>
      <li><strong>Convex</strong> stores the agreements, records and accounts.</li>
      <li><strong>Resend</strong> delivers our emails: links, codes and sign-in links.</li>
      <li><strong>Vercel AI Gateway</strong> and the AI model it routes to write the replies in YesDoc's own chat beside a draft. They receive what you type there and the draft it is about.</li>
      <li><strong>TypeSafe AI</strong> helps read uploaded PDF forms. We send it the words printed around each line and box on the form, to work out where people sign, initial and date. TypeSafe says it does not train on these requests.</li>
    </ul>
    <p>Each of them handles data only to provide its service to us.</p>

    <h2>Who can see an agreement</h2>
    <p>Anyone holding an agreement's link can read it, so share links only with the people they are for. The sender sees the answers and signatures on their own agreements. A signed agreement can be checked against its seal by anyone holding the PDF.</p>

    <h2>How long we keep it</h2>
    <p>Signed agreements and their records are kept for as long as the sender's account exists, because they are the proof of what was agreed. Sign-in links and codes stop working after a short time. Ask us and we will delete your account and the agreements you sent. Records of agreements you signed for someone else are theirs to keep as proof, but we will remove your details from anything that was never signed.</p>

    <h2>Your choices</h2>
    <p>You can disconnect an assistant at any time from your Account page. To see, correct or delete what we hold about you, write to ${write(contact)}. We answer within 30 days.</p>

    <h2>Children</h2>
    <p>YesDoc is for adults making agreements. It is not meant for children under 13.</p>

    <h2>Changes</h2>
    <p>If this policy changes, this page changes and its date moves. If a change affects how we use what we already hold, we will email the people it affects first.</p>`,
  );
}

export function termsPage(facts: SiteFacts, contact: Contact): string {
  return page(
    facts,
    "/terms",
    "Terms of use",
    "The terms for using YesDoc to send, read and sign agreements.",
    html`<p>These terms are between you and Dayshift Studio, which makes YesDoc. By using YesDoc you agree to them.</p>

    <h2>What YesDoc does</h2>
    <p>YesDoc lets you, or an AI assistant working for you, write an agreement, send it, and have it answered and signed. It keeps a sealed record of each version and signature. YesDoc is a tool for making agreements. It is not a law firm and gives no legal advice: notes and summaries, whether from your own assistant or from YesDoc, explain and never replace reading the agreement.</p>

    <h2>Your part</h2>
    <ul>
      <li>You are responsible for the agreements you send, including ones your assistant writes for you. Read them before you send them.</li>
      <li>Send agreements only to people who expect to hear from you, and only about real dealings with them.</li>
      <li>Keep your sign-in links and any keys to yourself.</li>
      <li>Don't use YesDoc to break the law, to deceive anyone about what they are signing, or to send spam.</li>
      <li>Some agreements need more than an electronic signature where you are, such as a witness, a notary or a particular form. Checking that is up to you.</li>
    </ul>

    <h2>Assistants</h2>
    <p>An assistant connected to YesDoc can write and propose agreements for you. A person always presses Send. An assistant can sign only for a person who first signed a standing permission for it, only on agreements whose sender allows that, and only inside that permission's limits. The signing certificate names the assistant and the permission. Without such a permission, only the person signing can sign.</p>

    <h2>Your content</h2>
    <p>What you put into YesDoc stays yours. You let us store and show it to the people you send it to, as needed to run the service. How we handle it is in the <a href="/privacy">privacy policy</a>.</p>

    <h2>Availability</h2>
    <p>We work to keep YesDoc running and your records safe, but we provide it as it is, without promises that it will always be available or free of errors. Download the signed PDFs you need to keep.</p>

    <h2>Limits</h2>
    <p>To the extent the law allows, Dayshift Studio is not liable for indirect or consequential losses, or for the content of agreements made with YesDoc. Our total liability for anything to do with YesDoc is limited to what you paid us in the 12 months before the claim, or 100 Canadian dollars if you paid nothing.</p>

    <h2>Ending</h2>
    <p>You can stop using YesDoc at any time. We may suspend accounts that break these terms. Signed records stay as the proof the people who signed them rely on.</p>

    <h2>Changes and law</h2>
    <p>If these terms change, this page changes and its date moves. These terms are governed by the laws of Alberta, Canada. Questions go to ${write(contact)}.</p>`,
  );
}

export function supportPage(facts: SiteFacts, contact: Contact): string {
  return page(
    facts,
    "/support",
    "Support",
    "How to get help with YesDoc, its connector for Claude and ChatGPT, and signing.",
    html`<p>Write to ${write(contact)} with what you tried and the link of the agreement, if there is one. We usually answer within two working days.</p>

    <h2>Common questions</h2>
    <h3>I didn't get my code or link</h3>
    <p>Check your spam folder for mail from ${new URL(facts.publicUrl).hostname}. Codes and sign-in links work once, for a short time: ask for a new one from the same page.</p>
    <h3>How do I connect Claude or ChatGPT?</h3>
    <p>To send agreements, add a custom connector with the address <code>${facts.publicUrl}/mcp</code> and sign in when asked. To have your assistant read an agreement you were sent, use <code>${facts.publicUrl}/mcp/reader</code>, or press Open in Claude on the agreement.</p>
    <h3>How do I disconnect an assistant?</h3>
    <p>Sign in, and press Disconnect beside it on your Account page.</p>
    <h3>How do I check a signed PDF?</h3>
    <p>Drop it into <a href="/check">the checker</a>. It tells you whether the PDF is exactly what was signed.</p>
    <h3>How do I delete my account?</h3>
    <p>Write to us from the address you sign in with. The <a href="/privacy">privacy policy</a> says what is kept and why.</p>`,
  );
}

/** Why a YesDoc signature holds up: what the e-signature laws ask for, and
 * what YesDoc does for each. Written to match the code, like the pages above:
 * claim nothing here that the install doesn't do. */
export function trustPage(facts: SiteFacts, contact: Contact, seal: { certificate: string; timestamped: boolean; mailed: boolean; selfMade: boolean }): string {
  return page(
    facts,
    "/trust",
    "Why a YesDoc signature holds up",
    "How YesDoc meets what electronic signature laws in Canada and the United States ask for, what is in every signed file, and how to check one yourself.",
    html`<p>A YesDoc link is the one record of what you and your client agreed. Both of you read the same page, every answer and choice is on it, and what was signed is frozen, sealed and kept, version by version. Nobody has to dig through emails to find out what was agreed.</p>
    <p>It is signed electronically, the same way DocuSign, Adobe Sign and the rest work. Canada and the United States both accept electronic signatures for most agreements, and the laws ask for the same few things. Here is each one, and what YesDoc does about it.</p>

    <h2>What the law asks for, and what YesDoc does</h2>
    <dl class="trust-map">
      <dt>The signature can't be refused for being electronic</dt>
      <dd>In the United States that is the federal ESIGN Act and the Uniform Electronic Transactions Act each state has adopted. In Canada it is each province's electronic transactions law, such as Alberta's <em>Electronic Transactions Act</em>, and PIPEDA for federal matters. A YesDoc signature is an electronic signature under all of them.</dd>

      <dt>The person meant to sign</dt>
      <dd>Signing is its own step. The signer types their name, draws their mark, and ticks a sentence YesDoc writes that names the agreement, its version and its total, and says they agree to sign it electronically. The page can't change that sentence: the server writes it, and it is printed on the signing certificate.</dd>

      <dt>The signature belongs to that person</dt>
      <dd>Each signer gets their own link, and signing needs a one-time code emailed to the address the sender gave for them. The code works once, for that version only. The time, network address and browser of each signature go into the agreement's record.</dd>

      <dt>The signature is tied to what was signed</dt>
      <dd>Before anyone signs, the version is frozen and fingerprinted (SHA-256), and the signer sees exactly those pages. The signatures and the certificate are added to that same file, which is then sealed. If the sender revises, nothing signed moves: a change after signing is a change order, signed with a fresh code, and each signed version keeps its own sealed PDF.</dd>

      <dt>The record is accurate and can be kept</dt>
      <dd>The signed PDF is sealed with a digital signature (PAdES), so any change to it afterwards shows as a broken seal in a PDF reader.${seal.timestamped ? " Each seal carries the time from an independent time-stamping service, so when it was sealed doesn't rest on our clock." : ""} Every step, from sending to opening, answering, signing and each change, is a line in a log where each line carries the fingerprint of the one before, and that log's latest fingerprint is printed on the certificate. ${seal.mailed ? "When everyone has signed, each of them and the sender get the sealed PDF by email, and it" : "The sealed PDF"} stays on the same link for both sides to download at any time. The link never changes.</dd>
    </dl>

    <h2>What is in every signed file</h2>
    <ul>
      <li>The pages exactly as the signer saw them. For a form you uploaded, such as a board or brokerage form, those are the form's own pages, with each signature drawn where it belongs.</li>
      <li>A signing certificate at the end: each signer's typed name and drawn mark, how they confirmed (a code sent to their masked email address), the time they signed, and the sentence they agreed to.</li>
      <li>The version fingerprint, the fingerprint of the pages shown, and the log's fingerprint at signing.</li>
      <li>The seal over all of it.</li>
    </ul>

    <h2>Check one yourself</h2>
    <p>Drop any YesDoc PDF on <a href="/check">the check page</a>. Your browser checks the seal itself, so the file never leaves your computer, and tells you whether it is byte for byte what was sealed. ${seal.selfMade ? "" : "Open it in Adobe Acrobat or Reader and the seal shows as valid, from a certificate authority Adobe trusts. "}This install's seal certificate has the SHA-256 fingerprint <code class="hash">${seal.certificate}</code>. The code that seals and checks is public on <a href="https://github.com/Dayshift-Studio/yesdoc">GitHub</a>, so anyone can see exactly how it works.</p>

    <h2>Agreements that need more than a signature</h2>
    <p>A few documents need ink, a witness or a notary wherever you are. In Alberta that includes wills, powers of attorney and personal directives, and documents that transfer land at the land titles office. U.S. law sets aside the same kinds, along with family-law papers, court documents and notices such as foreclosure or eviction. Offers to purchase, listing and buyer agreements, leases, quotes, service agreements and change orders are everyday electronic signing, on YesDoc as anywhere else. If your brokerage names the platforms its agents use, show them this page.</p>

    <h2>Who handles the data</h2>
    <p>Dayshift Studio, in Alberta, runs YesDoc. Agreements are stored with Convex, the site runs on Vercel, and email goes out through Resend. The <a href="/privacy">privacy policy</a> says what is kept, why, and for how long. Questions about any of this go to ${write(contact)}.</p>`,
  );
}
