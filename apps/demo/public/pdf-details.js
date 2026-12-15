// Read only the header of the current PDF, in the browser. Text order alone
// interleaves the two sides of a "From | Bill to" invoice. Keep the columns.
function headerCells(items, view) {
  const [left, bottom, right, top] = view;
  const lines = [];
  for (const item of items) {
    if (!item.str?.trim()) continue;
    const [a, b, c, d, x, y] = item.transform;
    if (a <= 0 || d <= 0 || Math.abs(b) > .1 || Math.abs(c) > .1 || x < left || x >= right || y > top || y < bottom + (top - bottom) * .36) continue;
    if (item.str.length > 250 || item.height < 5) continue;
    lines.push({ text: item.str, x, y, end: x + item.width, height: item.height });
    if (lines.length > 1200) return [];
  }
  lines.sort((a, b) => b.y - a.y || a.x - b.x);
  const cells = [];
  for (let i = 0; i < lines.length;) {
    const row = [lines[i++]];
    while (i < lines.length && row[0].y - lines[i].y < 2.5) row.push(lines[i++]);
    row.sort((a, b) => a.x - b.x);
    let cell;
    for (const part of row) {
      const gap = cell ? part.x - cell.end : Infinity;
      if (gap > Math.max(12, part.height * 1.3)) {
        cell = part;
        cells.push(cell);
      } else {
        cell.text += (gap > 1.5 ? " " : "") + part.text;
        cell.end = part.end;
      }
    }
  }
  for (const cell of cells) cell.text = cell.text.replace(/\s+/g, " ").trim();
  return cells;
}

const customer = /^(bill(?:ed)? to|sold to|prepared for|customer(?: name)?|client(?: name)?|signer(?: name)?)(?:\s*:\s*(.*))?$/i;
const sender = /^(from|prepared by|issued by|seller|vendor)(?:\s*:\s*(.*))?$/i;
const boundary = /^(?:ship to|deliver to|service address|remit|payment|description|item|terms|subtotal|total|date|due date|invoice|quote|estimate|notes|signature|phone)\b/i;
const emailLine = /^(?:(?:customer |client |signer )?e-?mail(?: address)?\s*:\s*)?([a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,})$/i;

function validName(text) {
  return text && text.length <= 100 && /^\p{L}[\p{L}\p{M}\d .,()&'’–-]+$/u.test(text)
    && !boundary.test(text) && !/^(?:address|name|email|e-mail|contact|attn|billing address|company|page|po box)\b/i.test(text);
}

// A billing contact is only a suggestion. Never select an arbitrary address
// from a footer or another column, even when it's the only one in the file.
function party(cells, role) {
  const matches = cells.filter(c => role.test(c.text));
  if (matches.length !== 1) return;
  const label = matches[0];
  const [, source, inline] = label.text.match(role);
  const nearby = cells.filter(c => c !== label && c.y < label.y - 2.5 && label.y - c.y <= 100 && Math.abs(c.x - label.x) < 16);
  const first = nearby[0];
  const name = inline || (first && label.y - first.y <= 32 ? first.text : "");
  if (!validName(name) || sender.test(name) || customer.test(name)) return;
  const emails = new Set();
  let last = label;
  for (const line of nearby) {
    if (last.y - line.y > 32 || boundary.test(line.text) || sender.test(line.text) || customer.test(line.text)) break;
    const email = emailLine.exec(line.text)?.[1];
    if (email && email.length <= 254) emails.add(email);
    else if (line.text.includes("@")) return { source, name };
    last = line;
  }
  return { source, name, email: emails.size === 1 ? [...emails][0] : undefined };
}

function documentTitle(cells, client) {
  const titles = new Set();
  const kinds = new Set();
  for (const cell of cells) {
    const match = /^(invoice|quote|estimate|proposal|work order|agreement|contract)(?:\s*(?:#|no\.?|number|id|:)\s*:?\s*([a-z0-9_-]*))?$/i.exec(cell.text);
    if (!match) continue;
    const kind = match[1][0].toUpperCase() + match[1].slice(1).toLowerCase();
    kinds.add(kind);
    if (match[2] === undefined) continue;
    const id = match[2] || cells.find(c => c.x >= cell.end && c.x - cell.end < 120 && Math.abs(c.y - cell.y) < 3)?.text;
    if (id && /^(?=.*\d)[a-z0-9][a-z0-9_-]{0,31}$/i.test(id) && !/^\d{4}-\d\d-\d\d$/.test(id)) titles.add(kind + " #" + id);
  }
  if (kinds.size !== 1 || titles.size > 1) return;
  return [...titles][0] || (client ? [...kinds][0] + " · " + client : undefined);
}

export function pdfDetails(items, view) {
  if (!items.some(i => i.str?.trim())) return { noText: true };
  const cells = headerCells(items, view);
  const from = party(cells, sender);
  const contact = party(cells, customer);
  if (contact?.email && contact.email.toLowerCase() === from?.email?.toLowerCase()) delete contact.email;
  if (contact && /\b(?:ltd|inc|llc|llp|corp|corporation|limited|co|company)\.?$/i.test(contact.name)) contact.organization = true;
  return { title: documentTitle(cells, contact?.name), from: from?.name, contact };
}
