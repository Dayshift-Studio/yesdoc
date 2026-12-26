/**
 * The one look every agreement email wears: a short lead, the agreement itself as a card
 * (what it is, who it is from, what it comes to), one button, and small links after.
 * Mail apps strip <style>, so everything is inline and laid out with tables.
 */
import { escape } from "./html.ts";

/**
 * How the email is dressed. The brand is worn as letterhead only: its mark or name
 * over one rule in its colour. The button and links are in the signer's ink, whoever sent it.
 */
export type Look = {
  /** Behind the letterhead: white, or the band a white logo needs. */
  band: string;
  /** The letterhead's rule: the brand's colour, or the print's. */
  rule: string;
  /** Text colour. */
  ink: string;
  /** Font stack for the letterhead. */
  face: string;
  /** The letterhead's HTML: a wordmark, a logo or a name. Already escaped. */
  head: string;
  /** The button's colour and its text, when the brand sets them; the signer's ink when not. */
  button?: { bg: string; fg: string };
};

export type Link = { label: string; href: string };

export type Letter = {
  /** Shown by mail apps beside the subject, before the email is opened. */
  preview?: string;
  /** The first lines, plain text. Each string is a paragraph. */
  lead: string[];
  /** A code to type, large and on its own so it can be read, copied or filled in by the phone. */
  code?: string;
  /** Someone's own words, set off as a quote after the lead. */
  quote?: string;
  /** The agreement as a card. */
  card?: { kicker?: string; title: string; from?: string; total?: string; totalLabel?: string; signed?: string; rows?: { label: string; value: string }[] };
  /** Short headed lists after the card: what each side agreed to, what happens next. */
  sections?: { title: string; intro?: string; items: string[]; more?: string }[];
  /** The one button. */
  button?: Link;
  /** Sender completion receipt, with the primary action above the details. */
  senderCopy?: boolean;
  /** A quiet line under the button. */
  note?: string;
  /** Small buttons, with a line that says what they are for. */
  chips?: { intro: string; links: Link[] };
  /** Short lines after, each with at most one link in it. */
  after?: { before?: string; link?: Link; after?: string }[];
  /** The footer line. */
  foot?: string;
  /** When set, "YesDoc" in the HTML footer links here. */
  footHref?: string;
};

const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** The document's face, as near as a mail app comes to the page's Newsreader. */
const SERIF = "'Iowan Old Style','Palatino Linotype',Palatino,Georgia,'Times New Roman',serif";
const WORDMARK = `'Bricolage Grotesque',${SANS}`;
/** The sender's print, and the signer's ink: the button and links, as on the page. */
const PRINT = "#15171c";
const HAND = "#2433a0";

/** YesDoc's own look, for agreements from a business with no brand yet. */
export function plainLook(): Look {
  return {
    band: "#ffffff",
    rule: PRINT,
    ink: PRINT,
    face: SANS,
    head: `<div style="font-family:${WORDMARK};font-size:20px;font-weight:800;letter-spacing:-0.03em;color:${PRINT}">YesDoc<span style="color:#e6ad00">.</span></div>`,
  };
}

/** The email as HTML. */
export function letterHtml(look: Look, letter: Letter): string {
  const muted = "#5d6270";
  const line = "#e3e5ea";
  const lead =
    letter.lead.map((one) => `<p style="margin:0 0 12px">${escape(one)}</p>`).join("") +
    (letter.code ? `<p style="margin:6px 0 18px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:32px;line-height:1.2;font-weight:700;letter-spacing:6px;color:${look.ink}">${escape(letter.code)}</p>` : "") +
    (letter.quote ? `<blockquote style="margin:4px 0 18px;padding:2px 0 2px 16px;border-left:3px solid ${HAND};font-size:16px;color:${look.ink}">${escape(letter.quote).replace(/\n/g, "<br>")}</blockquote>` : "");
  const accent = letter.senderCopy ? "#146446" : HAND;
  const buttonColor = look.button?.bg ?? (letter.senderCopy ? PRINT : HAND);
  const card = letter.card
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;border:1px solid ${line};border-radius:${letter.senderCopy ? 12 : 4}px;background:#ffffff"><tr><td style="padding:20px 22px">${
        letter.card.kicker ? `<div style="font-size:13px;font-weight:600;color:${accent};margin:0 0 6px">${escape(letter.card.kicker)}</div>` : ""
      }<h1 style="margin:0;font-family:${SERIF};font-size:23px;line-height:1.2;font-weight:500;color:${look.ink}">${escape(letter.card.title)}</h1>${
        letter.card.from ? `<div style="margin-top:4px;font-size:14px;color:${muted}">From ${escape(letter.card.from)}</div>` : ""
      }${
        letter.card.total
          ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;border-top:1px solid ${line}"><tr><td style="padding-top:12px;font-size:14px;color:${muted}">${escape(letter.card.totalLabel ?? "Total")}</td><td align="right" style="padding-top:12px;font-size:18px;font-weight:700;color:${look.ink};white-space:nowrap">${escape(letter.card.total)}</td></tr></table>`
          : ""
      }${
        (letter.card.rows ?? []).map(row =>
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px"><tr><td valign="top" width="35%" style="font-size:14px;color:${muted};padding-right:8px;overflow-wrap:normal;word-break:normal">${escape(row.label)}</td><td valign="top" align="right" style="font-size:14px;font-weight:600">${escape(row.value)}</td></tr></table>`
        ).join("")
      }${
        letter.card.signed ? `<div style="margin-top:12px;font-size:13px;color:${muted}"><span style="color:${accent}">&#10003;</span> ${escape(letter.card.signed)}</div>` : ""
      }</td></tr></table>`
    : "";
  const sections = (letter.sections ?? [])
    .filter((one) => one.items.length || one.intro)
    .map(
      (one) =>
        `<div style="margin:0 0 18px"><h2 style="font-size:12px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${muted};margin:0 0 6px">${escape(one.title)}</h2>${
          one.intro ? `<p style="margin:0 0 6px;font-size:15px;color:${look.ink}">${escape(one.intro)}</p>` : ""
        }${
          one.items.length
            ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${one.items
                .map((item) => `<tr><td valign="top" style="width:16px;padding:3px 0;font-size:15px;color:${muted}">&middot;</td><td style="padding:3px 0;font-size:15px;color:${look.ink}">${escape(item)}</td></tr>`)
                .join("")}</table>`
            : ""
        }${one.more ? `<p style="margin:4px 0 0;font-size:13px;color:${muted}">${escape(one.more)}</p>` : ""}</div>`,
    )
    .join("");
  const sectionsBlock = sections ? `<div style="margin:0 0 8px">${sections}</div>` : "";
  const button = letter.button
    ? `<table role="presentation"${letter.senderCopy ? ` width="100%"` : ""} cellpadding="0" cellspacing="0" style="margin:0 0 ${letter.note ? 10 : 22}px"><tr><td style="border-radius:8px;background:${buttonColor}"><a href="${escape(letter.button.href)}" style="display:block;text-align:center;padding:13px 14px;border-radius:8px;background:${buttonColor};color:${look.button?.fg ?? "#ffffff"};font-size:16px;font-weight:600;text-decoration:none">${escape(letter.button.label)}</a></td></tr></table>`
    : "";
  const note = letter.note ? `<p style="margin:0 0 22px;font-size:13px;color:${muted}">${escape(letter.note)}</p>` : "";
  const chips = letter.chips?.links.length
    ? `<div style="margin:0 0 18px;padding-top:18px;border-top:1px solid ${line}"><p style="margin:0 0 10px;font-size:14px;color:${look.ink}">${escape(letter.chips.intro)}</p>${letter.chips.links
        .map(
          (one) =>
            `<a href="${escape(one.href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 14px;line-height:22px;border:1px solid ${line};border-radius:6px;background:#ffffff;color:${look.ink};font-size:13px;font-weight:600;text-decoration:none">${escape(one.label)}</a>`,
        )
        .join("")}</div>`
    : "";
  const after = (letter.after ?? [])
    .map(
      (one) =>
        `<p style="margin:0 0 10px;font-size:14px;color:${muted}">${escape(one.before ?? "")}${
          one.link ? `<a href="${escape(one.link.href)}" style="color:${HAND};font-weight:600;text-decoration:underline">${escape(one.link.label)}</a>` : ""
        }${escape(one.after ?? "")}</p>`,
    )
    .join("");
  const preview = letter.preview
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escape(letter.preview)}</div>`
    : "";
  const footText = letter.foot ?? "Sent with YesDoc";
  const foot =
    letter.footHref && footText.includes("YesDoc")
      ? escape(footText).replace("YesDoc", `<a href="${escape(letter.footHref)}" style="color:${muted};text-decoration:underline">YesDoc</a>`)
      : escape(footText);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escape(letter.card?.title || "YesDoc")}</title></head><body style="margin:0;padding:24px 12px;background:#eceef1">${preview}<div role="main"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;table-layout:fixed;word-wrap:break-word;overflow-wrap:anywhere;background:#ffffff;border-radius:4px;font-family:${SANS};font-size:15px;line-height:1.5;color:${look.ink}"><tr><td style="padding:28px 28px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed"><tr><td style="padding:${look.band.toLowerCase() === "#ffffff" ? "0 0 12px" : "16px 18px"};background:${look.band};${look.band.toLowerCase() === "#ffffff" ? `border-bottom:2px solid ${look.rule}` : "border-radius:3px"}">${look.head}</td></tr></table></td></tr><tr><td style="padding:26px 28px 8px">${lead}${card}${letter.senderCopy ? button + note + sectionsBlock : sectionsBlock + button + note}${chips}${after}</td></tr><tr><td style="padding:8px 28px 22px;font-size:12px;color:${muted}">${foot}</td></tr></table></td></tr></table></div></body></html>`;
}

/** The same email as plain text, for mail apps that show no HTML: every link written out. */
export function letterText(letter: Letter): string {
  const out: string[] = [];
  out.push(letter.lead.join("\n\n"));
  if (letter.code) out.push(`    ${letter.code}`);
  if (letter.quote) out.push(letter.quote.split("\n").map((line) => `> ${line}`).join("\n"));
  if (letter.card) {
    out.push(
      [
        ...(letter.card.kicker ? [letter.card.kicker] : []),
        `"${letter.card.title}"${letter.card.from ? ` from ${letter.card.from}` : ""}`,
        ...(letter.card.total ? [`${letter.card.totalLabel ?? "Total"}: ${letter.card.total}`] : []),
        ...(letter.card.rows ?? []).map(row => `${row.label}: ${row.value}`),
        ...(letter.card.signed ? [letter.card.signed] : []),
      ].join("\n"),
    );
  }
  function action() {
    if (letter.button) out.push(`${letter.button.label}:\n${letter.button.href}`);
    if (letter.note) out.push(letter.note);
  }
  if (letter.senderCopy) action();
  for (const one of letter.sections ?? []) {
    if (!one.items.length && !one.intro) continue;
    out.push([`${one.title}:`, ...(one.intro ? [one.intro] : []), ...one.items.map((item) => `- ${item}`), ...(one.more ? [one.more] : [])].join("\n"));
  }
  if (!letter.senderCopy) action();
  if (letter.chips?.links.length) out.push([letter.chips.intro, ...letter.chips.links.map((one) => `${one.label.replace(/^Open in /, "")}: ${one.href}`)].join("\n"));
  for (const one of letter.after ?? []) out.push(`${one.before ?? ""}${one.link ? (one.link.label === one.link.href ? one.link.href : `${one.link.label} (${one.link.href})`) : ""}${one.after ?? ""}`);
  if (letter.foot) out.push(letter.foot);
  return out.filter(Boolean).join("\n\n");
}
