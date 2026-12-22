/** What somebody may see and do whose access ends at one project's border. Dan can't see SEC. */
import { describe, expect, it } from 'vitest';
import { handle } from '../../src/calls';
import type { Site } from './fake';
import { allAgree, asking, launch, ok, problem, say, type Launch } from './launch';

const SECRET = /SEC|merger/i;
/** A secret merger is as late as the brochures, and has to be signed before the boxes are packed. So a repair needs both. */
const secret = ({ jira }: Site) => {
  jira.project('SEC', { name: 'Secret merger', hiddenFrom: new Set(['dan']) });
  jira.task('SEC-9', { summary: 'Sign the merger', assignee: 'anna', start: '2027-01-07', due: '2027-01-12' });
  jira.links.push({ id: '71', blocker: 'KET-1', blocked: 'SEC-9' }, { id: '72', blocker: 'SEC-9', blocked: 'KET-3' });
};
const faster = { task: 'SEC-9', change: { kind: 'shorten' as const, task: 'SEC-9', days: 2 }, hurt: 1 as const, loses: 'Lawyers work late' };
const now = async (l: Launch, person = 'boss') => (await ok('readPlan', l.as(person), { plan: l.plan })).rescue!;

it('does not show hidden changes to somebody who repeats a finished save, and does not work for them', async () => {
  const l = await launch(secret);
  await ok('readPlan', l.as('boss'), { plan: l.plan });
  await ok('recordOption', l.as('boss'), faster);
  const rescue = await allAgree(l, await asking(l));
  l.jira.fail((r) => r.path.includes('KET-1/comment'), { status: 500 }, 1);
  const { rescue: saved, edits } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
  expect(edits.some((e) => e.task === 'SEC-9')).toBe(true);
  const writes = l.jira.writes().length;
  for (const version of [rescue.version, saved.version]) {
    const reply = await handle('save', l.as('dan'), { rescue: rescue.id, version });
    expect(reply).toMatchObject({ ok: false, problem: { code: 'not-allowed' } });
    expect(JSON.stringify(reply)).not.toMatch(SECRET);
  }
  expect(l.jira.writes()).toHaveLength(writes);
});

it('does not let somebody who may only look finish a save for others', async () => {
  const l = await launch(({ jira }) => { jira.projects.get('KET')!.cant.set('dan', new Set(['EDIT_ISSUES'])); });
  const rescue = await allAgree(l, await asking(l));
  l.jira.fail((r) => r.path.includes('KET-1/comment'), { status: 500 }, 1);
  const { rescue: saved } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
  const writes = l.jira.writes().length;
  await handle('save', l.as('dan'), { rescue: rescue.id, version: saved.version });
  expect(l.jira.writes()).toHaveLength(writes);
});

describe('writing options down', () => {
  const fair = ({ jira }: Site) => { jira.project('FAIR', { name: 'Trade show', cant: new Map([['cara', new Set(['EDIT_ISSUES'])]]) }); jira.task('FAIR-1', { summary: 'Print banners', assignee: 'ben', start: '2027-01-13', due: '2027-01-14' }); };
  const option = { task: 'FAIR-1', change: { kind: 'skip' as const, task: 'FAIR-1' }, hurt: 1 as const, loses: '' };
  it("needs permission on that very task, not only on the plan's own project", async () => {
    const l = await launch(fair);
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(await problem('recordOption', l.as('cara'), option)).toMatchObject({ code: 'not-allowed' });
    expect((await ok('readTask', l.as('boss'), { task: 'FAIR-1' })).recorded).toEqual([]);
    const mine = await ok('recordOption', l.as('ben'), option);
    expect(await problem('forgetOption', l.as('cara'), { task: 'FAIR-1', option: mine.id })).toMatchObject({ code: 'not-allowed' });
    await ok('recordOption', l.as('boss'), { ...option, change: { kind: 'shorten', task: 'FAIR-1', days: 1 } });
  });
});

describe('keys and titles of hidden tasks', () => {
  /** Cara could start packing before the merger is signed. */
  const overlapped = async () => {
    const l = await launch(secret);
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    for (const o of [l.options.pack, l.options.together]) await ok('forgetOption', l.as('cara'), { task: 'KET-3', option: o.id });
    await ok('recordOption', l.as('boss'), { task: 'KET-3', change: { kind: 'overlap', task: 'KET-3', before: 'SEC-9' }, hurt: 1, loses: 'Risky' });
    return l;
  };

  it('stay out of the options in the task panel, with and without a plan', async () => {
    const l = await overlapped();
    expect((await ok('readTask', l.as('boss'), { task: 'KET-3' })).recorded).toHaveLength(1);
    expect(JSON.stringify(await ok('readTask', l.as('dan'), { task: 'KET-3' }))).not.toMatch(SECRET);
    for (const key of [...l.store.data.keys()].filter((k) => /^(plans|watching):/.test(k))) l.store.data.delete(key);
    expect((await ok('readTask', l.as('boss'), { task: 'KET-3' })).recorded).toHaveLength(1);
    expect(JSON.stringify(await ok('readTask', l.as('dan'), { task: 'KET-3' }))).not.toMatch(SECRET);
  });

  it('stay out of the preview, as the other end of a link and in what changed', async () => {
    const l = await overlapped();
    const rescue = await allAgree(l, await asking(l, { task: 'KET-1', days: 2 }));
    const full = await ok('preview', l.as('boss'), { rescue: rescue.id });
    expect(JSON.stringify(full)).toMatch(/"from":"SEC-9"/);
    expect(JSON.stringify(await ok('preview', l.as('dan'), { rescue: rescue.id }))).not.toMatch(SECRET);
    l.jira.links = l.jira.links.filter((x) => !(x.blocker === 'KET-2' && x.blocked === 'KET-3'));
    const { conflicts } = await ok('preview', l.as('dan'), { rescue: rescue.id });
    expect(conflicts).toContainEqual({ task: 'KET-3', field: 'link', expected: 'KET-2', now: null });
    expect(JSON.stringify(conflicts)).not.toMatch(SECRET);
  });

  it('stay out of the log when an offer depends on them', async () => {
    const l = await launch(secret);
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    const sign = await ok('recordOption', l.as('boss'), faster);
    const rescue = await asking(l);
    await say(l, rescue, 'ben', l.options.print.id, { verdict: 'counter', reason: 'One day', offer: { change: { kind: 'shorten', task: 'KET-2', days: 1 }, hurt: 1, loses: '', onlyWith: [sign.id] } });
    expect(JSON.stringify((await now(l)).log)).toMatch(SECRET);
    expect(JSON.stringify(await ok('readPlan', l.as('dan'), { plan: l.plan }))).not.toMatch(SECRET);
  });

  it('stay out of the log and the reply when a save fails, leaves something behind, or a comment is refused', async () => {
    const l = await launch(secret);
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    await ok('recordOption', l.as('boss'), faster);
    const rescue = await allAgree(l, await asking(l));
    // Only the hidden task is written, and then nothing works any more.
    let done = false;
    l.jira.fail((r) => { if (r.method !== 'PUT') return false; if (r.path.endsWith('SEC-9') && !done) { done = true; return false; } return true; }, { status: 500 }, 99);
    await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    l.jira.heal();
    expect(JSON.stringify((await now(l)).log)).toMatch(SECRET);
    const open = await now(l, 'dan');
    expect(JSON.stringify(open)).not.toMatch(SECRET);
    l.jira.fail((r) => r.method === 'PUT', { status: 500 }, 99);
    const why = await problem('drop', l.as('dan'), { rescue: open.id, version: open.version });
    expect(JSON.stringify(why)).not.toMatch(SECRET);
    l.jira.heal();
    l.jira.fail((r) => r.path.includes('SEC-9/comment'), { status: 400 }, 9);
    await ok('save', l.as('boss'), { rescue: open.id, version: open.version });
    expect((await now(l)).log.some((e) => e.text.includes('comment on SEC-9'))).toBe(true);
    expect(JSON.stringify(await ok('readPlan', l.as('dan'), { plan: l.plan }))).not.toMatch(SECRET);
  });
});
