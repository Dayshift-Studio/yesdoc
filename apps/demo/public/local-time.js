// Moments on a page in the reader's own time: "Dec 5, 2026, 10:04 PM" where they are, not UTC.
for (const time of document.querySelectorAll("time[data-local]")) {
  const date = new Date(time.getAttribute("datetime"));
  if (Number.isNaN(date.getTime())) continue;
  // This year's dates need no year.
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  time.textContent = date.toLocaleString(undefined, { month: "short", day: "numeric", ...year, hour: "numeric", minute: "2-digit" });
  time.title = `${date.toLocaleString("en-CA", { timeZone: "UTC", dateStyle: "medium", timeStyle: "short" })} UTC`;
}
