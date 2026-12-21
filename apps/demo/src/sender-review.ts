import { isDeepStrictEqual } from "node:util";
import { money, previewDoc, type Doc } from "@yesdoc/core";

/** Never infer an amount from the reader's words or the shortened diff.
 * Offer inline approval only when the displayed edits account for every
 * difference. More complex requests keep their full business-page review. */
export function senderReview(doc: Doc, wanted: Doc) {
  const copy = structuredClone(doc);
  const price = (n: number) => money(n, doc.currency).replace(/\.00$/, "");
  const rows: { label: string; before: string; after: string; extra?: boolean }[] = [];
  for (const [index, part] of copy.parts.entries()) {
    const next = wanted.parts[index];
    if (!next || next.id !== part.id) continue;
    if (part.kind === "text" && next.kind === "text" && part.text !== next.text) {
      rows.push({ label: "Wording", before: part.text, after: next.text });
      part.text = next.text;
    }
    if (part.kind !== "lines" || next.kind !== "lines") continue;
    for (const [i, item] of part.items.entries()) {
      const to = next.items[i];
      if (!to || to.id !== item.id) continue;
      if (item.text !== to.text) {
        rows.push({ label: "Line item", before: item.text, after: to.text });
        item.text = to.text;
      }
      if (item.unitCents !== to.unitCents) {
        const unit = item.unit ? "/" + item.unit : item.qty !== 1 || item.qtyRange ? " each" : "";
        rows.push({ label: item.text, before: price(item.unitCents) + unit, after: price(to.unitCents) + unit,
          ...(item.kind === "optional" && !item.on && to.kind === "optional" && !to.on ? { extra: true } : {}) });
        item.unitCents = to.unitCents;
      }
    }
  }
  const total = (d: Doc) => {
    const p = previewDoc(d);
    return price(p.shown.totalCents) + (["CAD","USD"].includes(d.currency) ? " " + d.currency : "");
  };
  const priced = [...doc.parts, ...wanted.parts].some(p => p.kind === "lines");
  return {
    ...(priced ? { before: total(doc), after: total(wanted) } : {}),
    rows, exact: rows.length > 0 && isDeepStrictEqual(copy, wanted),
  };
}
