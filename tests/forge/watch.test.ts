import { describe, expect, it } from 'vitest';
import { panelStatus } from '../../src/panel';
import { daily, onIssueChange } from '../../src/watch';
import { allAgree, asking, launch, ok } from './launch';

const moved = (key: string, field = 'duedate') => ({ issue: { key, fields: { project: { key: key.split('-')[0] } } }, changelog: { items: [{ field, fieldId: field, from: 'a', to: 'b' }] } });
const app = (l: Awaited<ReturnType<typeof launch>>) => l.world('app');

describe('noticing in the background', () => {
  it('says once on the late task what the delay does to the date', async () => {
    const l = await launch();
    l.jira.get('KET-1').due = '2027-01-08';
    expect(await onIssueChange(app(l), moved('KET-1'))).toEqual(['KET-1']);
    expect(await onIssueChange(app(l), moved('KET-1'))).toEqual([]);
    expect(l.jira.comments('KET-1')).toHaveLength(1);
    expect(l.jira.comments('KET-1')[0]).toContain('would finish on 2027-01-19, 2 working days after 2027-01-15');
    expect(l.jira.get('KET-1').comments[0]!.author).toBe('app');
  });

  it('stays quiet when the date still holds, when something else changed, and while people are being asked', async () => {
    const l = await launch();
    l.jira.get('KET-5').due = '2027-01-13';
    expect(await onIssueChange(app(l), moved('KET-5'))).toEqual([]);
    expect(await onIssueChange(app(l), moved('KET-1', 'summary'))).toEqual([]);
    expect(await onIssueChange(app(l), {})).toEqual([]);
    await asking(l);
    l.jira.get('KET-1').due = '2027-01-08';
    expect(await onIssueChange(app(l), moved('KET-1'))).toEqual([]);
  });

  it('does not take its own save for a slip', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    const count = l.jira.comments('KET-1').length;
    expect(await onIssueChange(app(l), moved('KET-1'))).toEqual([]);
    expect(l.jira.comments('KET-1')).toHaveLength(count);
  });

  it('finds tasks once a day that should have started, and survives a plan it cannot read', async () => {
    const l = await launch();
    l.jira.get('KET-1').status = 'done';
    l.clock.now = Date.parse('2027-01-11T09:00:00Z');
    await daily(app(l));
    expect(l.jira.comments('KET-2')[0]).toContain('is 2 working days late. It should have started on 2027-01-07');
    l.jira.links.push({ id: '1', blocker: 'KET-4', blocked: 'KET-2' });
    await expect(daily(app(l))).resolves.toBeUndefined();
  });
});

describe('the label on a task', () => {
  const at = (key: string) => ({ issue: { key }, project: { key: 'KET' } });
  it('shows a question, then that it is agreed, without asking Jira anything', async () => {
    const l = await launch();
    expect(await panelStatus(app(l), at('KET-2'))).toEqual({});
    const rescue = await asking(l);
    const calls = l.jira.log.length;
    expect(await panelStatus(app(l), at('KET-2'))).toMatchObject({ status: { value: { label: 'Question' } } });
    expect(await panelStatus(app(l), at('KET-5'))).toEqual({});
    expect(l.jira.log).toHaveLength(calls);
    const done = await allAgree(l, rescue);
    await ok('save', l.as('boss'), { rescue: done.id, version: done.version });
    expect(await panelStatus(app(l), at('KET-2'))).toMatchObject({ status: { value: { label: 'Agreed' } } });
  });
});
