/** What Still On writes on tasks. Everybody who can open a task reads its comments, so they are only about that task and the date. */
import { describe, expect, it } from 'vitest';
import { onIssueChange } from '../../src/watch';
import { allAgree, asking, launch, ok, say, type Launch } from './launch';

const textOf = (node: any): string => (node.type === 'text' ? node.text : node.type === 'mention' ? node.attrs.text : (node.content ?? []).map(textOf).join(node.type === 'doc' || node.type === 'bulletList' ? '\n' : ''));
const read = (l: Launch, key: string) => l.jira.get(key).comments.map((c) => textOf(c.body));

/** Ben can only give one day, so Cara's packing has to move into the other project's way as well. */
async function everything() {
  const l = await launch(({ jira }) => {
    jira.project('SEC', { name: 'Secret merger' });
    jira.task('SEC-9', { summary: 'Sign the merger', assignee: 'cara', start: '2027-01-15', due: '2027-01-18' });
    jira.task('SEC-10', { summary: 'Tell the press', assignee: 'cara', start: '2027-01-21', due: '2027-01-29' });
  });
  const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'The merger comes first' });
  const { rescue: open } = await ok('readPlan', l.as('boss'), { plan: l.plan });
  l.clock.now += 2 * 3_600_000;
  const reminded = await ok('remind', l.as('boss'), { rescue: open!.id, version: rescue.version });
  const all = await allAgree(l, reminded);
  const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
  await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  l.jira.get('KET-1').due = '2027-01-08';
  await onIssueChange(l.world('app'), { issue: { key: 'KET-1', fields: { project: { key: 'KET' } } }, changelog: { items: [{ field: 'duedate' }] } });
  return l;
}

describe('comments on tasks', () => {
  it('name no other task, no plan and no reason, whatever happens', async () => {
    const l = await everything();
    const all = [...l.jira.issues.values()];
    const written = all.flatMap((i) => read(l, i.key).map((text) => ({ i, text })));
    expect(written.length).toBeGreaterThan(8);
    for (const { i, text } of written) {
      for (const other of all) if (other !== i) { expect(text, `${other.key} on ${i.key}`).not.toContain(other.key); expect(text, `${other.summary} on ${i.key}`).not.toContain(other.summary); }
      expect(text).not.toMatch(/Autumn launch|KET project|merger comes first|Secret/);
    }
  });

  it('ask in a whole sentence, remind kindly, and say what was saved, undone and noticed', async () => {
    const l = await launch();
    const rescue = await asking(l);
    l.clock.now += 2 * 3_600_000;
    const open = await ok('remind', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    const all = await allAgree(l, open);
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
    expect(read(l, 'KET-2')).toEqual([
      '@Ben, could "Print brochures" be done in 2 working days less? Another task is running late, and this would help us still make 15 January 2027.\nPlease answer in the Still On panel on this task. Nothing changes until everybody has agreed.',
      '@Ben, here is a friendly reminder: could "Print brochures" be done in 2 working days less? Another task is running late, and this would help us still make 15 January 2027.\nPlease answer in the Still On panel on this task. Nothing changes until everybody has agreed.',
      'Everybody agreed, so Still On has updated this task. 15 January 2027 is still on.\nStart date: 7 January 2027 → 11 January 2027\nBen agreed to change this task. You can see the whole plan in Still On.',
      'The change that Still On had saved was undone, so this task is back to how it was.\nStart date: 11 January 2027 → 7 January 2027',
    ]);
    expect(read(l, 'KET-1')[0]).toBe('Everybody agreed, so Still On has updated this task. 15 January 2027 is still on.\nDue date: 6 January 2027 → 8 January 2027\nThis task moved because another part of the plan changed. You can see the whole plan in Still On.');
    l.jira.get('KET-1').due = '2027-01-08';
    await onIssueChange(l.world('app'), { issue: { key: 'KET-1', fields: { project: { key: 'KET' } } }, changelog: { items: [{ field: 'duedate' }] } });
    expect(read(l, 'KET-1').at(-1)).toBe('Still On noticed that this task is 2 working days late. Its end date in Jira moved from 6 January 2027 to 8 January 2027. That puts 15 January 2027 at risk.\nOpen Still On to see how you can still make it.');
  });

  it('are not written for somebody who may not comment there, and the history says so', async () => {
    const l = await launch(({ jira }) => { jira.projects.get('KET')!.cant.set('boss', new Set(['ADD_COMMENTS'])); });
    const rescue = await asking(l);
    expect(read(l, 'KET-2')).toEqual([]);
    expect(rescue.log.at(-1)!.text).toBe('There is no comment on KET-2, because the person who started this may not comment there. The question is in the Still On panel on the task.');
    expect((await ok('readTask', l.as('ben'), { task: 'KET-2' })).question).not.toBeNull();
    const all = await allAgree(l, rescue);
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
    expect(l.jira.writes().filter((w) => w.path.endsWith('/comment'))).toEqual([]);
    expect(saved.log.map((e) => e.text)).toContain('There is no comment on KET-1, KET-2, because the person who saved may not comment there.');
  });
});
