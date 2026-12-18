import assert from "node:assert/strict";
import type { Proposal, Proposals } from "../src/proposals.ts";
import { sampleDoc } from "../src/draft-form.ts";

export async function holdsProposalReservation(store: Proposals) {
  const proposal: Proposal = { id: "reserve", kind: "new", input: sampleDoc("2026-12-01"), at: "2026-12-01T00:00:00Z", note: "", status: "waiting" };
  await store.add(proposal);
  const [first, second] = await Promise.all([store.reserveSend(proposal.id, "doc-a"), store.reserveSend(proposal.id, "doc-b")]);
  assert.ok(first);
  assert.equal(second, first);
  await store.add(proposal);
  assert.equal((await store.get(proposal.id))?.sentDocId, first);
  assert.equal(await store.settle(proposal.id, "dismissed"), false);
  assert.equal(await store.settle(proposal.id, "sent", "different"), false);
  assert.equal(await store.settle(proposal.id, "sent", first), true);
  assert.equal(await store.settle(proposal.id, "sent", first), false);
  assert.equal(await store.reserveSend(proposal.id, "third"), first);
  await store.recordInvitation(proposal.id, "wrong", true);
  assert.equal((await store.get(proposal.id))?.mailed, undefined);
  await store.recordInvitation(proposal.id, first, false);
  await store.recordInvitation(proposal.id, first, true);
  assert.equal((await store.get(proposal.id))?.mailed, false);
  const dismissed = { ...proposal, id: "dismissed-first" };
  await store.add(dismissed);
  assert.equal(await store.settle(dismissed.id, "dismissed"), true);
  assert.equal(await store.reserveSend(dismissed.id, "unused"), undefined);
}
