// Reminders YesDoc sends by itself, once the sender asks for them on an
// agreement. A daily run picks up what is due. It can be missed, repeated or
// cut short, so each row is leased until the next day before any mail goes.

export const REMIND_DAYS = { least: 2, most: 14 } as const;
/** How many go out by themselves before they stop. */
export const REMIND_TIMES = 5;

export type Reminders = {
  /** Days between emails about the agreement, whoever sent the last one. */
  every: number;
  left: number;
  /** When a run may next pick it up. */
  dueAt: string;
  /** The version signed when they were turned on, 0 for none. A later signature ends them. */
  after: number;
  /** A new opt-in gets a new id even if the dates match a cancelled one. */
  generation?: string;
  /** Bound to the approved signer addresses. Older rows lack this and require confirmation. */
  audience?: string;
};

/** Convex may return object fields in a different order. Compare the actual lease. */
export function sameReminder(row: Reminders | undefined, claimed: Reminders) {
  return row?.dueAt === claimed.dueAt && row.every === claimed.every && row.left === claimed.left &&
    row.after === claimed.after && row.audience === claimed.audience && row.generation === claimed.generation;
}

const DAY = 86_400_000;
/** Mid-morning in most of North America. */
const HOUR = 15;
export const remindersFit = (every: unknown): every is number =>
  Number.isInteger(every) && (every as number) >= REMIND_DAYS.least && (every as number) <= REMIND_DAYS.most;

/** The run on the day `every` days after `from`. */
export function dueAfter(from: Date, every: number): string {
  const day = new Date(from.getTime() + every * DAY);
  day.setUTCHours(HOUR, 0, 0, 0);
  return day.toISOString();
}

/** When the next one goes, counted from the latest signing email but never earlier than the next run. */
export function nextDue(now: Date, every: number, mailedAt?: string): string {
  const due = dueAfter(mailedAt ? new Date(mailedAt) : now, every);
  if (due > now.toISOString()) return due;
  const today = dueAfter(now, 0);
  return today > now.toISOString() ? today : dueAfter(now, 1);
}

/** Holds a row through one run. If the run dies, the next day picks it up again. */
export const leased = (row: Reminders, until: string): Reminders => ({ ...row, dueAt: until });

/** For the sender's own assistant. */
export const remindersSaid = (row?: Reminders) => row
  ? { on: true, everyDays: row.every, next: row.dueAt.slice(0, 10), left: row.left }
  : { on: false };
