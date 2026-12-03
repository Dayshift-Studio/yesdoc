// Scores what readForm finds on a form against the truth.

import { readForm, type Decide, type Spot } from "../src/form.ts";
import type { EvalForm, Truth } from "./forms.ts";

export type Score = {
  name: string;
  about: string;
  needsEyes: boolean;
  needsModel: boolean;
  expected: number;
  /** Found, at the right place, as the right kind. */
  right: number;
  /** Found at the right place, as the wrong kind. */
  wrongKind: { truth: Truth; found: Spot }[];
  missed: Truth[];
  /** Found where there is nothing to sign. */
  extra: Spot[];
};

/** A found spot sits on an expected place: most of the shorter one lies along the other, on about the same line. */
export function sameSpot(truth: Truth, spot: { page: number; x: number; y: number; w: number; h: number }): boolean {
  if (truth.page !== spot.page) return false;
  const along = Math.min(truth.x + truth.w, spot.x + spot.w) - Math.max(truth.x, spot.x);
  if (along < Math.min(truth.w, spot.w) * 0.6) return false;
  if (Math.abs(truth.w - spot.w) > Math.max(truth.w, spot.w) * 0.5) return false;
  return Math.abs(truth.y - spot.y) <= 8;
}

export async function score(form: EvalForm, decide?: Decide): Promise<Score> {
  const spots = (await readForm(form.bytes, { decide })).spots.filter((spot) => !spot.suggested);
  const taken = new Set<Spot>();
  const result: Score = { name: form.name, about: form.about, needsEyes: Boolean(form.needsEyes), needsModel: Boolean(form.needsModel), expected: form.truth.length, right: 0, wrongKind: [], missed: [], extra: [] };
  for (const truth of form.truth) {
    const at = spots.filter((spot) => !taken.has(spot) && sameSpot(truth, spot));
    const found = at.find((spot) => spot.kind === truth.kind) ?? at[0];
    if (!found) result.missed.push(truth);
    else {
      taken.add(found);
      if (found.kind === truth.kind) result.right += 1;
      else result.wrongKind.push({ truth, found });
    }
  }
  result.extra = spots.filter((spot) => !taken.has(spot));
  return result;
}

export type Totals = { expected: number; right: number; found: number; recall: number; precision: number };

export function totals(scores: Score[]): Totals {
  const expected = scores.reduce((sum, one) => sum + one.expected, 0);
  const right = scores.reduce((sum, one) => sum + one.right, 0);
  const found = scores.reduce((sum, one) => sum + one.right + one.wrongKind.length + one.extra.length, 0);
  return { expected, right, found, recall: expected ? right / expected : 1, precision: found ? right / found : 1 };
}
