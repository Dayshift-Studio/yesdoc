// A deadline is a day, and a day starts and ends at a different moment in
// each place. An agreement's days are counted in one named time zone, so "the
// last day to give notice" runs to midnight where the business is.

/** The shape of a time zone's name: "UTC" or a place, such as "America/Edmonton". */
const NAME = /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)$/;

/** Whether this names a time zone the calendar knows. */
export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== "string" || zone.length > 80 || !NAME.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The day (YYYY-MM-DD) it is in a time zone at a moment. */
export function dayIn(at: Date | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, calendar: "iso8601", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(at));
  const part = (type: string) => parts.find((one) => one.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A time zone in words: "Edmonton time". */
export const zoneSays = (zone: string) => (zone === "UTC" ? "UTC" : `${zone.split("/").at(-1)!.replaceAll("_", " ")} time`);
