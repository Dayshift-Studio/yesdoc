// A PDF someone uploads to sign themselves.
import type { Doc, FrozenDoc } from "@yesdoc/core";

/** For display and excluding personal paperwork from reusable layouts.
 * The account check, never this marker, determines who can sign. */
export function isPersonalPdf(doc: Doc | FrozenDoc): boolean {
  return !!doc.form && doc.parts.length === 1 && doc.parts[0]?.id === "personal_signature" &&
    doc.parts[0].kind === "text" && doc.signers.length === 1 && !doc.cc?.length &&
    !!doc.from.email && doc.from.email === doc.signers[0]!.email;
}
