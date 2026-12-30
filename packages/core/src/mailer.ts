// The real mailer: how a one-time code reaches the signer's inbox.
//
// Two layers, so a host can swap either one:
//
//   Mailer      delivers one plain email. SMTP and Resend are built in, and
//               a host can write its own in a few lines.
//   CodeSender  (codes.ts) is what the service calls. mailCodeSender() writes
//               the code email and hands it to a Mailer.
//
// A host picks the mailer with environment variables (mailerFromEnv). There
// is no setting that prints codes to a log instead of sending them: a code
// nobody received must never end up on a signature page as "a code sent to
// j•••@example.com". Showing the code on screen stays the fenced demo mode
// (rule 8), and tests use memoryMailer().

import { createTransport } from "nodemailer";

import { CODE_TTL_MS, codeSenders, twilioCodeSender, type CodeMessage, type CodeSender } from "./codes.ts";

/** One email, as plain text with an optional HTML twin. */
export type Mail = {
  /** `Name <address>` or a bare address. */
  from: string;
  /** Optional address replies should go to instead of `from`. */
  replyTo?: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Reuse when retrying the exact same Resend request. SMTP has no equivalent guarantee. */
  idempotencyKey?: string;
  /** Optional shorter Resend deadline for nonessential mail on a user request. */
  timeoutMs?: number;
  /** Handed back by Resend with news about this email, such as a bounce. Letters, numbers, _ and - only. SMTP drops them. */
  tags?: Record<string, string>;
  /** Files to attach, such as a sealed PDF. */
  attachments?: { filename: string; content: Uint8Array }[];
};

/** Delivers one email, or throws. Resolving means the mail service took it. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** A setting is missing or wrong, or the mail service refused the email. */
export class MailError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "MailError";
  }
}

/** How long one delivery may take before it counts as failed. */
export const MAIL_TIMEOUT_MS = 15_000;

// The code email.

/** Writes the email that carries a code. */
export function codeMail(message: CodeMessage, from: string): Mail {
  const title = oneLine(message.title);
  const minutes = Math.round(CODE_TTL_MS / 60_000);
  const what = `${title}, version ${message.n}`;
  const text = [
    `Your code to sign ${what} is:`,
    "",
    `    ${message.code}`,
    "",
    `It works once, for ${minutes} minutes, and only for this version.`,
    "",
    "Type it on the signing page yourself. Don't pass it on: whoever types it signs as you.",
    "If you didn't ask for a code, ignore this email. Nothing is signed without it.",
    "",
  ].join("\n");
  // Mail apps strip <style>, so everything is inline and laid out with tables.
  const sans = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const html = [
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:24px 12px;background:#eceef1">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;table-layout:fixed;overflow-wrap:anywhere;background:#ffffff;border-radius:4px;font-family:${sans};font-size:15px;line-height:1.5;color:#15171c"><tr><td style="padding:28px">`,
    `<div style="padding:0 0 12px;border-bottom:2px solid #15171c;font-size:20px;font-weight:800;letter-spacing:-0.03em">YesDoc<span style="color:#e6ad00">.</span></div>`,
    `<p style="margin:26px 0 12px">Your code to sign <strong>${escapeHtml(what)}</strong> is:</p>`,
    `<p style="margin:6px 0 18px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:32px;line-height:1.2;font-weight:700;letter-spacing:6px"><strong>${escapeHtml(message.code)}</strong></p>`,
    `<p style="margin:0 0 12px">Type it on the signing page yourself. Don't pass it on: whoever types it signs as you.</p>`,
    `<p style="margin:0;font-size:13px;color:#5d6270">It works once, for ${minutes} minutes, and only for this version. If you didn't ask for a code, ignore this email. Nothing is signed without it.</p>`,
    "</td></tr></table></td></tr></table></body></html>",
  ].join("\n");
  return { from, to: message.to, subject: `${message.code} is your code to sign ${title}`, text, html };
}

/** A CodeSender that emails the code through a Mailer. */
export function mailCodeSender(mailer: Mailer, options: { from: string }): CodeSender {
  const from = checkFrom(options.from);
  return { send: (message) => mailer.send(codeMail(message, from)) };
}

// Mailers.

export type SmtpOptions = {
  /** `smtp://user:pass@host:587` (STARTTLS) or `smtps://user:pass@host:465`
   * (TLS from the first byte). Put special characters in the user or
   * password in percent form. */
  url: string;
  timeoutMs?: number;
};

/** Sends through any SMTP server, which every mail service offers.
 *
 * The connection must be encrypted: `smtp://` insists on STARTTLS and fails
 * if the server doesn't offer it, so a code never crosses the network in the
 * clear. The one exception is a server on this machine (localhost), such as
 * a mail catcher used while developing. */
export function smtpMailer(options: SmtpOptions): Mailer {
  let url: URL;
  try {
    url = new URL(options.url);
  } catch {
    throw new MailError("The SMTP address is not a URL. It looks like smtp://user:pass@host:587");
  }
  if (url.protocol !== "smtp:" && url.protocol !== "smtps:")
    throw new MailError("The SMTP address must start with smtp:// or smtps://");
  if (!url.hostname) throw new MailError("The SMTP address has no host");
  const secure = url.protocol === "smtps:";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const local = host === "localhost" || host === "127.0.0.1" || host === "::1";
  const timeout = options.timeoutMs ?? MAIL_TIMEOUT_MS;
  const user = decodeURIComponent(url.username);
  const transport = createTransport({
    host,
    port: url.port ? Number(url.port) : secure ? 465 : 587,
    secure,
    requireTLS: !secure && !local,
    ...(user ? { auth: { user, pass: decodeURIComponent(url.password) } } : {}),
    connectionTimeout: timeout,
    greetingTimeout: timeout,
    socketTimeout: timeout,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    async send(mail) {
      const replyTo = mail.replyTo !== undefined ? checkAddress(mail.replyTo, "Reply-To") : undefined;
      try {
        const info = await transport.sendMail({
          from: mail.from,
          ...(replyTo ? { replyTo } : {}),
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          ...(mail.attachments?.length ? { attachments: mail.attachments.map((one) => ({ filename: one.filename, content: Buffer.from(one.content) })) } : {}),
        });
        if (info.rejected.length > 0) throw new Error(`The server refused ${info.rejected.length} recipient(s)`);
      } catch (error) {
        throw new MailError(`SMTP delivery through ${host} failed: ${(error as Error).message}`, { cause: error });
      }
    },
  };
}

export type ResendOptions = {
  apiKey: string;
  /** For tests, and for hosts that route outbound calls themselves. */
  fetch?: typeof fetch;
  baseUrl?: string;
  timeoutMs?: number;
};

/** Sends through Resend's HTTP API, for hosts that block SMTP ports. */
export function resendMailer(options: ResendOptions): Mailer {
  if (!options.apiKey) throw new MailError("Resend needs an API key");
  const call = options.fetch ?? fetch;
  const endpoint = `${(options.baseUrl ?? "https://api.resend.com").replace(/\/+$/, "")}/emails`;
  return {
    async send(mail) {
      const replyTo = mail.replyTo !== undefined ? checkAddress(mail.replyTo, "Reply-To") : undefined;
      let response: Response;
      try {
        response = await call(endpoint, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`, "content-type": "application/json",
            ...(mail.idempotencyKey ? { "Idempotency-Key": mail.idempotencyKey } : {}),
          },
          body: JSON.stringify({
            from: mail.from,
            ...(replyTo ? { reply_to: replyTo } : {}),
            to: [mail.to],
            subject: mail.subject,
            text: mail.text,
            ...(mail.html ? { html: mail.html } : {}),
            ...(mail.tags ? { tags: Object.entries(mail.tags).map(([name, value]) => ({ name, value })) } : {}),
            ...(mail.attachments?.length ? { attachments: mail.attachments.map((one) => ({ filename: one.filename, content: Buffer.from(one.content).toString("base64") })) } : {}),
          }),
          signal: AbortSignal.timeout(Math.min(options.timeoutMs ?? MAIL_TIMEOUT_MS, mail.timeoutMs ?? Infinity)),
        });
      } catch (error) {
        throw new MailError(`Resend could not be reached: ${(error as Error).message}`, { cause: error });
      }
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new MailError(`Resend refused the email (${response.status}): ${body.slice(0, 300)}`);
      }
    },
  };
}

/** Keeps emails in memory instead of sending them. For tests only: it is
 * not offered by mailerFromEnv, because a host that used it would sign
 * documents on codes nobody received. */
export function memoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return { sent, send: async (mail) => void sent.push(mail) };
}

// Settings.

/** The mailer the environment asks for, or undefined if it asks for none.
 *
 *   YESDOC_SMTP_URL        smtp://user:pass@host:587 or smtps://user:pass@host:465
 *   YESDOC_RESEND_API_KEY  a Resend API key
 *   YESDOC_MAIL            "smtp" or "resend": only needed when both are set
 *
 * Wrong settings throw here, at startup, not when the first signer waits
 * for a code. */
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer | undefined {
  const smtp = env.YESDOC_SMTP_URL?.trim();
  const resend = env.YESDOC_RESEND_API_KEY?.trim();
  const pick = env.YESDOC_MAIL?.trim().toLowerCase();
  if (pick && pick !== "smtp" && pick !== "resend") throw new MailError(`YESDOC_MAIL must be "smtp" or "resend", not "${pick}"`);
  if (!pick && smtp && resend)
    throw new MailError("Both YESDOC_SMTP_URL and YESDOC_RESEND_API_KEY are set. Set YESDOC_MAIL to smtp or resend to pick one.");
  const kind = pick ?? (smtp ? "smtp" : resend ? "resend" : undefined);
  if (kind === "smtp") {
    if (!smtp) throw new MailError("YESDOC_MAIL=smtp needs YESDOC_SMTP_URL");
    return smtpMailer({ url: smtp });
  }
  if (kind === "resend") {
    if (!resend) throw new MailError("YESDOC_MAIL=resend needs YESDOC_RESEND_API_KEY");
    return resendMailer({ apiKey: resend });
  }
  return undefined;
}

/** The CodeSender the environment asks for: mailerFromEnv() plus
 * YESDOC_MAIL_FROM, the address codes come from. Undefined when no mailer
 * is set, so a host can fall back to demo mode or refuse to start. */
export function codeSenderFromEnv(env: NodeJS.ProcessEnv = process.env): CodeSender | undefined {
  const mailer = mailerFromEnv(env);
  if (!mailer) return undefined;
  const from = env.YESDOC_MAIL_FROM?.trim();
  if (!from) throw new MailError("Set YESDOC_MAIL_FROM to the address codes come from, e.g. Northwind Plumbing <sign@example.com>");
  return codeSenders(mailCodeSender(mailer, { from }), textSenderFromEnv(env));
}

/** Text-message codes, when Twilio is set: YESDOC_TWILIO_ACCOUNT_SID,
 * YESDOC_TWILIO_AUTH_TOKEN and YESDOC_TWILIO_FROM (a number such as
 * +15875550123, or a Messaging Service id starting MG). */
export function textSenderFromEnv(env: NodeJS.ProcessEnv = process.env): CodeSender | undefined {
  const accountSid = env.YESDOC_TWILIO_ACCOUNT_SID?.trim();
  const authToken = env.YESDOC_TWILIO_AUTH_TOKEN?.trim();
  const from = env.YESDOC_TWILIO_FROM?.trim();
  if (!accountSid && !authToken && !from) return undefined;
  if (!accountSid || !authToken || !from)
    throw new MailError("Text-message codes need all three of YESDOC_TWILIO_ACCOUNT_SID, YESDOC_TWILIO_AUTH_TOKEN and YESDOC_TWILIO_FROM.");
  return twilioCodeSender({ accountSid, authToken, from });
}

// Helpers.

const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** A From or Reply-To line is a bare address or `Name <address>`, on one line. */
function checkAddress(input: string, field = "From"): string {
  const value = typeof input === "string" ? input.trim() : "";
  const address = /^[^<>\r\n]*<([^<>]+)>$/.exec(value)?.[1] ?? value;
  if (/[\r\n]/.test(value) || !ADDRESS.test(address))
    throw new MailError(`The ${field} address must look like sign@example.com or Name <sign@example.com>, not "${value}"`);
  return value;
}

function checkFrom(from: string): string {
  return checkAddress(from, "From");
}

/** Titles come from the business. A header takes one line of them. */
function oneLine(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
