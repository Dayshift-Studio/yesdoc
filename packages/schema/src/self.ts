/** Make a private trial copy of a draft. Only one inbox may receive its
 * invitation, signing code and completed agreement. Leave the source alone. */
export function toSelf<T extends object>(draft: T, email: string): T {
  const { cc: _copies, ...doc } = draft as Record<string, unknown>;
  const from = doc.from && typeof doc.from === "object" ? doc.from : {};
  const toName = (doc.to as { name?: unknown } | undefined)?.name;
  const first = Array.isArray(doc.signers) ? doc.signers[0] : undefined;
  const signer = first && typeof first === "object"
    ? { id: first.id, name: first.name, email }
    : { id: "s1", name: typeof toName === "string" ? toName : "You", email };
  // Never transfer a second person's PDF fields. The normal checker will
  // reject a form whose spots need more than this one trial signer.
  return { ...doc, from: { ...from, email }, signers: [signer] } as T;
}
