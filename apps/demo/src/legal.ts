// The privacy policy, terms and support pages. Written to match what the
// code does: if what is stored, who processes it or how long it is kept
// changes, change these pages in the same pull request.

import { chatGPTLink, hasChatGPTListing } from "./chatgpt.ts";
import { shell } from "./guides.ts";
import { SAMPLE_PDF_URL } from "./sample-proof.ts";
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

function page(facts: SiteFacts, path: string, title: string, description: string, body: Html, updated = "2026-12-12"): string {
  return shell(facts, {
    path,
    title,
    description,
    data: [{ "@context": "https://schema.org", "@type": "WebPage", name: `${title} · YesDoc`, url: `${facts.publicUrl}${path}`, dateModified: updated }],
    body: html`<article class="guide-body legal">
      <h1>${title}</h1>
      <p class="sub">Last updated ${new Date(updated).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}</p>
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

    <nav class="help-index" aria-label="Privacy topics">
      <a href="#visibility">Who sees what</a><a href="#ai">AI and PDFs</a><a href="#cookies">Cookies</a><a href="#providers">Service providers</a><a href="#retention">Account closure</a><a href="#choices">Your choices</a>
    </nav>

    <h2 id="visibility">Who sees what</h2>
    <p><strong>Anyone with the agreement link can read it.</strong> Treat the link like a copy of the agreement. Link holders can see signed versions, the shared record and payment details, including payment references and notes. Keep bank and card details out of those fields.</p>
    <ul>
      <li><strong>Completed copies.</strong> When email delivery is enabled, the sender address on the agreement, signers and CC recipients can receive the signed PDF and the live link. That link also shows later updates, including payment details. Check the recipients before sending.</li>
      <li><strong>Change requests.</strong> The sender can read a request you verify on the agreement. Other link holders can see that an update is pending. They don’t see the private request text. Withdrawing a request changes its status and keeps a record. Revised terms are visible to everyone with the shared link.</li>
      <li><strong>Assistant notes.</strong> Anyone with your private notes link or access to the browser holding it can see those notes. The ordinary agreement link doesn’t show them. The signed PDF excludes them. Questions you ask an assistant to send to the business and its replies can appear on the shared record.</li>
    </ul>

    <h2>What we keep</h2>
    <ul>
      <li><strong>Sending.</strong> We keep your account email, drafts, forms, recipients, revisions, requests, signatures and any invoices, payments, refunds and receipts you record. We also keep saved tax details, invoice numbering and the delivery or handoff history for completed copies. Only the sender can download a job archive or monthly activity report. Keep those files private.</li>
      ${facts.pilot ? html`<li><strong>Pilot access.</strong> We keep your account email, selected plan, signup date and pilot or waitlist status for access and pilot updates.</li>` : ""}
      <li><strong>Signing.</strong> We keep the name and contact details provided for you, your answers, typed name, drawn mark, signing time and how signing was confirmed. We store a hash of the verification code. The signing log can include your IP address and browser information. A sender who records an agreement signed on paper uploads that signed copy.</li>
      <li><strong>Delivery and visits.</strong> We record whether our mail provider accepted a link, which invitations need a retry and whether a returning browser opened the link at least a day after signing. These help us resolve delivery issues and measure usage in aggregate. A returning browser doesn’t tell us which person opened the link.</li>
    </ul>

    <h2 id="ai">What AI services receive</h2>
    <p>We store connection details and token hashes for connected assistants. If you ask an assistant to alert you, YesDoc tells it when a client does something, with a reference it uses to read that agreement as you. You can disconnect an assistant from your Account page to stop its access and its alerts. This cannot recall information it already received. YesDoc receives the information the assistant passes to our tools. An assistant can receive the agreement or information you ask it to read. Check its privacy settings before sharing a link or document.</p>
    <p>Depending on the features in use, YesDoc can send the following to AI service providers.</p>
    <ul>
      <li><strong>Drafting.</strong> The messages you type in YesDoc, job details and the draft you are working on. When the draft answers a client’s change request, this includes the text of the request.</li>
      <li><strong>PDF field suggestions.</strong> Text around lines and boxes to locate signature, date and initial fields.</li>
      <li><strong>Agreement summaries.</strong> Names of the parties, agreement terms and extracted text from uploaded PDF pages. This can include personal information anywhere on a page. YesDoc saves these summaries for the agreement. They are separate from your assistant’s private notes.</li>
      <li><strong>Questions to your assistant.</strong> Other assistants connected to your account can read unanswered questions. The chat link includes the agreement link, a short excerpt and your question. If you choose Copy, the same details go to your clipboard. The sender does not see these questions.</li>
      <li><strong>Brand setup.</strong> A hosted browser can visit the public website you specify. An AI model can receive its address, a screenshot, logos, fonts and colours.</li>
    </ul>

    <h2 id="cookies">What this browser remembers</h2>
    <ul>
      <li>Sender sessions can stay signed in for 90 days and renew with use. This browser can remember your sign-in email, the revisions you viewed and access to private notes for up to one year.</li>
      <li>If you select <strong>Remember me</strong> when signing, a cookie can confirm the same email on this browser for 30 days. You still review and sign each version. Choose <strong>Forget this device</strong> on the signing screen to clear that confirmation.</li>
      <li>Verifying a change request can save a separate confirmation for that agreement for one hour. That code cannot sign an agreement.</li>
    </ul>
    <p>On a shared device, leave Remember me unchecked, sign out and clear site data when you finish. Clearing site data can remove access to private notes from this browser. It does not delete stored agreements.</p>

    <h2>Why</h2>
    <p>To show the agreement to the people it is for, send links and codes, seal the signed PDF and keep a record of the version signed, the time and how signing was confirmed. We use your email for account access, agreement messages and any pilot updates you request. We don’t use it for marketing.</p>

    <h2 id="providers">Service providers</h2>
    <p>Some providers process personal information outside Canada, including in the United States. Write to Dayshift Studio’s privacy lead at ${write(facts, contact)} to request our policies on international processing or ask where and how providers handle your information.</p>
    <ul>
      <li><strong>Vercel</strong> hosts the website and <strong>Convex</strong> stores accounts, agreements, files and records.</li>
      <li><strong>Resend</strong> processes email addresses, delivery records and email content, including links, codes and signed PDF attachments. Its <a href="https://resend.com/security/gdpr/">data storage information</a> describes processing in the United States.</li>
      <li><strong>Vercel AI Gateway</strong> routes requests to model providers for the features described above. <strong>TypeSafe AI</strong> can help interpret job descriptions and find fields on forms.</li>
      <li>When requesting an independent timestamp, YesDoc sends the timestamp service a digital fingerprint of the seal. On yesdoc.app the service is SSL.com. The request does not include your PDF.</li>
    </ul>

    <h2 id="retention">Account closure and signed records</h2>
    <p>On a verified request, we’ll delete your account and unsigned work, including drafts and agreements you sent that nobody signed. If you received an agreement that nobody signed, you can ask us to remove your details from it.</p>
    <p>We may need to keep signed evidence, for example when another signer relies on it or we have a duty to preserve a record. We’ll tell you what we must keep, why and for how long. We’ll also explain when remaining copies in backups are due to expire.</p>
    <p>This policy applies to new users from December 12, 2026. We honor our earlier commitments to existing users, including deletion of agreements they sent. Sign-in links and codes expire separately from stored records.</p>

    <h2 id="choices">Your choices</h2>
    <p>You can disconnect an assistant at any time from your Account page. To see, correct or delete what we hold about you, write to ${write(facts, contact)}. We answer within 30 days. Start with the email you use for YesDoc and a short description of your request. Keep private links, verification codes and agreement files out of your message. Deleting an account cannot recall copies other people received or downloaded.</p>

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
    <p>You decide when to send an agreement. You can review it and press Send on the page.${facts.connector ? " You can direct a connected assistant to send it after it reads back the recipients and the total and you approve. An assistant with account access can also respond to change requests and record payments or refunds. Check the recipients, including anyone copied, before you approve." : ""}</p>
    <p>An assistant can read an agreement, ask about it and propose changes. It can't sign. Every signature is made by the person reviewing the agreement. For online signing, YesDoc can send a one-time code or use a previous email confirmation on a browser the signer chose to remember for up to 30 days. Each version requires the signer’s agreement. If the parties signed on paper, the sender can upload that copy and record how it was signed.</p>

    <h2>Your content</h2>
    <p>What you put into YesDoc stays yours. You let us store and show it to the people you send it to, as needed to run the service. How we handle it is in the <a href="/privacy">privacy policy</a>.</p>

    <h2>Availability</h2>
    <p>We work to keep YesDoc running and your records safe, but we provide it as it is, without promises that it will always be available or free of errors. Download the signed PDFs you need to keep.</p>

    <h2>Limits</h2>
    <p>To the extent the law allows, Dayshift Studio is not liable for indirect or consequential losses, or for the content of agreements made with YesDoc. Our total liability for anything to do with YesDoc is limited to what you paid us in the 12 months before the claim, or 100 Canadian dollars if you paid nothing.</p>

    <h2>Ending</h2>
    <p>You can stop using YesDoc at any time. We may suspend accounts that break these terms. On a verified request, we’ll delete your account and unsigned work. If we must keep signed evidence, we’ll explain what stays, why and for how long. We honor our earlier commitments to existing users. See <a href="/privacy#retention">account closure and signed records</a>.</p>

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
        <summary>How do I say no?</summary>
        <p>Choose <strong>Decline</strong> on the agreement. A reason is optional. The sender is told and reminders stop. Choose <strong>Change my mind</strong> if you want to sign after all.</p>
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
        <summary>How do I record a deposit or refund on a payment schedule?</summary>
        <p>Collect the deposit as usual. YesDoc does not process payments. As the sender, open the signed agreement and find the deposit in the payment schedule. Choose <strong>Record a payment</strong> after you receive it. Your client can see the receipt and updated balance on the same link.</p>
        <p>Choose <strong>Record a refund</strong> after you return the money. A refund leaves the signed price unchanged. To reduce the price, propose a change order.</p>
        <p>Anyone with the link can see payment references. Leave out bank and card details. If you’re unsure whether an entry was saved, reopen the agreement and check the entries before trying again.</p>
      </details>
      <details>
        <summary>When should I send an invoice?</summary>
        <p>If your agreement includes a payment schedule, record payments on those lines. For priced work without a payment schedule, open the signed job and find <strong>Invoices and payments</strong>. Enter the amount and choose <strong>Send the invoice</strong>.</p>
        <p>When the money arrives, enter the amount received on that invoice and choose <strong>Record payment</strong>. Check the balance and receipt before retrying to avoid recording the same payment twice.</p>
      </details>
      <details>
        <summary>How can I keep a copy of the job records?</summary>
        <p>Both sides can download each signed PDF and the receipts from the agreement link. As the sender, open the signed job in your account and choose <strong>Download job records</strong> for a ZIP with the signed versions, issued invoices, receipts and a CSV ledger. Store this file privately.</p>
        <p>If the job is too large to export, download individual PDFs from the agreement history. If a file fails verification, keep your existing copies and <a href="#contact">contact support</a>.</p>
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
        <p>If you sent it, stop reminders, retries and further sharing. If not everyone has signed, open it in your account and choose <strong>Withdraw agreement</strong>. The link stops showing it and nobody can sign it. Changing the address alone leaves the old link active. Nothing can recall a copy someone already downloaded.</p>
        <p>Anyone with the link can read the agreement. If you received it by mistake, don’t sign, download or forward it. Contact the sender through a known channel.</p>
        <p>In either case, <a href="#contact">notify support</a> right away. Tell us whether you sent or received the agreement, what happened and roughly when. Leave the link, codes and documents out of the message.</p>
      </details>
      <details>
        <summary>How can I access, correct or delete my information?</summary>
        <p>Contact ${email ? html`<a href="mailto:${email}?subject=YesDoc%20Privacy%20request">Dayshift Studio support</a>` : write(facts, contact)} from the address you used. Use <strong>Privacy request</strong> as the subject and tell us if you sent or signed the agreement. We answer within 30 days. See <a href="/privacy#retention">what happens to signed and unsigned records</a>.</p>
      </details>
      <details>
        <summary>How do I connect or disconnect an assistant?</summary>
        ${hasChatGPTListing(facts) ? html`<p>${chatGPTLink("Open YesDoc in ChatGPT")} and connect your account. In a new chat, type <strong>@</strong> and select <strong>YesDoc</strong>. Paste an agreement link or describe a deal.</p>
          <p><a href="/connect">Connect another assistant</a> with the same YesDoc email. To remove access, choose <strong>Disconnect</strong> in <a href="/business/account#ai">Account</a>.</p>` : html`
          ${facts.setup ? html`<p><a href="/connect">Connect your AI</a> using the same email for every assistant. <a href="/business/account#ai">Manage individual connections</a> in Account.</p>` : ""}
          ${facts.connector ? html`<p>Connect your assistant to <code>${facts.connectorUrl ?? facts.publicUrl}/mcp</code> and sign in when asked. The same connection lets you send agreements and review ones you receive. To revoke its access, choose <strong>Disconnect</strong> beside it on your Account page.</p>
            <p>In ChatGPT, type @ and select YesDoc. Paste your agreement link.</p>` : ""}`}
        ${facts.connector ? html`<p>If the review tools are missing, refresh YesDoc in your app settings. If your chat can’t display the agreement, open the original link to review it.</p>` : ""}
        <p>For review without account access, use <code>${facts.connectorUrl ?? facts.publicUrl}/mcp/reader</code>. Keep the private notes link to yourself. Anyone with the agreement link can read questions your assistant sends to the business and the replies.</p>
      </details>
    </section>`,
    "2026-12-15",
  );
}

/** Describes the signing evidence available from this install. */
export type SealCertificates = {
  certificate: string;
  selfMade?: boolean;
  /** Absent on a single-key site. Null means the additional certificate could not be read. */
  finalCertificate?: string | null;
};

/** Both public pages explain the same distinction between a seal and a person's signature. */
export function sealFingerprints(seal: SealCertificates): Html {
  return html`<p><strong>Completed agreements.</strong> Eligible agreements and change orders use a separate certificate once everyone signs electronically.</p>
    <p>${seal.finalCertificate ? html`SHA-256 <code class="hash">${seal.finalCertificate}</code>` : "This certificate’s fingerprint is temporarily unavailable."}</p>
    <p><strong>Standard seal.</strong> YesDoc uses this ${seal.selfMade ? "self-issued certificate" : "certificate"} for invoices and receipts, records of paper signatures and all other copies.${seal.selfMade ? " Your PDF reader may report an unknown issuer even when the file is intact." : ""}</p>
    <p>SHA-256 <code class="hash">${seal.certificate}</code></p>`;
}

export function trustPage(facts: SiteFacts, contact: Contact, seal: SealCertificates & { timestamped: boolean; mailed: boolean }): string {
  const hosted = facts.publicUrl === "https://yesdoc.app" && !facts.demo;
  return page(
    facts,
    "/trust",
    "What you sign and who can see it",
    "See who can read a YesDoc agreement, how signing works and how to check a signed PDF.",
    html`<p>Both sides can download a sealed PDF of each signed version. The signing certificate at the end records the version, the consent statement, the time and how signing was confirmed.</p>

    <nav class="help-index" aria-label="Agreement topics">
      <a href="#access">Access</a><a href="#signing">Signing</a><a href="#payments">Payments</a><a href="#verification">PDF checks</a><a href="#records">Your records</a>
    </nav>

    <section class="guideAction">
      <h2>See what both sides keep</h2>
      <p>Open a sample fence agreement as a PDF or check its seal in your browser.</p>
      <a class="primary" href="${SAMPLE_PDF_URL}" target="_blank" rel="noopener" aria-label="View signed sample (PDF, opens in a new tab)">View signed sample ↗</a>
      <a href="/check?sample=1">Check its seal →</a>
      <p class="safety">This fictional agreement uses a sample certificate. It has no live signing record.</p>
    </section>

    <h2 id="access">Who can read the agreement?</h2>
    <p>Everyone uses the same agreement link. <strong>Anyone with the link</strong> can read the terms, download signed copies and see updates, including payment references and notes.</p>
    ${seal.mailed ? html`<p>Check the recipients before sending. Once everyone signs, YesDoc attempts to email the PDF and live link to the signers, CC recipients and the sender. If the sender leaves their email blank, their copy goes to their verified YesDoc account. That address stays off the agreement. Each address receives one copy.</p>` : ""}
    <p>Assistant notes stay off the agreement and signed PDF. Keep your private notes link to yourself. Questions your assistant sends to the business can appear on the <a href="/privacy#visibility">shared record</a>.</p>
    <p><strong>Wrong recipient?</strong> Before everyone has signed, choose <strong>Withdraw agreement</strong> and the link stops showing it. Correcting the address leaves the old link active. After signing, <a href="/support#privacy-help">report it right away</a>.</p>

    <h2 id="signing">What does a signature confirm?</h2>
    <p>YesDoc freezes the answers and total before signing. The signer accepts a consent statement, types their name and draws their mark. The statement identifies the agreement and version, including the total for priced quotes prepared in YesDoc. Uploaded forms show signatures in the designated fields.</p>
    <p>${facts.demo
      ? "This demo displays the one-time code on screen. The signing certificate records that the code provides no evidence of who signed."
      : "An email code is evidence of access to that inbox. YesDoc does not independently verify the person’s identity."}</p>
    ${facts.demo ? "" : html`<p><strong>Remember me</strong> lets the same browser reuse email confirmation for up to 30 days. Each version still needs review and a signature. <strong>Forget this device</strong> clears that confirmation.</p>`}
    <p>For paper signatures, the sender uploads the signed pages. The certificate identifies the method. YesDoc relies on the sender’s account of the signing.</p>

    <h3>If the terms change</h3>
    <p>A verified <a href="/support#signing">change request</a> goes to the sender and pauses signing for the requester. A request code can’t authorize a signature. Signed terms stand until all required signers approve a change order. Both sides keep the earlier signed PDF.</p>

    <h2 id="payments">Who records a deposit?</h2>
    <p>The business collects payment as usual and <a href="/support#sending">records what it received</a>. The client sees the receipt and updated balance on the agreement. YesDoc does not process payments. Check your bank statement to confirm a transfer.</p>

    <section class="help-questions" id="verification">
      <h2>How can I check my PDF?</h2>
      <p>Choose your file in the <a href="/check">PDF checker</a>. Your PDF stays in your browser. An intact seal means the file hasn’t changed since sealing. The checker sends only the file’s SHA-256 fingerprint to look up its version and sealing time.</p>
      <p>${seal.finalCertificate === undefined && seal.selfMade ? "YesDoc uses a self-issued certificate on this site. Your PDF reader may report an unknown issuer even when the file is intact." : "Your PDF reader applies its own certificate trust settings."}</p>
      <details>
        <summary>${seal.finalCertificate === undefined ? "Certificate fingerprint" : "Certificate fingerprints"} and sealing time</summary>
        ${seal.finalCertificate === undefined
          ? html`<p>The SHA-256 fingerprint of this site’s current seal certificate is <code class="hash">${seal.certificate}</code></p>`
          : sealFingerprints(seal)}
        <p>${seal.timestamped
          ? "YesDoc requests an independent timestamp when sealing a PDF. If that request fails, the PDF is still sealed and YesDoc records the signing time from its own clock."
          : "YesDoc records the signing time from its own clock."}</p>
      </details>
      <details>
        <summary>What the audit log records</summary>
        <p>The log records when the business sends or revises an agreement, when YesDoc freezes a version and when each person signs. Each entry includes the previous entry’s fingerprint. The signing certificate includes fingerprints of the log just before signing, the frozen version and the unsigned PDF.</p>
      </details>
    </section>

    <h2 id="records">How can I keep my records?</h2>
    <p>Download your signed PDFs and receipts while you have the link. Only the sender can choose <strong>Download job records</strong> to save the signed versions, invoices, receipts and a CSV ledger together. Keep the files private.</p>
    ${hosted ? html`<p>Vercel hosts yesdoc.app. Convex stores agreements and files.${seal.mailed ? " Resend handles email, including signed copies." : ""} See <a href="/privacy#providers">which providers handle your data</a> and <a href="/privacy#retention">what happens when you close an account</a>.</p>
    <p>Our backup procedure calls for a test restore away from the live service. Checks cover agreement history, files and PDF seals. We don’t guarantee a recovery time or the return of an individual file.</p>` : ""}

    <h2>Questions about a signing record</h2>
    <p>Read the <a href="/privacy">privacy policy</a> or contact ${write(facts, contact)}. Leave out agreement links, verification codes and attachments.</p>`,
    seal.finalCertificate === undefined ? "2026-12-13" : "2026-12-15",
  );
}
