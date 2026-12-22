import { describe, expect, it } from 'vitest';
import { PlanError, repair, tidyPlan, type LoosePlan, type Plan, type RepairResult } from '../../core/index';
import { day, goal, option, plan, task } from './make';
import { randomCase } from './random';

const chain = plan([task('A', 'ana', 0, 2), task('B', 'ben', 3, 4, ['A'])], goal('g', 4, ['B']));
const solve = (p: Plan, slips: [string, number][] = [], options = [option('quick', { kind: 'shorten', task: 'B', days: 1 }, 'ben')]): RepairResult =>
  repair({ plan: p, slips: slips.map(([t, days]) => ({ task: t, days })), options });
const code = (run: () => unknown) => {
  try { run(); } catch (e) { if (e instanceof PlanError) return [e.code, ...e.tasks]; throw e; }
  return 'no error';
};

describe('odd delays', () => {
  it('is on track with no delay and with an early finish', () => {
    expect(solve(chain, [['A', 0]])).toMatchObject({ kind: 'on-track', finish: day(4), spareDays: 0 });
    const early = solve(chain, [['A', -2]]);
    expect(early).toMatchObject({ kind: 'on-track', finish: day(4) });
    if (early.kind === 'on-track') expect(early.schedule.A).toMatchObject({ start: day(0), end: day(0) });
  });
  it('lets the newest delay of a task count, and rounds part days up', () => {
    expect(solve(chain, [['A', 5], ['A', 1]])).toMatchObject({ kind: 'plans', without: { daysLate: 1 } });
    expect(solve(chain, [['A', 0.5]])).toMatchObject({ kind: 'plans', without: { daysLate: 1 } });
  });
  it('refuses a delay that is not a sensible number', () => {
    for (const n of [NaN, Infinity, 1e9]) expect(code(() => solve(chain, [['A', n]]))).toEqual(['bad-slip', 'A']);
    expect(code(() => solve(chain, [['Z', 1]]))).toEqual(['unknown-task', 'Z']);
  });
  it('copes with a very long delay', () => {
    expect(solve(chain, [['A', 1500]])).toMatchObject({ kind: 'impossible', without: { daysLate: 1500 } });
  });
  it('ignores a delay of work that is done', () => {
    const p = plan([task('A', 'ana', -3, -1, [], { status: 'done' }), task('B', 'ben', 0, 1, ['A'])], goal('g', 1, ['B']));
    expect(solve(p, [['A', 9]])).toMatchObject({ kind: 'on-track', finish: day(1) });
  });
});

describe('odd plans', () => {
  it('names the tasks that wait for each other in a circle', () => {
    const p = plan([task('A', 'ana', 0, 1, ['C']), task('B', 'ben', 2, 3, ['A']), task('C', 'cem', 4, 5, ['B']), task('D', 'ana', 6, 6, ['C'])], goal('g', 6, ['D']));
    const [error, ...loop] = code(() => solve(p)) as string[];
    expect(error).toBe('circular');
    expect([...loop].sort()).toEqual(['A', 'B', 'C']);
    expect(code(() => solve(plan([task('A', 'ana', 0, 1, ['A'])], goal('g', 1, ['A']))))).toEqual(['circular', 'A']);
  });
  it('does not mind a circle that is already behind us', () => {
    const p = plan([task('A', 'ana', -2, -1, ['B'], { status: 'done' }), task('B', 'ben', 0, 1, ['A'])], goal('g', 1, ['B']));
    expect(solve(p)).toMatchObject({ kind: 'on-track' });
  });
  it('plans work without an owner, and never calls it double-booked', () => {
    const p = plan([task('A', null, 0, 2), task('B', null, 1, 3), task('C', null, 4, 5, ['A', 'B'])], goal('g', 5, ['C']));
    expect(solve(p)).toMatchObject({ kind: 'on-track' });
    expect(solve(p, [['A', 2]], [])).toMatchObject({ kind: 'impossible', earliest: day(6), wouldHelp: [{ task: 'A', person: null, needDays: 1 }, { task: 'C', person: null, needDays: 1 }] });
  });
  it('says impossible when the owner is away the whole time, and lets somebody else take over', () => {
    const calendar = { weekend: [0, 6], holidays: [], away: { ben: Array.from({ length: 200 }, (_, n) => day(n)) } };
    const p = { ...chain, people: [...chain.people, { id: 'cem', name: 'Cem' }], calendar };
    expect(solve(p, [], [])).toMatchObject({ kind: 'impossible', best: null, earliest: day(201), wouldHelp: [] });
    expect(solve(p, [], [option('cem', { kind: 'handover', task: 'B', to: 'cem' }, 'cem')])).toMatchObject({ kind: 'plans', repairs: [{ options: ['cem'], finish: day(4) }] });
  });
  it('is honest about a date in the past', () => {
    const late = solve({ ...chain, goal: goal('g', -3, ['B']) });
    expect(late).toMatchObject({ kind: 'impossible', earliest: day(3), wouldHelp: [] });
    const done = plan([task('A', 'ana', -9, -6, [], { status: 'done' })], goal('g', -5, ['A']));
    expect(solve(done, [], [])).toMatchObject({ kind: 'on-track', finish: day(-6) });
  });
  it('is on track when everything is done, even if it was planned to take longer', () => {
    const p = plan([task('A', 'ana', -3, 4, [], { status: 'done' }), task('B', 'ben', 1, 9, ['A'], { status: 'done' })], goal('g', 2, ['B']));
    expect(solve(p, [['B', 3]])).toMatchObject({ kind: 'on-track', finish: day(0) });
  });
  it('handles one person who owns everything', () => {
    const p = plan([task('A', 'ana', 0, 1), task('B', 'ana', 2, 3), task('C', 'ana', 4, 5)], goal('g', 5, ['C']));
    const drop = option('drop', { kind: 'skip', task: 'B' }, 'ana', 2);
    expect(solve(p, [['A', 2]], [drop])).toMatchObject({ kind: 'plans', without: { finish: day(7), daysLate: 2 }, repairs: [{ options: ['drop'], finish: day(5) }] });
  });
  it('refuses what it can not calculate', () => {
    expect(code(() => solve({ ...chain, calendar: { weekend: [0, 1, 2, 3, 4, 5, 6], holidays: [], away: {} } }))).toEqual(['no-working-days']);
    expect(code(() => solve({ ...chain, goal: goal('g', 4, []) }))).toEqual(['empty-goal']);
    expect(code(() => solve({ ...chain, tasks: [{ ...chain.tasks[0], start: '2027-02-30' }, chain.tasks[1]] }))).toEqual(['bad-date', 'A']);
  });
  it('never uses an option that makes no sense', () => {
    const silly = [
      option('unknown', { kind: 'shorten', task: 'Z', days: 1 }, 'ana'), option('zero', { kind: 'shorten', task: 'B', days: 0 }, 'ben'),
      option('nobody', { kind: 'skip', task: 'B' }, 'ben', 1, { ask: [] }), option('same', { kind: 'handover', task: 'B', to: 'ben' }, 'ben'),
      option('nolink', { kind: 'overlap', task: 'A', before: 'B' }, 'ana'),
    ];
    expect(solve(chain, [['A', 1]], silly)).toMatchObject({ kind: 'impossible', best: null, proof: { possible: 1 } });
  });
});

describe('another date that has to hold', () => {
  const tasks = [task('A', 'ana', 0, 1), task('B', 'ana', 2, 3, ['A']), task('Other', 'ben', 2, 4)];
  it('does not save one date at the cost of another', () => {
    const p = plan(tasks, goal('main', 3, ['B']), { protectedGoals: [goal('side', 4, ['Other', 'Late'])], tasks: [...tasks, task('Late', 'cem', 0, 1)] });
    const swap = [option('swap', { kind: 'shorten', task: 'B', days: 1 }, 'ana', 1, { onlyWith: ['wait'] }), option('wait', { kind: 'later', task: 'Late', days: 5 }, 'cem')];
    expect(solve(p, [['A', 1]], swap)).toMatchObject({ kind: 'impossible', best: null, proof: { nearMisses: [{ because: 'hurts-other-goal', options: ['wait', 'swap'] }] } });
  });
  it('says so when the delay itself makes another date late', () => {
    const p = plan([...tasks, task('Side', 'cem', 2, 3, ['A'])], goal('main', 9, ['B']), { protectedGoals: [goal('side', 3, ['Side'])] });
    expect(solve(p, [['A', 1]])).toMatchObject({ kind: 'on-track', alsoLate: [{ goal: 'side', daysLate: 1 }] });
  });
});

it('gives the same answer for the same question, whatever order the input is in', () => {
  for (let seed = 0; seed < 300; seed++) {
    const c = randomCase(seed);
    const once = repair(c);
    expect(repair(structuredClone(c))).toEqual(once);
    const turned = repair({ plan: { ...c.plan, tasks: [...c.plan.tasks].reverse() }, slips: c.slips, options: [...c.options].reverse() });
    if (once.kind === 'plans') expect(turned).toMatchObject({ kind: 'plans', repairs: once.repairs });
    if (once.kind === 'impossible') expect(turned).toMatchObject({ kind: 'impossible', earliest: once.earliest, best: once.best });
  }
});

describe('plans as they come out of Jira', () => {
  const loose = (tasks: LoosePlan['tasks'], needs: string[]): LoosePlan => ({ ...chain, tasks, goal: goal('g', 9, needs) });
  const { start: _s, end: _e, ...bare } = task('X', 'ana', 0, 0, ['A']);
  it('joins up the links around a task without dates, and says so', () => {
    const { plan: p, notes } = tidyPlan(loose([task('A', 'ana', 0, 1), bare, task('B', 'ben', 3, 4, ['X'])], ['B', 'X']));
    expect(p.tasks.map((t) => [t.id, t.blockedBy])).toEqual([['A', []], ['B', ['A']]]);
    expect([...p.goal.needs].sort()).toEqual(['A', 'B']);
    expect(notes).toMatchObject([{ task: 'X', code: 'no-dates' }]);
  });
  it('reads one date as one day, turns swapped dates around and drops links that lead outside', () => {
    const { plan: p, notes } = tidyPlan(loose([{ ...bare, id: 'A', end: day(3), blockedBy: ['ELSEWHERE-1'] }, { ...bare, id: 'B', start: day(5), end: day(4), blockedBy: [] }], ['A']));
    expect(p.tasks).toMatchObject([{ start: day(3), end: day(3), blockedBy: [] }, { start: day(4), end: day(5) }]);
    expect(notes.map((n) => n.code).sort()).toEqual(['one-date', 'outside-link', 'swapped-dates']);
  });
});
