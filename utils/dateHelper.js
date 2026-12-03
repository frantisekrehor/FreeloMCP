/**
 * Date helpers for Freelo timestamps.
 *
 * Freelo stores some timestamps (e.g. task reminders) as naive ISO 8601 in
 * Europe/Prague time, without an offset. A value with "Z" or an offset is
 * therefore converted to Prague wall-clock time before sending.
 */

const NAIVE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/;
const WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i;

/**
 * Convert a date-time to naive Europe/Prague ISO ("YYYY-MM-DDTHH:MM:SS").
 * Accepts naive local time ("2026-12-10 09:00", "2026-12-10T09:00:00") or a
 * timestamp with zone ("2026-12-10T08:00:00Z", "...+01:00").
 * @throws {Error} for anything else, so a bad value never reaches the API
 */
export function toPragueNaive(value) {
  const naive = NAIVE.exec(value);
  if (naive) {
    const [, date, hh, mm, ss = '00'] = naive;
    // The regex checks the shape only: reject 2026-02-30, 25:00, 09:60.
    const [y, mo, d] = date.split('-').map(Number);
    const day = new Date(Date.UTC(y, mo - 1, d));
    const realDate = day.getUTCFullYear() === y && day.getUTCMonth() === mo - 1 && day.getUTCDate() === d;
    if (realDate && Number(hh) < 24 && Number(mm) < 60 && Number(ss) < 60) {
      return `${date}T${hh}:${mm}:${ss}`;
    }
    throw new Error(`Invalid date-time "${value}": no such date or time`);
  }
  if (WITH_ZONE.test(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) {
      const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Prague', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
      }).formatToParts(d).map((p) => [p.type, p.value]));
      return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
    }
  }
  throw new Error(`Invalid date-time "${value}": use "YYYY-MM-DD HH:MM" (Prague time) or ISO 8601 with an offset`);
}

/** Zod-friendly check used in input schemas. */
export const isPragueDateTime = (value) => {
  try { toPragueNaive(value); return true; } catch { return false; }
};
