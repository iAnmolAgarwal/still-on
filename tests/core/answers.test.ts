import { describe, expect, it } from 'vitest';
import { agreement, repair, type Answer, type Option, type RepairResult } from '../../core/index';
import { goal, option, plan, task } from './make';

/** Work ends on day 4, exactly on the date. Ana's task is two days late, so two days have to come back. */
const p = plan([
  task('Text', 'ana', 0, 1), task('Page', 'ben', 2, 4, ['Text']),
  task('Training', 'cem', 1, 1, [], { project: 'Q' }), task('Report', 'dia', 1, 2, [], { project: 'Q' }),
], goal('g', 4, ['Page']));
const two = option('two', { kind: 'shorten', task: 'Page', days: 2 }, 'ben', 1);
const text = option('text', { kind: 'shorten', task: 'Text', days: 1 }, 'ana', 1);
const drop = option('drop', { kind: 'skip', task: 'Page' }, 'ben', 5);
const training = option('training', { kind: 'later', task: 'Training', days: 5 }, 'cem', 1);
const report = option('report', { kind: 'shorten', task: 'Report', days: 1 }, 'dia', 1);

const yes = (o: string, person: string, at = '2027-01-04T09:00:00Z'): Answer => ({ option: o, person, verdict: 'yes', at });
const no = (o: string, person: string, at = '2027-01-04T09:00:00Z'): Answer => ({ option: o, person, verdict: 'no', reason: 'No', at });
const counter = (o: string, person: string, offer: Option, at = '2027-01-04T09:00:00Z'): Answer => ({ option: o, person, verdict: 'counter', offer, at });
const solve = (options: Option[], answers: Answer[] = [], late = 2) => repair({ plan: p, slips: [{ task: 'Text', days: late }], options, answers });
const cheapest = (r: RepairResult) => (r.kind === 'plans' ? { ids: r.repairs[0].options, toAsk: r.repairs[0].toAsk } : r.kind);

describe('answers', () => {
  it('stops using an option somebody refused', () => {
    expect(cheapest(solve([two, drop]))).toEqual({ ids: ['two'], toAsk: ['ben'] });
    expect(cheapest(solve([two, drop], [no('two', 'ben')]))).toEqual({ ids: ['drop'], toAsk: ['ben'] });
  });
  it('asks nobody twice, and needs a yes from everyone', () => {
    const both = { ...two, ask: ['ben', 'cem'] };
    expect(cheapest(solve([both], [yes('two', 'ben')]))).toEqual({ ids: ['two'], toAsk: ['cem'] });
    expect(agreement({ options: ['two'] }, [both], [yes('two', 'ben')])).toMatchObject({ agreed: false, waiting: [{ option: 'two', person: 'cem' }] });
    expect(agreement({ options: ['two'] }, [both], [yes('two', 'ben'), yes('two', 'cem')])).toMatchObject({ agreed: true, waiting: [] });
    expect(agreement({ options: ['two'] }, [both], [yes('two', 'ben'), no('two', 'cem')])).toEqual({ agreed: false, waiting: [], gone: ['two'] });
  });
  it('replaces an option by the counter-offer, which that person has agreed to', () => {
    const one = option('one', { kind: 'shorten', task: 'Page', days: 1 }, 'ben', 1);
    expect(cheapest(solve([two, text], [counter('two', 'ben', one)]))).toEqual({ ids: ['text', 'one'], toAsk: ['ana'] });
  });
  it('gives an offer its own id, so old answers do not count for it', () => {
    const reused = { ...two, change: { kind: 'shorten', task: 'Page', days: 1 } as const, ask: ['ben', 'cem'] };
    const r = solve([{ ...two, ask: ['ben', 'cem'] }, text], [yes('two', 'cem'), counter('two', 'ben', reused)]);
    expect(cheapest(r)).toMatchObject({ toAsk: ['ana', 'cem'] });
    if (r.kind === 'plans') expect(r.repairs[0].options).not.toContain('two');
  });
  it('lets the later answer count, in whatever order the answers arrive', () => {
    const early = yes('two', 'ben', '2027-01-04T09:00:00Z');
    const late = no('two', 'ben', '2027-01-04T10:00:00Z');
    for (const answers of [[early, late], [late, early]]) expect(cheapest(solve([two, drop], answers))).toMatchObject({ ids: ['drop'] });
  });
  it('ignores answers from people who were not asked', () => {
    expect(cheapest(solve([two, drop], [no('two', 'dia'), yes('two', 'ana')]))).toEqual({ ids: ['two'], toAsk: ['ben'] });
  });
});

describe('conditions', () => {
  const if_ = (o: Option, ...onlyWith: string[]): Option => ({ ...o, onlyWith });

  it('brings in the whole chain, and asks everybody in it', () => {
    const r = solve([if_(two, 'training'), if_(training, 'report'), report]);
    expect(cheapest(r)).toEqual({ ids: ['report', 'training', 'two'], toAsk: ['dia', 'cem', 'ben'] });
    if (r.kind === 'plans') expect(r.proof.needed.map((n) => n.daysLateWithout)).toEqual([2, 2, 2]);
  });
  it('lets two people agree who each only need the other', () => {
    expect(cheapest(solve([if_(two, 'training'), if_(training, 'two')]))).toMatchObject({ ids: ['training', 'two'] });
  });
  it('does not use an option whose condition was refused, and says why', () => {
    const r = solve([if_(two, 'training'), training, drop], [no('training', 'cem')]);
    expect(cheapest(r)).toMatchObject({ ids: ['drop'] });
    if (r.kind === 'plans') expect(r.proof.contradictions).toMatchObject([{ options: ['two', 'training'], because: 'gone' }]);
  });
  it('asks again when something else was offered than the condition names', () => {
    const sooner = option('sooner', { kind: 'later', task: 'Training', days: 2 }, 'cem', 1);
    expect(cheapest(solve([if_(two, 'training'), training, drop], [counter('training', 'cem', sooner)]))).toMatchObject({ ids: ['drop'] });
  });
  it('names the smallest set of conditions that can not hold together', () => {
    const cancel = option('cancel', { kind: 'skip', task: 'Training' }, 'cem', 1);
    const r = solve([if_(two, 'training'), if_(text, 'cancel'), training, cancel, report], [], 3);
    expect(r.kind).toBe('impossible');
    if (r.kind === 'impossible') {
      expect(r.proof.contradictions).toHaveLength(1);
      expect([...r.proof.contradictions![0].options].sort()).toEqual(['cancel', 'text', 'training', 'two']);
      expect(r.proof.contradictions![0].because).toBe('clash');
    }
  });
  it('names a condition that contradicts itself', () => {
    const cancel = option('cancel', { kind: 'skip', task: 'Training' }, 'cem', 1);
    const r = solve([if_(two, 'training', 'cancel'), training, cancel]);
    expect(r).toMatchObject({ kind: 'impossible', proof: { contradictions: [{ options: ['two', 'training', 'cancel'], because: 'clash' }] } });
  });
});
