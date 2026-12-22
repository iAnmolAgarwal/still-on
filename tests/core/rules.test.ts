import { describe, expect, it } from 'vitest';
import { addWorkingDays, scheduleFor, workingDaysBetween, type Calendar, type Option, type Plan } from '../../core/index';
import { day, goal, option, plan, task, TODAY } from './make';

const dates = (p: Plan, slip?: [string, number], chosen: Option[] = []) => {
  const { schedule } = scheduleFor(p, slip ? [{ task: slip[0], days: slip[1] }] : [], chosen);
  return (id: string) => [schedule[id].start, schedule[id].end];
};
const days = (a: number, b = a) => [day(a), day(b)];

describe('working days', () => {
  const calendar: Calendar = { weekend: [0, 6], holidays: ['2027-01-06'], away: {} };
  it('skips weekends and holidays', () => {
    expect(addWorkingDays(calendar, '2027-01-04', 2)).toBe('2027-01-07');
    expect(addWorkingDays(calendar, '2027-01-09', 0)).toBe('2027-01-11');
    expect(addWorkingDays(calendar, '2027-01-11', -1)).toBe('2027-01-08');
    expect(workingDaysBetween(calendar, '2027-01-04', '2027-01-11')).toBe(5);
    expect(workingDaysBetween(calendar, '2027-01-11', '2027-01-04')).toBe(0);
  });
});

describe('dates after a delay', () => {
  it('changes nothing when nothing is late', () => {
    const p = plan([task('A', 'ana', 0, 2), task('B', 'ben', 3, 4, ['A']), task('C', 'ana', 2, 5)], goal('g', 5, ['B']));
    for (const t of p.tasks) expect(dates(p)(t.id)).toEqual([t.start, t.end]);
  });

  it('uses up spare days before it moves the next task', () => {
    const p = plan([task('A', 'ana', 0, 1), task('B', 'ben', 4, 5, ['A'])], goal('g', 9, ['B']));
    expect(dates(p, ['A', 2])('B')).toEqual(days(4, 5));
    expect(dates(p, ['A', 3])('B')).toEqual(days(5, 6));
  });

  it('keeps an overlap that was already in the plan', () => {
    const p = plan([task('A', 'ana', 0, 3), task('B', 'ben', 3, 5, ['A'])], goal('g', 9, ['B']));
    expect(dates(p)('B')).toEqual(days(3, 5));
    expect(dates(p, ['A', 2])('B')).toEqual(days(5, 7));
  });

  it('lets one person do one thing at a time, in the planned order', () => {
    const p = plan([task('A', 'ana', 0, 1), task('B', 'ana', 2, 3), task('C', 'ben', 2, 3)], goal('g', 9, ['B']));
    expect(dates(p, ['A', 2])('B')).toEqual(days(4, 5));
    expect(dates(p, ['A', 2])('C')).toEqual(days(2, 3));
  });

  it('fills a gap with later work if that fits completely', () => {
    const p = plan([task('X', 'ben', 0, 1), task('A', 'ana', 2, 2, ['X']), task('B', 'ana', 3, 4)], goal('g', 20, ['A']));
    expect(dates(p, ['X', 3])('B')).toEqual(days(3, 4));
    expect(dates(p, ['X', 2])('B')).toEqual(days(5, 6));
  });

  it('leaves work alone that already ran side by side', () => {
    const p = plan([task('A', 'ana', 0, 3), task('B', 'ana', 2, 5)], goal('g', 9, ['B']));
    expect(dates(p, ['A', 3])('B')).toEqual(days(2, 5));
  });

  it('skips the days somebody is away', () => {
    const p = plan([task('A', 'ana', 0, 3)], goal('g', 9, ['A']), { calendar: { weekend: [0, 6], holidays: [], away: { ana: [day(1), day(2)] } } });
    expect(dates(p)('A')).toEqual(days(0, 5));
  });

  it('starts nothing in the past, and counts days lost already as part of the delay', () => {
    const p = plan([task('A', 'ana', -2, 1)], goal('g', 9, ['A']));
    expect(dates(p)('A')).toEqual(days(0, 3));
    expect(dates(p, ['A', 1])('A')).toEqual(days(0, 3));
    expect(dates(p, ['A', 3])('A')).toEqual(days(0, 4));
  });

  it('never moves the start of running work, and never ends it before today', () => {
    const p = plan([task('A', 'ana', -5, -2, [], { status: 'doing' })], goal('g', 9, ['A']));
    expect(dates(p)('A')).toEqual(days(-5, 0));
    expect(dates(p, ['A', 4])('A')).toEqual(days(-5, 2));
  });

  it('leaves a weekend event on its weekend until something pushes it', () => {
    const p = plan([task('A', 'ana', 0, 4), task('Fair', 'ben', 0, 0, ['A'], { start: '2027-01-09', end: '2027-01-10' })], goal('g', 9, ['Fair']));
    expect(dates(p)('Fair')).toEqual(['2027-01-09', '2027-01-10']);
    expect(dates(p, ['A', 1])('Fair')).toEqual(['2027-01-12', '2027-01-12']);
  });
});

describe('what each change does', () => {
  const chain = plan([task('Design', 'ana', 0, 2), task('Review', 'ben', 3, 4, ['Design']), task('Print', 'cem', 5, 7, ['Review'])], goal('g', 7, ['Print']));

  it('makes what came after a dropped task wait for what came before it', () => {
    const drop = option('x', { kind: 'skip', task: 'Review' }, 'ben');
    expect(dates(chain, ['Design', 2], [drop])('Print')).toEqual(days(5, 7));
    expect(dates(chain, ['Design', 4], [drop])('Print')).toEqual(days(7, 9));
  });

  it('lets an overlapping task start with the other one, not before it', () => {
    const together = option('x', { kind: 'overlap', task: 'Print', before: 'Review' }, 'cem');
    expect(dates(chain, ['Design', 3], [together])('Print')).toEqual(days(6, 8));
    expect(scheduleFor(chain, [{ task: 'Design', days: 3 }], [together]).daysLate).toBe(1);
  });

  it('starts freed work early only when the date needs it, and by the fewest days', () => {
    const quick = option('x', { kind: 'shorten', task: 'Design', days: 2 }, 'ana');
    expect(dates(chain, undefined, [quick])('Review')).toEqual(days(3, 4));
    expect(dates(chain, ['Print', 1], [quick])('Review')).toEqual(days(2, 3));
    expect(dates(chain, ['Print', 1], [quick])('Print')).toEqual(days(4, 7));
  });

  it('gives a task to somebody only in a gap of their own work', () => {
    const p = plan([task('A', 'ana', 0, 1), task('B1', 'ben', 0, 0), task('B2', 'ben', 2, 3), task('B3', 'ben', 6, 6)], goal('g', 9, ['A']));
    const give = option('x', { kind: 'handover', task: 'A', to: 'ben' }, 'ben');
    const after = scheduleFor(p, [], [give]).schedule;
    expect(after.A).toEqual({ start: day(4), end: day(5), owner: 'ben' });
    for (const id of ['B1', 'B2', 'B3']) expect([after[id].start, after[id].end]).toEqual([p.tasks.find((t) => t.id === id)!.start, p.tasks.find((t) => t.id === id)!.end]);
  });

  it('gives the days that are left of running work to the new owner, from today', () => {
    const p = plan([task('A', 'ana', -3, 1, [], { status: 'doing' }), task('B', 'ben', 5, 5)], goal('g', 9, ['A']), { calendar: { weekend: [0, 6], holidays: [], away: { ana: [0, 1, 2, 3, 4, 5].map((n) => day(n)) } } });
    expect(dates(p)('A')).toEqual(days(-3, 7));
    expect(dates(p, undefined, [option('x', { kind: 'handover', task: 'A', to: 'ben' }, 'ben')])('A')).toEqual(days(-3, 1));
  });

  it('moves a task later, and frees the work planned directly behind it', () => {
    const p = plan([task('Training', 'ana', 2, 2), task('Page', 'ana', 3, 5)], goal('g', 5, ['Page']));
    const later = option('x', { kind: 'later', task: 'Training', days: 5 }, 'ana');
    const after = dates(p, ['Page', 1], [later]);
    expect(after('Training')).toEqual(days(7));
    expect(after('Page')).toEqual(days(2, 5));
  });

  it('refuses changes that exclude each other', () => {
    const both = [option('x', { kind: 'skip', task: 'Review' }, 'ben'), option('y', { kind: 'shorten', task: 'Review', days: 1 }, 'ben')];
    expect(() => scheduleFor(chain, [], both)).toThrowError(expect.objectContaining({ code: 'bad-options' }));
  });
});

it('uses the Monday the helpers promise', () => expect(new Date(TODAY).getUTCDay()).toBe(1));
