const IMF_FIXDATE =
  /^(?<weekday>[A-Z][a-z]{2}), (?<day>\d{2}) (?<month>[A-Z][a-z]{2}) (?<year>\d{4}) (?<time>\d{2}:\d{2}:\d{2}) GMT$/;
const RFC850_DATE =
  /^(?<weekday>[A-Z][a-z]+), (?<day>\d{2})-(?<month>[A-Z][a-z]{2})-(?<year>\d{2}) (?<time>\d{2}:\d{2}:\d{2}) GMT$/;
const ASCTIME_DATE =
  /^(?<weekday>[A-Z][a-z]{2}) (?<month>[A-Z][a-z]{2}) (?<day>\d{2}| \d) (?<time>\d{2}:\d{2}:\d{2}) (?<year>\d{4})$/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Parse an RFC 9110 `Retry-After` header value into a non-negative delay in milliseconds.
 * Accepts non-negative integer delay-seconds or valid HTTP-date strings; returns `undefined`
 * for non-string or malformed values so callers can fall back cleanly.
 */
export function parseRetryAfterDelayMs(
  value: unknown,
  now: number = Date.now(),
  maxMs?: number,
): number | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/^[ \t]+|[ \t]+$/g, '');
  if (!trimmed) return undefined;

  let delayMs: number;
  if (/^\d+$/.test(trimmed)) {
    const ms = Number(trimmed) * 1000;
    delayMs = Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
  } else {
    const retryAt = parseHttpDate(trimmed, now);
    if (retryAt === undefined) return undefined;
    delayMs = Math.max(0, retryAt - now);
  }

  return maxMs === undefined ? delayMs : Math.min(delayMs, maxMs);
}

function parseHttpDate(value: string, now: number): number | undefined {
  const parts = (IMF_FIXDATE.exec(value) ?? RFC850_DATE.exec(value) ?? ASCTIME_DATE.exec(value))
    ?.groups;
  if (!parts) return undefined;
  const { weekday, day, month, year, time } = parts;
  const monthIndex = MONTHS.indexOf(month);
  const dayOfMonth = Number(day);
  const [hour, minute, second] = time.split(':').map(Number);
  if (hour > 23 || minute > 59 || second > 60) return undefined;
  if (second === 60 && (hour !== 23 || minute !== 59)) return undefined;

  const date = new Date(0);
  date.setUTCHours(hour, minute, Math.min(second, 59));
  const leapSecondMs = second === 60 ? 1000 : 0;
  let fullYear = Number(year);
  if (year.length === 2) {
    // RFC 9110 resolves RFC 850 years within the 100-year window ending 50 years from now.
    const upperLimit = new Date(now);
    upperLimit.setUTCFullYear(upperLimit.getUTCFullYear() + 50);
    fullYear += Math.floor((upperLimit.getUTCFullYear() - fullYear) / 100) * 100;
    const candidate = date.setUTCFullYear(fullYear, monthIndex, dayOfMonth) + leapSecondMs;
    if (candidate > upperLimit.getTime()) {
      fullYear -= 100;
    }
  }
  date.setUTCFullYear(fullYear, monthIndex, dayOfMonth);
  const expectedWeekday = WEEKDAYS[date.getUTCDay()];
  if (
    fullYear < 1900 ||
    date.getUTCMonth() !== monthIndex ||
    date.getUTCDate() !== dayOfMonth ||
    weekday !== (year.length === 2 ? expectedWeekday : expectedWeekday.slice(0, 3))
  ) {
    return undefined;
  }
  return date.getTime() + leapSecondMs;
}
