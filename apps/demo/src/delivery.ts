// Host operations stay separate from the immutable signature record.
// Never store addresses, message bodies, provider errors, IPs or agent notes.
export type Delivery = {
  rev: number;
  failed: string[]; // signer ids for this revision only
  acceptedAt?: string; // first provider acceptance of an external invitation
  returned?: boolean; // one bit per document, never a reader timeline
};
export type DeliveryUpdate = { returned: true } | { rev: number; failed: string[]; attempted: string[]; acceptedAt?: string };

export function updateDelivery(previous: Delivery | undefined, event: DeliveryUpdate): Delivery {
  const before = previous ?? { rev: 0, failed: [] };
  if ("returned" in event) return { ...before, returned: true };
  const result = { ...before };
  if (event.acceptedAt && (!before.acceptedAt || event.acceptedAt < before.acceptedAt)) result.acceptedAt = event.acceptedAt;
  if (event.rev < before.rev) return result;
  const untried = event.rev === before.rev ? before.failed.filter((id) => !event.attempted.includes(id)) : [];
  return { ...result, rev: event.rev, failed: [...new Set([...untried, ...event.failed])] };
}
