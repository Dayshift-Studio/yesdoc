/** Match readyToSign without changing the order of the document (or PDF field owners).
 * Signers can share a step and step numbers supplied by an assistant can have gaps. */
export function signingOrder<T extends { order?: number }>(signers: T[]) {
  const levels = [...new Set(signers.map(one => one.order ?? 1))].sort((a, b) => a - b);
  const step = (one: T) => levels.indexOf(one.order ?? 1) + 1;
  const groups: T[][] = levels.map(() => []);
  for (const one of signers) groups[step(one) - 1]!.push(one);
  return { groups, step };
}
