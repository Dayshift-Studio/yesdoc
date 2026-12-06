/**
 * The one look every agreement email wears: a short lead, the agreement itself as a card
 * (what it is, who it is from, what it comes to), one button, and small links after.
 * Mail apps strip <style>, so everything is inline and laid out with tables.
 */
import { escape } from "./html.ts";

/** How the email is dressed: the business's brand when it has one, YesDoc's own when not. */
export type Look = {
  /** Background of the header band. */
  band: string;
  /** Text colour. */
  ink: string;
  /** Button colour, and the colour of links. */
  accent: string;
  /** Text on the button. */
  onAccent: string;
  /** Font stack for the header. */
  face: string;
  /** The header's HTML: a wordmark, a logo or a name. Already escaped. */
  head: string;
};

export type Link = { label: string; href: string };

export type Letter = {
  /** Shown by mail apps beside the subject, before the email is opened. */
  preview?: string;
  /** The first lines, plain text. Each string is a paragraph. */
  lead: string[];
  /** The agreement as a card. */
  card?: { kicker?: string; title: string; from?: string; total?: string; totalLabel?: string };
  /** The one button. */
  button?: Link;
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

/** YesDoc's own look, for agreements from a business with no brand yet. */
export function plainLook(): Look {
  return {
    band: "#ffffff",
    ink: "#14161c",
    accent: "#25318f",
    onAccent: "#ffffff",
    face: SANS,
    head: `<div style="font-family:${SANS};font-size:20px;font-weight:700;letter-spacing:-0.01em;color:#14161c">Yes<span style="color:#25318f">Doc</span></div>`,
  };
}

/** The email as HTML. */
export function letterHtml(look: Look, letter: Letter): string {
  const muted = "#6b6e76";
  const line = "#e6e6e1";
  const plainBand = /^#f{3}(f{3})?$/i.test(look.band);
  const lead = letter.lead.map((one) => `<p style="margin:0 0 12px">${escape(one)}</p>`).join("");
  const card = letter.card
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;border:1px solid ${line};border-radius:10px;background:#fafaf8"><tr><td style="padding:18px 20px">${
        letter.card.kicker ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${muted};margin:0 0 6px">${escape(letter.card.kicker)}</div>` : ""
      }<div style="font-size:20px;line-height:1.3;font-weight:700;color:${look.ink}">${escape(letter.card.title)}</div>${
        letter.card.from ? `<div style="margin-top:4px;font-size:14px;color:${muted}">From ${escape(letter.card.from)}</div>` : ""
      }${
        letter.card.total
          ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;border-top:1px solid ${line}"><tr><td style="padding-top:12px;font-size:14px;color:${muted}">${escape(letter.card.totalLabel ?? "Total")}</td><td align="right" style="padding-top:12px;font-size:18px;font-weight:700;color:${look.ink};white-space:nowrap">${escape(letter.card.total)}</td></tr></table>`
          : ""
      }</td></tr></table>`
    : "";
  const button = letter.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 ${letter.note ? 10 : 22}px"><tr><td style="border-radius:8px;background:${look.accent}"><a href="${escape(letter.button.href)}" style="display:inline-block;padding:13px 26px;border-radius:8px;background:${look.accent};color:${look.onAccent};font-size:16px;font-weight:600;text-decoration:none">${escape(letter.button.label)}</a></td></tr></table>`
    : "";
  const note = letter.note ? `<p style="margin:0 0 22px;font-size:13px;color:${muted}">${escape(letter.note)}</p>` : "";
  const chips = letter.chips?.links.length
    ? `<div style="margin:0 0 18px;padding-top:18px;border-top:1px solid ${line}"><p style="margin:0 0 10px;font-size:14px;color:${look.ink}">${escape(letter.chips.intro)}</p>${letter.chips.links
        .map(
          (one) =>
            `<a href="${escape(one.href)}" style="display:inline-block;margin:0 8px 8px 0;padding:7px 14px;border:1px solid ${line};border-radius:999px;background:#ffffff;color:${look.ink};font-size:13px;font-weight:600;text-decoration:none">${escape(one.label)}</a>`,
        )
        .join("")}</div>`
    : "";
  const after = (letter.after ?? [])
    .map(
      (one) =>
        `<p style="margin:0 0 10px;font-size:14px;color:${muted}">${escape(one.before ?? "")}${
          one.link ? `<a href="${escape(one.link.href)}" style="color:${look.accent};font-weight:600;text-decoration:none">${escape(one.link.label)}</a>` : ""
        }${escape(one.after ?? "")}</p>`,
    )
    .join("");
  const preview = letter.preview
    ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escape(letter.preview)}</div>`
    : "";
  const footText = letter.foot ?? "Sent with YesDoc";
  const foot =
    letter.footHref && footText.includes("YesDoc")
      ? escape(footText).replace("YesDoc", `<a href="${escape(letter.footHref)}" style="color:#6b6e76;text-decoration:underline">YesDoc</a>`)
      : escape(footText);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:24px 12px;background:#f4f4f2">${preview}<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;font-family:${SANS};font-size:15px;line-height:1.5;color:${look.ink}"><tr><td style="padding:24px 28px;background:${look.band};border-radius:12px 12px 0 0${plainBand ? `;border-bottom:1px solid ${line}` : ""}">${look.head}</td></tr><tr><td style="padding:26px 28px 8px">${lead}${card}${button}${note}${chips}${after}</td></tr><tr><td style="padding:8px 28px 22px;font-size:12px;color:#9a9a96">${foot}</td></tr></table></td></tr></table></body></html>`;
}

/** The same email as plain text, for mail apps that show no HTML: every link written out. */
export function letterText(letter: Letter): string {
  const out: string[] = [];
  out.push(letter.lead.join("\n\n"));
  if (letter.card) {
    out.push(
      [
        `"${letter.card.title}"${letter.card.from ? ` from ${letter.card.from}` : ""}`,
        ...(letter.card.total ? [`${letter.card.totalLabel ?? "Total"}: ${letter.card.total}`] : []),
      ].join("\n"),
    );
  }
  if (letter.button) out.push(`${letter.button.label}:\n${letter.button.href}`);
  if (letter.note) out.push(letter.note);
  if (letter.chips?.links.length) out.push([letter.chips.intro, ...letter.chips.links.map((one) => `${one.label.replace(/^Open in /, "")}: ${one.href}`)].join("\n"));
  for (const one of letter.after ?? []) out.push(`${one.before ?? ""}${one.link ? (one.link.label === one.link.href ? one.link.href : `${one.link.label} (${one.link.href})`) : ""}${one.after ?? ""}`);
  return out.filter(Boolean).join("\n\n");
}
