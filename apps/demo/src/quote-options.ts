// A standalone chat preview has no draft id or write capability. Give the
// widget a small, complete price table. It never prices, saves or sends.
import { createHash } from "node:crypto";
import { money, previewDoc, type Answers, type Doc, type ShownDoc } from "@yesdoc/core";

export function quoteOptions(doc: Doc, initial: ShownDoc) {
  if (doc.form || doc.parts.some(p => ("when" in p && p.when) || p.kind === "choice")) return;
  const controls: { part: number; row: number; id: string; group?: string }[] = [];
  const groups = new Map<string, string[]>();
  const payments: number[] = [];
  for (const [part, block] of doc.parts.entries()) {
    if (block.kind === "schedule") {
      if (block.steps.length > 12 || block.steps.some(s => s.every)) return;
      payments.push(part);
    }
    if (block.kind !== "lines") continue;
    for (const [row, item] of block.items.entries()) {
      if (item.qtyRange) return;
      if (item.kind !== "choice" && item.kind !== "optional") continue;
      if (controls.length >= 8) return;
      const group = item.kind === "choice" ? item.group : undefined;
      controls.push({ part, row, id: item.id, group });
      if (group) groups.set(group, [...(groups.get(group) ?? []), item.id]);
    }
  }
  if (!controls.length) return;
  let picks: Answers[] = [{}];
  for (const [name, ids] of groups) {
    if (ids.length * picks.length > 8) return;
    picks = picks.flatMap(p => ids.map(id => ({ ...p, group: { ...p.group, [name]: id } })));
  }
  for (const { id, group } of controls) {
    if (group) continue;
    if (picks.length * 2 > 8) return;
    picks = picks.flatMap(p => [false, true].map(value => ({ ...p, on: { ...p.on, [id]: value } })));
  }
  const selected = (shown: ShownDoc) => {
    const included = new Set(shown.parts.flatMap(p => p.kind === "lines" ? p.lines.map(l => l.id) : []));
    return controls.map(c => included.has(c.id));
  };
  const cash = (amount: number) => money(amount, doc.currency);
  const variants = [];
  for (const answers of picks) {
    const { shown, problems } = previewDoc(doc, answers);
    if (problems.length || shown.totalCents < 0) return;
    variants.push({
      selected: selected(shown),
      amounts: shown.parts.flatMap(p => p.kind === "schedule" ? p.steps.map(s => s.cents === undefined ? "" : cash(s.cents)) : []),
      totals: [...(doc.tax ? [cash(shown.subtotalCents), cash(shown.taxCents)] : []), cash(shown.totalCents)],
    });
  }
  // A host can replay the output and the private widget metadata separately.
  // Never pair one quote with another quote's prices.
  const id = createHash("sha256").update(JSON.stringify(doc)).digest("hex").slice(0, 24);
  return { id, controls: controls.map(({ part, row, group }) => ({ part, row, group })), payments, initial: selected(initial), variants };
}
