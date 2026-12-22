import { describe, expect, it } from 'vitest';
import { allAgree, asking, launch, ok, problem, type Launch } from './launch';
import type { Site } from './fake';

/** Printing takes four days and can't give; Cara would rather drop the packing. */
async function savedWithSkip(before?: (s: Site) => void): Promise<Launch> {
  const l = await launch(before);
  await ok('forgetOption', l.as('ben'), { task: 'KET-2', option: l.options.print.id });
  for (const o of [l.options.pack, l.options.together]) await ok('forgetOption', l.as('cara'), { task: 'KET-3', option: o.id });
  await ok('recordOption', l.as('cara'), { task: 'KET-3', change: { kind: 'skip', task: 'KET-3' }, hurt: 1, loses: 'No boxes' });
  const rescue = await allAgree(l, await asking(l));
  const { edits } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
  expect(edits).toContainEqual({ task: 'KET-3', field: 'skip', from: null, to: 'skipped' });
  return l;
}
const slip = (l: Launch, task: string, days: number) => ok('tryslip', l.as('boss'), { plan: l.plan, slip: { task, days } });

describe('after a task was skipped', () => {
  it('still sees that a later delay breaks the date', async () => {
    const l = await savedWithSkip();
    const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.tasks.some((t) => t.id === 'KET-3')).toBe(false);
    expect(plan.tasks.find((t) => t.id === 'KET-4')!.blockedBy).toEqual(['KET-2']);
    // Printing ends on Thursday the 14th now, and the launch is on Friday: nothing left to give.
    expect((await slip(l, 'KET-2', 5)).result).toMatchObject({ without: { daysLate: 5 } });
    expect((await slip(l, 'KET-2', 1)).result.kind).not.toBe('on-track');
  });

  it('still sees it after somebody closes the skipped task, which is what people do with work they dropped', async () => {
    const l = await savedWithSkip();
    l.jira.get('KET-3').status = 'done';
    // Printing alone would still end on the day of the launch. Only the launch waiting for it makes the plan late.
    expect((await slip(l, 'KET-2', 1)).result).toMatchObject({ without: { daysLate: 1 } });
  });

  it('passes on the waiting through several skipped tasks in a row', async () => {
    const l = await launch();
    for (const key of ['KET-2', 'KET-3']) l.jira.get(key).labels = ['skipped-by-still-on'];
    const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.tasks.find((t) => t.id === 'KET-4')!.blockedBy).toEqual(['KET-1']);
    expect((await slip(l, 'KET-1', 10)).result.kind).not.toBe('on-track');
  });

  it('does not run forever when skipped tasks wait for each other, and still finds a real circle through one', async () => {
    const l = await launch();
    for (const key of ['KET-2', 'KET-3']) l.jira.get(key).labels = ['skipped-by-still-on'];
    l.jira.links.push({ id: '1', blocker: 'KET-3', blocked: 'KET-2' });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.find((t) => t.id === 'KET-4')!.blockedBy).toEqual(['KET-1']);
    // The launch waits for the snacks and the snacks for the launch, by way of the skipped packing.
    l.jira.links.push({ id: '2', blocker: 'KET-5', blocked: 'KET-3' }, { id: '3', blocker: 'KET-4', blocked: 'KET-5' });
    const why = await problem('readPlan', l.as('boss'), { plan: l.plan });
    expect(why.text).toContain('KET-4 waits for KET-5');
    expect(why.text).toContain('KET-5 waits for KET-4');
  });

  it('is not a circle when a skipped task and its neighbour only wait for each other', async () => {
    const l = await launch();
    l.jira.get('KET-3').labels = ['skipped-by-still-on'];
    l.jira.links.push({ id: '1', blocker: 'KET-4', blocked: 'KET-3' });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.find((t) => t.id === 'KET-4')!.blockedBy).toEqual(['KET-2']);
  });

  it('keeps what the goal task waited for when the goal task itself is skipped', async () => {
    const l = await launch();
    const { id } = await ok('createPlan', l.as('boss'), { title: 'Boxes', date: '2027-01-14', goalTask: 'KET-3' });
    l.jira.get('KET-3').labels = ['skipped-by-still-on'];
    const { plan } = await ok('readPlan', l.as('boss'), { plan: id });
    expect(plan.goal.needs).toEqual(['KET-2']);
    expect((await ok('tryslip', l.as('boss'), { plan: id, slip: { task: 'KET-1', days: 9 } })).result.kind).not.toBe('on-track');
  });

  it('does not offer to cut a link that is not in Jira', async () => {
    const l = await savedWithSkip();
    const why = await problem('recordOption', l.as('anna'), { task: 'KET-4', change: { kind: 'overlap', task: 'KET-4', before: 'KET-2' }, hurt: 2, loses: '' });
    expect(why.text).toContain('through a task that is skipped');
  });

  it('gives the waiting back on undo', async () => {
    const l = await savedWithSkip();
    const { rescue } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    await ok('undo', l.as('boss'), { rescue: rescue!.id, version: rescue!.version });
    const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.tasks.find((t) => t.id === 'KET-4')!.blockedBy).toEqual(['KET-3']);
  });
});
