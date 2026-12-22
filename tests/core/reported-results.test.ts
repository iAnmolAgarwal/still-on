import { describe, expect, it } from 'vitest';
import { repair, type Option, type Plan, type RepairResult, type Slip } from '../../core/index';
import { goal, option, plan, task } from './make';

/** Inputs that two outside reviewers got wrong answers for. Each one stays here so that it can't come back. */
const solve = (p: Plan, options: Option[], slips: Slip[] = []): RepairResult => repair({ plan: p, slips, options });

describe('what the result says', () => {
  it('names another date that the delay itself makes late, also when nothing helps', () => {
    const p = plan([task('A', 'a', 0, 0)], goal('main', 0, ['A']), { protectedGoals: [{ ...goal('other', 0, ['A']), project: 'Q' }] });
    const late = [{ goal: 'other', daysLate: 1 }];
    expect(solve(p, [], [{ task: 'A', days: 1 }])).toMatchObject({ kind: 'impossible', without: { alsoLate: late } });
    expect(solve(p, [option('x', { kind: 'skip', task: 'A' }, 'a')], [{ task: 'A', days: 1 }])).toMatchObject({ kind: 'plans', without: { alsoLate: late } });
  });

  it('adds up cents exactly', () => {
    const p = plan([task('A', 'a', 0, 2), task('B', 'a', 3, 4, ['A'])], goal('main', 2, ['B']), { currency: 'EUR' });
    const options = [
      option('x', { kind: 'shorten', task: 'A', days: 1 }, 'a', 1, { money: 0.1 }), option('y', { kind: 'shorten', task: 'B', days: 1 }, 'a', 1, { money: 0.7 }),
      option('z', { kind: 'shorten', task: 'A', days: 2 }, 'a', 2, { money: 0.8 }),
    ];
    expect(solve(p, options)).toMatchObject({ kind: 'plans', repairs: [{ options: ['z'], money: 0.8 }] });
    expect(solve(p, options.slice(0, 2))).toMatchObject({ kind: 'plans', repairs: [{ money: 0.8 }] });
  });

  it('combines two savings that only help together', () => {
    const p = plan([task('T1', 'a', 0, 1), task('T2', 'b', 2, 3, ['T1']), task('T3', 'c', 5, 6, ['T2'])], goal('main', 4, ['T3']));
    const options = [option('o1', { kind: 'shorten', task: 'T1', days: 1 }, 'a'), option('o2', { kind: 'shorten', task: 'T2', days: 1 }, 'b')];
    expect(solve(p, options)).toMatchObject({ kind: 'plans', repairs: [{ options: ['o1', 'o2'] }] });
  });
});
