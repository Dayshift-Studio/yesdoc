// @yesdoc/schema: the parts a document is made of, and a checker whose errors
// say what to fix. No dependencies; runs in a browser, a server or an agent's
// sandbox.

export * from "./types.ts";
export { check, checkAnswers, isDoc } from "./check.ts";
export { PART_KINDS, SCHEMA_VERSION } from "./check.ts";
export { changes, money, type Change } from "./changes.ts";
export { room, type Room } from "./room.ts";
export { answerAt, emptyAnswers, hidden, lineChoices, whenSays } from "./when.ts";
export { aimedAtAssistant, aimedText } from "./aimed.ts";
export { hasUnseen, unhide } from "./unseen.ts";
export { toSelf } from "./self.ts";
export { basisPoints, settleSchedule, stepSays, type SettledStep } from "./schedule.ts";
export { addMonths, ladderSays, refundSays, settleLadder, settleTerm, termSays, type SettledRung, type SettledTerm } from "./terms.ts";
export { applyMoves, draftShape, MOVE_OPS, type DraftInput, type Move, type Place } from "./moves.ts";
