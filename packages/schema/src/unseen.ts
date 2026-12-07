// Characters a person never sees but a model reads: Unicode tag characters
// (which can spell out whole hidden sentences), bidirectional overrides and
// isolates (which reorder what is shown against what is stored), and
// zero-width spaces and joiners used to hide or split words. A document is
// refused with them; words someone typed (asks, notes, answers) have them
// taken out, so what both sides and their agents read is what a person sees.
//
// The zero-width joiner and non-joiner stay: emoji and several scripts need them.

const UNSEEN = /[\u{E0000}-\u{E007F}‪-‮⁦-⁩​‎‏⁠-⁤﻿᠎؜]/gu;

/** Whether the text holds a character people can't see. */
export function hasUnseen(text: string): boolean {
  UNSEEN.lastIndex = 0;
  return UNSEEN.test(text);
}

/** The text with those characters taken out. */
export function unhide(text: string): string {
  return text.replace(UNSEEN, "");
}
