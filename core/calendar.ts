import { PlanError } from './errors';
import type { Calendar, Day, PersonId } from './types';

const MS = 86_400_000;
/** About 200 years. Beyond this the input is a typing mistake, not a plan. */
const FURTHEST = 73_000;

/** Days since 1970-01-01, or null if the text is not a real 'YYYY-MM-DD' day. */
export function dayNumber(day: unknown): number | null {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00Z`);
  return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== day ? null : ms / MS;
}

export function dayText(n: number): Day {
  return new Date(n * MS).toISOString().slice(0, 10);
}

export function readDay(day: unknown, where: string, tasks: string[] = []): number {
  const n = dayNumber(day);
  if (n === null) throw new PlanError('bad-date', `${where} has no readable date.`, tasks);
  return n;
}

/**
 * The days one person works, as positions, so that adding working days is two lookups.
 * Position 0 is the first day the plan looks at. Grows when a plan runs further into the future.
 */
export class WorkDays {
  /** before[d] = working days in [0, d). */
  private before: number[] = [0];
  /** at[k] = the k-th working day. */
  private at: number[] = [];

  constructor(private readonly works: (d: number) => boolean) {}

  private growTo(d: number): void {
    if (d > FURTHEST) throw new PlanError('bad-date', 'These dates or delays run more than 200 years ahead. Please check them.');
    for (let i = this.before.length - 1; i <= d; i++) {
      const w = this.works(i);
      if (w) this.at.push(i);
      this.before.push(this.before[i] + (w ? 1 : 0));
    }
  }

  /** Working days in [0, d). */
  rank(d: number): number {
    if (d >= this.before.length) this.growTo(d + 64);
    return this.before[d];
  }

  private nth(k: number): number {
    while (k >= this.at.length) this.growTo(this.before.length + 64);
    return this.at[k];
  }

  /** The first working day on or after d. */
  next(d: number): number { return this.nth(this.rank(d)); }

  /** The last day of work that starts on working day `start` and takes `length` working days. */
  end(start: number, length: number): number { return this.nth(this.rank(start) + length - 1); }

  /** Working days in [from, to]. */
  count(from: number, to: number): number { return to < from ? 0 : this.rank(to + 1) - this.rank(from); }

  /** The first working day on or after d, moved by `days` working days (back if negative). */
  shift(d: number, days: number): number { return this.nth(Math.max(0, this.rank(d) + days)); }
}

export interface Calendars { everyone: WorkDays; of(person: PersonId): WorkDays; isAway(person: PersonId, d: number): boolean }

/** `base` is the day number that position 0 stands for. */
export function calendars(calendar: Calendar, base: number): Calendars {
  const off = new Set(calendar.weekend);
  if ([0, 1, 2, 3, 4, 5, 6].every((d) => off.has(d))) {
    throw new PlanError('no-working-days', 'Every day of the week is marked as a day off, so no work can be planned.');
  }
  const holidays = new Set(calendar.holidays.map((h) => readDay(h, 'A holiday') - base));
  const open = (d: number) => !off.has((((base + d + 4) % 7) + 7) % 7) && !holidays.has(d);
  const away = new Map<PersonId, Set<number>>();
  for (const [person, days] of Object.entries(calendar.away)) {
    away.set(person, new Set(days.map((x) => readDay(x, `A day off of ${person}`) - base)));
  }
  const everyone = new WorkDays(open);
  const cache = new Map<PersonId, WorkDays>();
  return {
    everyone,
    isAway: (person, d) => away.get(person)?.has(d) ?? false,
    of(person) {
      let c = cache.get(person);
      if (!c) {
        const gone = away.get(person);
        c = gone && gone.size > 0 ? new WorkDays((d) => open(d) && !gone.has(d)) : everyone;
        cache.set(person, c);
      }
      return c;
    },
  };
}

function around(calendar: Calendar, a: number): { cal: WorkDays; base: number } {
  const base = a - 3660;
  return { cal: calendars({ ...calendar, away: {} }, base).everyone, base };
}

/** The working day `days` working days after `day` (before it, if negative). 0 gives the next working day on or after it. */
export function addWorkingDays(calendar: Calendar, day: Day, days: number): Day {
  const { cal, base } = around(calendar, readDay(day, 'The day'));
  return dayText(base + cal.shift(readDay(day, 'The day') - base, days));
}

/** Working days from `from` to `to`, counting both ends. 0 if `to` is earlier. */
export function workingDaysBetween(calendar: Calendar, from: Day, to: Day): number {
  const a = readDay(from, 'The first day');
  const { cal, base } = around(calendar, a);
  return cal.count(a - base, readDay(to, 'The last day') - base);
}
