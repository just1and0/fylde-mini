/**
 * PART 2 - implement this.
 *
 * Return the UK calendar date ("YYYY-MM-DD") on which an order that our
 * prescriber approved at `approvedAt` will be dispatched by the pharmacy.
 *
 * Rules:
 *  - The pharmacy dispatches Monday to Friday only.
 *  - Orders approved BEFORE 12:00 (midday) UK time on a dispatch day go out
 *    the same day. At 12:00 or later, they go out on the next dispatch day.
 *  - `closures` lists extra closed dates ("YYYY-MM-DD", UK dates), e.g. bank
 *    holidays and Christmas. A closed date is never a dispatch day.
 *  - "UK time" means Europe/London, so remember GMT in winter and BST
 *    (GMT+1) in summer. The server itself runs in UTC.
 *
 * You may not add new npm dependencies for this part.
 */
export function nextDispatchDate(
  approvedAt: Date,
  closures: string[] = [],
): string {
  // Read the calendar date and hour in London, not the server's time zone.
  const parts = londonClock.formatToParts(approvedAt);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value);

  // This UTC Date is only a calendar-day cursor. It is not the approval
  // instant, so moving it a day at a time cannot drift across GMT/BST changes.
  const date = new Date(0);
  date.setUTCFullYear(part("year"), part("month") - 1, part("day"));
  const advanceDay = () => date.setUTCDate(date.getUTCDate() + 1);
  if (part("hour") >= 12) advanceDay();

  const closed = new Set(closures);
  while (true) {
    const weekday = date.getUTCDay();
    const dateString = date.toISOString().slice(0, 10);
    if (weekday !== 0 && weekday !== 6 && !closed.has(dateString)) {
      return dateString;
    }
    advanceDay();
  }
}

// Explicitly use a 00–23 hour cycle, including midnight, and Gregorian dates.
const londonClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  calendar: "gregory",
  numberingSystem: "latn",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});
