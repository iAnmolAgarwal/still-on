import { describe, expect, it } from 'vitest';
import { agreement, repair, type Answer, type Option, type Plan, type RepairResult, type Slip } from '../../core/index';
import { goal, option, plan, task } from './make';

/** Inputs that two outside reviewers got wrong answers for. Each one stays here so that it can't come back. */
const solve = (p: Plan, options: Option[], slips: Slip[] = [], answers: Answer[] = []): RepairResult => repair({ plan: p, slips, options, answers });

describe('answers', () => {
  const p = plan([task('A', 'a', 0, 2)], goal('main', 1, ['A']), { people: [{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }] });
  const both = [option('x', { kind: 'skip', task: 'A' }, 'a', 1, { ask: ['a', 'b'] })];
  const offer = (days: number) => option('x', { kind: 'shorten', task: 'A', days }, 'a', 1, { ask: ['a', 'b'], source: 'counter' });
  const counter = (days: number, at: string): Answer => ({ option: 'x', person: 'a', verdict: 'counter', offer: offer(days), at });

  it('asks again when somebody changes an offer that others had agreed to', () => {
    const first = [counter(1, '2027-01-01T09:00:00Z')];
    const offered = solve(p, both, [], first);
    if (offered.kind !== 'plans') throw new Error('The offer should work.');
    const [id] = offered.repairs[0].options;
    const agreed: Answer[] = [...first, { option: id, person: 'b', verdict: 'yes', at: '2027-01-01T10:00:00Z' }];
    expect(agreement(offered.repairs[0], both, agreed).agreed).toBe(true);

    const changed = [...agreed, counter(2, '2027-01-01T11:00:00Z')];
    const after = solve(p, both, [], changed);
    expect(after).toMatchObject({ kind: 'plans', repairs: [{ toAsk: ['b'] }] });
    if (after.kind === 'plans') expect(agreement(after.repairs[0], both, changed).agreed).toBe(false);
    expect(agreement(offered.repairs[0], both, changed)).toMatchObject({ agreed: false, gone: [id] });
    // Sending the same offer twice changes nothing for the others.
    expect(solve(p, both, [], [...agreed, counter(1, '2027-01-01T11:00:00Z')])).toMatchObject({ repairs: [{ options: [id], toAsk: [] }] });
  });

  const one = plan([task('A', 'a', 0, 1)], goal('main', 0, ['A']));
  const x = [option('x', { kind: 'shorten', task: 'A', days: 1 }, 'a')];
  const say = (verdict: 'yes' | 'no', at: string, person = 'a') => ({ option: 'x', person, verdict, at, ...(verdict === 'no' && { reason: 'No' }) }) as Answer;

  it('keeps a refusal when an answer of somebody else has no readable time', () => {
    const answers = [say('no', '2027-01-04T10:00:00Z'), say('yes', '2027-01-04T09:00:00Z'), say('yes', 'bad', 'b')];
    expect(solve(one, x, [], answers).kind).toBe('impossible');
    expect(agreement({ options: ['x'] }, x, answers).agreed).toBe(false);
  });

  it('takes the careful answer when the order of two answers is not certain, in every time zone', () => {
    const zone = process.env.TZ;
    try {
      for (const tz of ['UTC', 'Asia/Kolkata', 'America/Los_Angeles']) {
        process.env.TZ = tz;
        expect(solve(one, x, [], [say('yes', '2027-01-04T09:00:00Z'), say('no', '2027-01-04T10:00:00')]).kind).toBe('impossible');
        expect(solve(one, x, [], [say('no', 'bad'), say('yes', '2027-01-04T09:00:00Z')]).kind).toBe('impossible');
      }
    } finally {
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
  });
});
