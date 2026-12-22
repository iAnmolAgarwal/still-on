import { describe, expect, it } from 'vitest';
import { sampleLaunch, suggestOptions, type FinishedTask } from '../../core/index';
import { goal, option, plan, task } from './make';

const p = plan([
  task('A', 'ana', 0, 4, [], { type: 'Photos' }), task('B', 'ben', 5, 6, ['A'], { type: 'Text' }), task('Blog', 'cem', 1, 2, [], { type: 'Text' }),
], goal('g', 6, ['B']));
const photos = (owner: string, ...days: number[]): FinishedTask[] => days.map((d, i) => ({ id: `${owner}-${i}`, title: 'Photos', type: 'Photos', owner, days: d }));
const ids = (input: Partial<Parameters<typeof suggestOptions>[0]>) => suggestOptions({ plan: p, finished: [], ...input }).map((o) => o.id);

describe('questions from finished work', () => {
  it('asks whether a task can be shorter, down to what three out of four stayed within', () => {
    const [q] = suggestOptions({ plan: p, finished: photos('ana', 2, 3, 3, 5) });
    expect(q).toMatchObject({ change: { kind: 'shorten', task: 'A', days: 2 }, ask: ['ana'], source: 'evidence' });
    expect(q.evidence[0].tasks).toEqual(['ana-0', 'ana-1', 'ana-2', 'ana-3']);
    for (const id of q.evidence[0].tasks!) expect(q.evidence[0].text).toContain(id);
  });
  it('asks nothing when the evidence is thin or says the plan is right', () => {
    expect(ids({ finished: photos('ana', 1, 1) })).not.toContain('evidence:shorten:A');
    expect(ids({ finished: photos('ana', 2, 5, 5, 5) })).not.toContain('evidence:shorten:A');
    expect(ids({ finished: photos('ana', 1, 1, 1).map((f) => ({ ...f, type: 'Other' })) })).not.toContain('evidence:shorten:A');
  });
  it('does not ask for less time on the task that is late, or about what is already recorded', () => {
    expect(ids({ finished: photos('ana', 2, 2, 2), slips: [{ task: 'A', days: 2 }] })).not.toContain('evidence:shorten:A');
    expect(ids({ finished: photos('ana', 2, 2, 2), known: [option('x', { kind: 'shorten', task: 'A', days: 1 }, 'ana')] })).not.toContain('evidence:shorten:A');
  });
  it('proposes somebody who did this before and is free then', () => {
    expect(suggestOptions({ plan: p, finished: photos('ben', 5, 5, 5) })).toContainEqual(expect.objectContaining({ change: { kind: 'handover', task: 'A', to: 'ben' }, ask: ['ben', 'ana'] }));
    expect(ids({ finished: photos('cem', 5, 5, 5) })).not.toContain('evidence:handover:A');
  });
  it('asks about work nothing waits for, but only where links are in use', () => {
    expect(ids({})).toEqual(['evidence:skip:Blog']);
    expect(ids({ plan: { ...p, tasks: p.tasks.map((t) => ({ ...t, blockedBy: [] })) } })).toEqual([]);
  });
  it('finds something to ask in the sample, without changing its story', () => {
    const s = sampleLaunch('2027-02-19');
    const asked = suggestOptions({ plan: s.plan, slips: [s.slip], finished: s.finished, known: s.options });
    expect(asked.map((o) => o.id)).toEqual(['evidence:shorten:KET-10', 'evidence:handover:KET-12']);
    expect(asked.every((o) => o.evidence[0].tasks!.length >= 3)).toBe(true);
  });
});
