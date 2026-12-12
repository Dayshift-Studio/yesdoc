// The privacy policy, terms and support pages. Written to match what the
// code does: if what is stored, who processes it or how long it is kept
// changes, change these pages in the same pull request.

import { shell } from "./guides.ts";
import { html, type Html } from "./html.ts";
import type { SiteFacts } from "./site.ts";

/** Where people write to us. Set where the site runs (YESDOC_SUPPORT_EMAIL). */
export type Contact = { email?: string };

const contactFor = (facts: SiteFacts, contact: Contact) =>
  contact.email || facts.supportEmail || (facts.publicUrl === "https://yesdoc.app" ? "zach@dayshift.studio" : undefined);

function write(facts: SiteFacts, contact: Contact): Html {
  const email = contactFor(facts, contact);
  return email ? html`<a href="mailto:${email}">${email}</a>` : html`us through <a href="https://dayshift.studio">Dayshift Studio</a>`;
}

function page(facts: SiteFacts, path: string, title: string, description: string, body: Html): string {
  return shell(facts, {
    path,
    title,
    description,
    data: [{ "@context": "https://schema.org", "@type": "WebPage", name: `${title} · YesDoc`, url: `${facts.publicUrl}${path}`, dateModified: path !== "/terms" ? "2026-12-11" : "2026-12-05" }],
    body: html`<article class="guide-body legal">
      <h1>${title}</h1>
      <p class="sub">Last updated ${path !== "/terms" ? "December 11, 2026" : "December 5, 2026"}</p>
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
      <li><strong>Agreement activity.</strong> We record whether our mail provider accepted a link, which invitations need a retry, and whether a returning browser opened the link at least a day after signing. We use these details for delivery support and aggregate product measurement.</li>
      <li><strong>If you send agreements,</strong> we keep the email address you use to sign in, agreements you or your assistant write, forms you upload, and a record of recipients, revisions and signatures.</li>
      ${facts.pilot ? html`<li><strong>If you request pilot access,</strong> we keep your account email, the plan you selected if any, the signup date and your pilot or waitlist status. We use these details to manage access and contact you about the pilot.</li>` : ""}
      <li><strong>If you sign,</strong> we keep the name and email address the sender provided, the answers fixed in the version you sign, the name you type, your drawn mark and the signing time. We keep a hash of the one-time code. The log can also include the IP address and browser information from a signing request.</li>
      <li><strong>Notes from your own assistant:</strong> if your AI assistant leaves notes on an agreement for you, they are kept with a private link only you hold. The sender never sees them, and they are not part of what is signed.</li>
      <li><strong>Assistants you connect:</strong> when you connect Claude, ChatGPT or another assistant, we keep the connection and the tokens it uses, until you disconnect it from your Account page.</li>
    </ul>
    <p>We don't read your chats. An assistant only sends us what it passes to YesDoc's tools, such as an agreement it wrote or a form you attached.</p>

    <h2>Why</h2>
    <p>To show the agreement to the people it is for, send links and codes, seal the signed PDF and keep a record of the version signed, the time and how signing was confirmed. We use your email for account access, agreement messages and any pilot updates you request. We don’t use it for marketing.</p>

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
    <p>You can disconnect an assistant at any time from your Account page. To see, correct or delete what we hold about you, write to ${write(facts, contact)}. We answer within 30 days.</p>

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
    <p>YesDoc lets you, or an AI assistant working for you, write an agreement, send it, and have it answered and signed. It keeps a sealed PDF of each signed version. YesDoc is a tool for making agreements. It is not a law firm and gives no legal advice: notes and summaries, whether from your own assistant or from YesDoc, explain and never replace reading the agreement.</p>

    <h2>Your part</h2>
    <ul>
      <li>You are responsible for the agreements you send, including ones your assistant writes for you. Read them before you send them.</li>
      <li>Send agreements only to people who expect to hear from you, and only about real dealings with them.</li>
      <li>Keep your sign-in links and any keys to yourself.</li>
      <li>Don't use YesDoc to break the law, to deceive anyone about what they are signing, or to send spam.</li>
      <li>Some agreements need more than an electronic signature where you are, such as a witness, a notary or a particular form. Checking that is up to you.</li>
    </ul>

    <h2>Assistants</h2>
    <p>You decide when to send an agreement. You can review it and press Send on the page.${facts.connector ? " You can also direct a connected assistant to send it after it reads back the recipients and the total and you approve." : ""}</p>
    <p>An assistant can read an agreement, ask about it and propose changes. It can't sign. Every signature is made by the person, with a one-time code sent to them.</p>

    <h2>Your content</h2>
    <p>What you put into YesDoc stays yours. You let us store and show it to the people you send it to, as needed to run the service. How we handle it is in the <a href="/privacy">privacy policy</a>.</p>

    <h2>Availability</h2>
    <p>We work to keep YesDoc running and your records safe, but we provide it as it is, without promises that it will always be available or free of errors. Download the signed PDFs you need to keep.</p>

    <h2>Limits</h2>
    <p>To the extent the law allows, Dayshift Studio is not liable for indirect or consequential losses, or for the content of agreements made with YesDoc. Our total liability for anything to do with YesDoc is limited to what you paid us in the 12 months before the claim, or 100 Canadian dollars if you paid nothing.</p>

    <h2>Ending</h2>
    <p>You can stop using YesDoc at any time. We may suspend accounts that break these terms. Signed records stay as the proof the people who signed them rely on.</p>

    <h2>Changes and law</h2>
    <p>If these terms change, this page changes and its date moves. These terms are governed by the laws of Alberta, Canada. Questions go to ${write(facts, contact)}.</p>`,
  );
}

export function supportPage(facts: SiteFacts, contact: Contact): string {
  const email = contactFor(facts, contact);
  return page(
    facts,
    "/support",
    "Support",
    "How to get help with YesDoc, its connector for Claude and ChatGPT, and signing.",
    html`<div class="guideAction" id="contact">
      <h2>Talk to a person</h2>
      <p>Tell us what you tried and where you got stuck. We usually reply within two working days.</p>
      ${email ? html`<a class="primary" href="mailto:${email}?subject=YesDoc%20support">Email YesDoc support</a><span>${email}</span>`
        : html`<p>Write to ${write(facts, contact)}.</p>`}
      <p class="safety">Keep your agreement link and verification codes private. If you include a screenshot, hide names, contact details and signatures.</p>
    </div>

    <section class="help-questions" id="signing">
      <h2>Reviewing and signing</h2>
      <details>
        <summary>I didn’t get my code or invitation</summary>
        <p>${facts.demo ? "This demo shows the signing code on screen." : "Check spam and confirm the masked address matches your inbox. Request a fresh code on the agreement and use the newest one."} If the address is wrong, contact the sender. Keep codes to yourself.</p>
      </details>
      <details>
        <summary>How do I ask for a change?</summary>
        <p>Choose <strong>Request a change</strong> on the agreement. Include all your edits in one request, then verify your email if asked. A request code can’t sign the agreement.</p>
        <p>While you wait, signing pauses for you. The sender can revise the agreement or decline. Choose <strong>Withdraw request</strong> to continue on the current terms. If you already signed, the signed terms stand until everyone required signs the change order.</p>
      </details>
      <details>
        <summary>Why didn’t I need another code?</summary>
        <p>This browser may remember a confirmed email for 30 days. On the signature screen, choose <strong>Send me a code instead</strong> or <strong>Forget this device</strong>. On a shared device, leave <strong>Remember me</strong> unchecked and clear site data when you finish.</p>
      </details>
      <details>
        <summary>How do I check the copy I received?</summary>
        <p><a href="/check">Check the PDF seal</a> in your browser. An intact seal means the file matches the sealed copy. Check the signing record and <a href="/trust">how signing was confirmed</a> too.</p>
      </details>
    </section>
    <section class="help-questions" id="sending">
      <h2>Sending and payments</h2>
      <details>
        <summary>An invitation failed. Should I start over?</summary>
        <p>Open the existing agreement in your account and check the addresses. If the address is correct and you see <strong>Retry failed emails</strong>, use it once and check the result. Mail provider acceptance doesn’t guarantee inbox delivery.</p>
      </details>
      <details>
        <summary>How do I record a deposit or refund?</summary>
        <p>Open the signed agreement in your account. Use <strong>Record a payment</strong> after receiving money or <strong>Record a refund</strong> after returning it. These actions record what happened. They do not move funds.</p>
        <p>Anyone with the link can see payment references. Leave out bank details. To change the price, propose a change order. Keep the original receipts.</p>
      </details>
      <details>
        <summary>How do I reuse a PDF for another client?</summary>
        <p>In Form Studio, choose the saved layout and upload the new client’s PDF. Check the wording, every marked field, who signs first and who gets a copy. Replacing pages in an existing draft can retain that client’s information.</p>
      </details>
    </section>
    <section class="help-questions" id="privacy-help">
      <h2>Privacy and access</h2>
      <details>
        <summary>A link went to the wrong person or I don’t recognize a signature</summary>
        <p>Anyone with a link can read the agreement. Stop sharing it. If you received it by mistake, don’t sign, download or forward it. Contact the sender through a known channel and <a href="#contact">notify support</a> right away. Include the approximate time and what happened. Leave the link, codes and documents out of the message.</p>
      </details>
      <details>
        <summary>How can I access, correct or delete my information?</summary>
        <p>Contact ${email ? html`<a href="mailto:${email}?subject=YesDoc%20Privacy%20request">Dayshift Studio support</a>` : write(facts, contact)} from the address you used. Use <strong>Privacy request</strong> as the subject and tell us if you sent or signed the agreement. See <a href="/privacy">what we keep and why</a>.</p>
      </details>
      <details>
        <summary>How do I connect or disconnect an assistant?</summary>
        ${facts.connector ? html`<p>To send agreements, connect your assistant to <code>${facts.connectorUrl ?? facts.publicUrl}/mcp</code> and sign in when asked. To revoke its access, choose <strong>Disconnect</strong> beside it on your Account page.</p>` : ""}
        <p>To review an agreement, use <code>${facts.connectorUrl ?? facts.publicUrl}/mcp/reader</code>. Keep the private notes link to yourself. Questions your assistant sends to the business can be visible to others on the agreement.</p>
      </details>
    </section>`,
  );
}

/** Describes the signing evidence available from this install. */
export function trustPage(facts: SiteFacts, contact: Contact, seal: { certificate: string; timestamped: boolean; mailed: boolean; selfMade: boolean }): string {
  return page(
    facts,
    "/trust",
    "What a signed YesDoc agreement records",
    "See what the signer agreed to, how signing was confirmed and how to check the seal on the PDF.",
    html`<p>The signed PDF keeps the agreement as it stood when it was signed. The signing certificate at the end records the version, the consent statement, the time and how signing was confirmed.</p>

    <section class="guideAction">
      <h2>See what both sides keep</h2>
      <p>Open a fictional fence agreement and its signing certificate. You can check the file’s seal in your browser with one click.</p>
      <a class="primary" href="/static/sample.pdf" target="_blank" rel="noopener">View signed sample (PDF) ↗</a>
      <a href="/check?sample=1">Check its seal →</a>
      <p class="safety">This example uses a sample certificate. It has no live signing record.</p>
    </section>

    <h2>What the signer agreed to</h2>
    <p>YesDoc freezes the answers and calculates the total before signing. A person signing accepts the consent statement, types their name and draws their mark. The statement names the agreement and its version, and includes the total for priced agreements drawn by YesDoc. For an uploaded form, the signature goes in the place marked for that signer.</p>
    <p>A later change order has its own version. The previously signed terms stand until the change order is signed, and each signed version keeps its own PDF.</p>

    <h2>How signing is confirmed</h2>
    <p>Everyone uses the same agreement link. Anyone who has it can read the agreement. ${facts.demo
      ? "This demo displays the one-time code on screen. The signing certificate records that the code provides no evidence of who signed."
      : "An email code is evidence of access to that inbox. YesDoc does not independently verify the person’s identity."}</p>
    ${facts.demo ? "" : html`<p>When a signer chooses <strong>Remember me</strong>, the same browser can use the email confirmation for up to 30 days. The signer must still review and sign the current version. The certificate records how the address was confirmed. Choose <strong>Forget this device</strong> to clear a saved confirmation.</p>`}
    <p>When the parties sign on paper, the sender can upload the signed pages and record the signing. The certificate identifies that method. YesDoc relies on the sender’s account of the in-person signing.</p>

    <h2>What happens if someone requests a change?</h2>
    <p>A verified request goes to the sender. It pauses signing for the requester. A request code can’t authorize a signature. A revised price or scope requires review, and a signed agreement stays in force in YesDoc until all required signers approve a change order. <a href="/support#signing">See how to request or withdraw a change</a>.</p>

    <h2>What the audit log records</h2>
    <p>The log records when an agreement was sent, revised, frozen for signing and signed. Each entry includes the fingerprint of the previous entry. The signing certificate gives the log fingerprint immediately before the signature, the fingerprint of the frozen version and the fingerprint of its PDF before signing.</p>

    <h2>How to check a signed PDF</h2>
    <p>Open the <a href="/check">PDF checker</a> and choose your file. Your browser checks the seal for changes and sends only the file’s SHA-256 fingerprint to YesDoc. A matching record from this install gives the version number and the time it recorded the seal.</p>
    <p>The SHA-256 fingerprint of this install’s current seal certificate is <code class="hash">${seal.certificate}</code>. ${seal.selfMade ? "This install uses a self-issued certificate. " : ""}Your PDF reader applies its own certificate trust settings.</p>
    <p>${seal.timestamped
      ? "This install requests an independent timestamp when it seals a PDF. If that request fails, the PDF is still sealed and the signing time comes from the install’s clock."
      : "This install records the signing time from its own clock."}</p>
    <p>You can download the sealed PDF from the agreement link.${seal.mailed ? " Once everyone has signed, YesDoc also attempts to email the PDF to each signer, any CC recipients and the sender if the sender supplied an email address." : ""}</p>

    <h2>Questions about a signing record</h2>
    <p>The <a href="/privacy">privacy policy</a> explains how Dayshift Studio handles the information in an agreement. For help with a signing record, contact ${write(facts, contact)}.</p>`,
  );
}
