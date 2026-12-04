/**
 * Parses a task's date + time strings into a Date.
 *
 * Tasks store `endDate` as "YYYY-MM-DD" and `endTime` as "h:mm AM/PM" (see task.validation.ts);
 * 24-hour "HH:mm" is accepted too. The result is in the server's local time zone, matching how
 * the task `status` virtual and the deadline checker have always interpreted these values.
 *
 * Returns null when either part cannot be parsed, so callers never compare against an
 * Invalid Date (which silently makes every comparison false).
 */
export const parseTaskDateTime = (date?: string | null, time?: string | null): Date | null => {
  if (!date || !time) return null;

  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date).trim());
  const timeMatch = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(String(time).trim());
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  let hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  const meridiem = timeMatch[3]?.toUpperCase();

  if (month < 1 || month > 12 || day < 1 || day > 31 || minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'PM' && hours < 12) hours += 12;
    if (meridiem === 'AM' && hours === 12) hours = 0;
  } else if (hours > 23) {
    return null;
  }

  const result = new Date(year, month - 1, day, hours, minutes, 0, 0);
  // Reject rolled-over dates such as 2026-02-31.
  if (result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== day) {
    return null;
  }
  return result;
};

/** True when the task's end date/time is valid and already in the past. */
export const isTaskDeadlinePassed = (
  task: { endDate?: string | null; endTime?: string | null },
  now: Date = new Date(),
): boolean => {
  const end = parseTaskDateTime(task.endDate, task.endTime);
  return end !== null && now > end;
};

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "YYYY-MM-DD" of a moment, in the app time zone (Egypt, see config/timezone.ts). */
export const toLocalYmd = (date: Date): string =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

/**
 * The calendar day a class date means, as "YYYY-MM-DD".
 * A plain "YYYY-MM-DD" is taken as-is; a full date-time is read in Egypt time, so a client
 * sending "2026-12-05T00:00:00+02:00" still means 5 December (not 4 December in UTC).
 */
export const toClassDay = (value: unknown): string | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : toLocalYmd(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();

  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (ymd) {
    // Reject days that do not exist, such as 2026-02-31.
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    const check = new Date(Date.UTC(y, m - 1, d));
    return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d
      ? text
      : null;
  }

  // Otherwise only a full ISO date-time is accepted (loose input such as "1" is not a date).
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : toLocalYmd(date);
};
