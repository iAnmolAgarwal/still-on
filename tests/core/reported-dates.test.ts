import { describe, expect, it } from 'vitest';
import { repair, scheduleFor, type Option, type Plan, type RepairResult, type Slip } from '../../core/index';
import { day, goal, option, plan, task } from './make';

/** Inputs that two outside reviewers got wrong answers for. Each one stays here so that it can't come back. */
const give = option('h', { kind: 'handover', task: 'A', to: 'b' }, 'b');
const away = (days: Record<string, number[]>): Partial<Plan> =>
  ({ calendar: { weekend: [0, 6], holidays: [], away: Object.fromEntries(Object.entries(days).map(([p, d]) => [p, d.map(day)])) } });
const solve = (p: Plan, options: Option[], slips: Slip[] = []): RepairResult => repair({ plan: p, slips, options });

describe('handing work over', () => {
  it('never double-books somebody who is already working on something', () => {
    const p = plan([task('A', 'a', -1, 0, [], { status: 'doing' }), task('B', 'b', 0, 0, [], { status: 'doing' })], goal('main', 0, ['A']), away({ a: [0] }));
    expect(solve(p, [give])).toMatchObject({ kind: 'impossible', earliest: day(1) });
    const { schedule } = scheduleFor(p, [], [give]);
    expect([schedule.A.end, schedule.B.end]).toEqual([day(1), day(0)]);
  });

  it("never moves the new owner's own work, also not by finishing later", () => {
    const p = plan([task('A', 'a', 0, 0), task('B', 'b', 1, 1, ['A']), task('C', 'a', 1, 1)], goal('main', 1, ['C']), away({ b: [0] }));
    expect(solve(p, [give], [{ task: 'A', days: 1 }])).toMatchObject({ kind: 'impossible', earliest: day(2), best: null });
  });

  it('lets the new owner do both when their own work gets earlier by it', () => {
    const p = plan([task('A', 'a', 0, 0), task('B', 'b', 0, 0, ['A'])], goal('main', 1, ['B']), away({ a: [0, 1, 2, 3] }));
    const result = solve(p, [give]);
    expect(result).toMatchObject({ kind: 'plans', repairs: [{ options: ['h'], finish: day(1) }] });
    if (result.kind === 'plans') expect([result.repairs[0].schedule.A.end, result.repairs[0].schedule.B.start]).toEqual([day(0), day(1)]);
  });

  it('finds the gap behind nine tasks for nine more', () => {
    const nine = Array.from({ length: 9 }, (_, i) => i);
    const p = plan([...nine.map((i) => task(`A${i}`, 'a', 0, 0)), ...nine.map((i) => task(`B${i}`, 'b', i, i))],
      goal('main', 17, nine.map((i) => `A${i}`)), away({ a: Array.from({ length: 18 }, (_, i) => i) }));
    const options = nine.map((i) => option(`h${i}`, { kind: 'handover', task: `A${i}`, to: 'b' }, 'b'));
    const result = solve(p, options);
    expect(result).toMatchObject({ kind: 'plans', without: { finish: day(18) } });
    if (result.kind === 'plans') expect(result.repairs[0].finish <= day(17)).toBe(true);
    expect(scheduleFor(p, [], options).finish).toBe(day(17));
  });

  it('gives no dates for a handover that has no gap', () => {
    const p = plan([task('A', 'a', 0, 0), task('B', 'b', 0, 0, ['A'])], goal('main', 0, ['B']));
    expect(() => scheduleFor(p, [], [give])).toThrowError(expect.objectContaining({ code: 'bad-options' }));
  });
});

describe('order', () => {
  it('keeps the planned order when an earlier task waits for one that is planned later', () => {
    const p = plan([task('A', 'a', 0, 2, ['X']), task('B', 'a', 3, 4), task('X', 'b', 4, 4)], goal('main', 3, ['A']));
    const result = solve(p, [option('x', { kind: 'skip', task: 'X' }, 'b')], [{ task: 'A', days: 1 }]);
    expect(result).toMatchObject({ kind: 'plans', repairs: [{ options: ['x'], finish: day(3) }] });
    if (result.kind === 'plans') expect([result.repairs[0].schedule.B.start, result.repairs[0].schedule.B.end]).toEqual([day(4), day(5)]);
  });

  it('starts an overlapping task with the other one, not before it', () => {
    const p = plan([task('A', 'a', 0, 1), task('B', 'b', 0, 1, ['A'])], goal('main', 1, ['B']), away({ a: [0] }));
    const options = [
      option('x', { kind: 'shorten', task: 'A', days: 1 }, 'a', 1, { onlyWith: ['y'] }), option('y', { kind: 'overlap', task: 'B', before: 'A' }, 'b'),
    ];
    expect(solve(p, options)).toMatchObject({ kind: 'impossible', earliest: day(2) });
    expect(scheduleFor(p, [], [option('x', { kind: 'shorten', task: 'A', days: 1 }, 'a')]).schedule.B.start).toBe(day(1));
  });

  it('can not start something while a dropped task is running', () => {
    const p = plan([task('A', 'a', 0, 0), task('B', 'b', 1, 1, ['A'])], goal('main', 1, ['B']));
    const options = [option('x', { kind: 'skip', task: 'A' }, 'a', 1, { onlyWith: ['y'] }), option('y', { kind: 'overlap', task: 'B', before: 'A' }, 'b')];
    expect(solve(p, options, [{ task: 'A', days: 2 }])).toMatchObject({ kind: 'impossible', earliest: day(2), proof: { possible: 2, contradictions: [{ options: ['x', 'y'], because: 'clash' }] } });
  });

  it('does not pass the overlap of a dropped task on to the next one', () => {
    const p = plan([task('A', 'a', 0, 1), task('X', 'x', 1, 1, ['A']), task('B', 'b', 2, 2, ['X'])], goal('main', 2, ['B']));
    expect(solve(p, [option('drop', { kind: 'skip', task: 'X' }, 'x')], [{ task: 'A', days: 1 }])).toMatchObject({ kind: 'impossible', earliest: day(3) });
  });

  it('leaves a weekend event alone when the task before it is dropped', () => {
    const p = plan([
      task('A', 'a', 4, 4), task('X', 'x', 0, 0, ['A'], { start: '2027-01-09', end: '2027-01-09' }), task('B', 'b', 0, 0, ['X'], { start: '2027-01-10', end: '2027-01-10' }),
    ], { ...goal('main', 5, ['B']), date: '2027-01-10' });
    expect(solve(p, [option('drop', { kind: 'skip', task: 'X' }, 'x')], [{ task: 'X', days: 1 }])).toMatchObject({ kind: 'plans', repairs: [{ options: ['drop'], finish: '2027-01-10' }] });
  });
});
