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

  it('stay out of a question that is about one of them, which can still be answered', async () => {
    const l = await overlapped();
    l.jira.get('KET-3').assignee = 'dan';
    const rescue = await asking(l);
    expect(rescue.chosen!.toAsk).toContain('dan');
    const { question } = await ok('readTask', l.as('dan'), { task: 'KET-3' });
    expect(question!.option.change).toEqual({ kind: 'overlap', task: 'KET-3', before: '' });
    expect(JSON.stringify(question)).not.toMatch(SECRET);
    const { rescue: next } = await say(l, question!.rescue, 'dan', question!.option.id, { verdict: 'yes' });
    expect(JSON.stringify(next)).not.toMatch(SECRET);
    expect((await now(l)).answers.map((a) => a.person)).toContain('dan');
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

describe('making a plan', () => {
  it("does not say anything about tasks somebody can't see, however they are named", async () => {
    const l = await launch(({ jira }) => {
      jira.project('HR', { name: 'People', hiddenFrom: new Set(['dan']) });
      jira.task('HR-1', { summary: 'Prepare layoffs', assignee: 'ben', start: '2027-01-11', due: '2027-01-12' });
      jira.task('HR-2', { summary: 'Party', assignee: 'ben' });
    });
    const make = (jql: string) => problem('createPlan', l.as('dan'), { title: 'x', date: '2027-01-15', jql });
    // The same words for a hidden task that is due, one that is not, and one that does not exist.
    const [due, undated, absent] = [await make('key in (HR-1)'), await make('key in (HR-2)'), await make('key in (HR-9)')];
    expect(due.text.replace('HR-1', '?')).toBe(absent.text.replace('HR-9', '?'));
    expect(undated.text.replace('HR-2', '?')).toBe(absent.text.replace('HR-9', '?'));
    expect(await make('key in (KET-2, HR-1)')).toMatchObject({ code: 'not-found' });
    // A search of their own runs with their eyes only, also when somebody who sees more could find something.
    const mine = await ok('createPlan', l.as('dan'), { title: 'Mine', date: '2027-01-15', jql: 'summary ~ "layoffs*" OR key = "KET-2"'.replace(/ OR .*/, '') + ' AND statusCategory != Done' }).catch((e: Error) => e.message);
    expect(mine).toContain('None of the tasks found');
  });

  it("counts tasks a security level hides from this person, and says that the picture is incomplete", async () => {
    const l = await launch();
    l.jira.task('KET-9', { summary: 'Secret supplier', assignee: 'cara', start: '2027-01-14', due: '2027-01-15' });
    l.jira.get('KET-9').hiddenFrom = new Set(['dan']);
    const reply = await ok('readPlan', l.as('dan'), { plan: l.plan });
    expect(reply.incomplete).toContain('incomplete');
    expect(JSON.stringify(reply)).not.toMatch(/KET-9|supplier/);
  });
});

describe('people outside the project', () => {
  /** Olga owns a task in another project that the launch waits for, and can't open the launch's own project. */
  const outside = async () => {
    const l = await launch(({ jira }) => {
      jira.person('olga', 'Olga').project('OPS', { name: 'Operations' });
      jira.projects.get('KET')!.hiddenFrom.add('olga').add('rob');
      jira.task('OPS-1', { summary: 'Clear customs', assignee: 'olga', start: '2027-01-07', due: '2027-01-12' });
      jira.links.push({ id: '81', blocker: 'KET-1', blocked: 'OPS-1' }, { id: '82', blocker: 'OPS-1', blocked: 'KET-3' });
    });
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    const quick = await ok('recordOption', l.as('boss'), { task: 'OPS-1', change: { kind: 'shorten', task: 'OPS-1', days: 2 }, hurt: 1, loses: 'Express fee' });
    return { l, quick };
  };

  it('can answer the question they were asked, and learn nothing else', async () => {
    const { l, quick } = await outside();
    const rescue = await asking(l);
    expect(rescue.chosen!.toAsk).toContain('olga');
    const task = await ok('readTask', l.as('olga', 'OPS'), { task: 'OPS-1' });
    expect(task.question!.option.id).toBe(quick.id);
    expect(task.asker).toEqual({ id: 'boss', name: 'Bo' });
    expect(JSON.stringify(task)).not.toMatch(/KET|brochures|Autumn/i);
    const { rescue: next } = await say(l, task.question!.rescue, 'olga', quick.id, { verdict: 'yes' }, l.as('olga', 'OPS'));
    expect(JSON.stringify(next)).not.toMatch(/KET|brochures|Autumn/i);
    expect((await now(l)).answers.map((a) => a.person)).toEqual(['olga']);
    // Changing her mind stays possible.
    const again = await ok('readPlan', l.as('boss'), { plan: l.plan });
    await say(l, again.rescue!, 'olga', quick.id, { verdict: 'no', reason: 'No van' }, l.as('olga', 'OPS'));
  });

  it('get nothing and can do nothing when they were not asked', async () => {
    const { l, quick } = await outside();
    await ok('forgetOption', l.as('olga', 'OPS'), { task: 'OPS-1', option: quick.id });
    const slow = await ok('recordOption', l.as('boss'), { task: 'OPS-1', change: { kind: 'later', task: 'OPS-1', days: 1 }, hurt: 5, loses: '' });
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: { task: 'KET-3', days: 1 } });
    if (result.kind !== 'plans') throw new Error(result.kind);
    const { rescue } = await ok('startRescue', l.as('boss'), { plan: l.plan, slip: { task: 'KET-3', days: 1 }, repair: result.repairs[0]!.id });
    expect(rescue.options.some((o) => o.id === slow.id)).toBe(true);
    expect(rescue.chosen!.toAsk).not.toContain('olga');
    for (const version of [rescue.version, 99]) expect(await problem('answer', l.as('olga', 'OPS'), { rescue: rescue.id, version, answer: { option: slow.id, person: 'olga', verdict: 'no', reason: 'x', at: '' } })).toMatchObject({ code: 'not-found' });
    expect((await now(l)).version).toBe(rescue.version);
    expect((await ok('readTask', l.as('olga', 'OPS'), { task: 'OPS-1' })).question).toBeNull();
  });

  it('can not find out about hidden tasks by offering something with them', async () => {
    const { l, quick } = await outside();
    const rescue = await asking(l);
    const offer = (change: object, onlyWith?: string[]) => problem('answer', l.as('olga', 'OPS'), { rescue: rescue.id, version: rescue.version, answer: { option: quick.id, person: 'olga', verdict: 'counter', at: '', offer: { change, hurt: 1, loses: '', ...(onlyWith ? { onlyWith } : {}) } } as never });
    const absent = await offer({ kind: 'shorten', task: 'KET-77', days: 1 });
    for (const change of [{ kind: 'shorten', task: 'KET-2', days: 1 }, { kind: 'overlap', task: 'KET-3', before: 'KET-2' }, { kind: 'handover', task: 'KET-2', to: 'ben' }]) expect(await offer(change)).toEqual(absent);
    expect((await offer({ kind: 'handover', task: 'OPS-1', to: 'ben' })).text).not.toContain('Ben');
    expect((await offer({ kind: 'shorten', task: 'OPS-1', days: 1 }, [l.options.print.id])).code).toBe('bad-input');
  });

  it('get the same answer for a real plan and a made-up one, whatever is wrong with it', async () => {
    const { l } = await outside();
    const writes = l.store.bytesWritten;
    const absent = await problem('readPlan', l.as('rob', 'OPS'), { plan: 'nope' });
    expect(await problem('readPlan', l.as('rob', 'OPS'), { plan: l.plan })).toEqual(absent);
    expect(l.store.bytesWritten).toBe(writes);
  });

  it('do not get the address of the decision page', async () => {
    const l = await launch(({ jira }) => { jira.spaces.push({ id: '56', key: 'KET' }); jira.task('KET-9', { summary: 'Secret supplier' }).hiddenFrom = new Set(['dan']); jira.get('KET-9').due = '2027-01-15'; });
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    const rescue = await allAgree(l, await asking(l));
    await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect((await now(l)).record!.pageUrl).toBeTruthy();
    expect((await now(l, 'dan')).record!.pageUrl).toBeUndefined();
  });
});

describe('without the right to edit', () => {
  const looking = async () => launch(({ jira }) => { jira.projects.get('KET')!.cant.set('dan', new Set(['EDIT_ISSUES'])); });

  it('nobody can save, not even by accident after something changed', async () => {
    const l = await looking();
    const rescue = await allAgree(l, await asking(l));
    l.jira.get('KET-2').start = '2027-01-08';
    const writes = l.jira.writes().length;
    expect(await problem('save', l.as('dan'), { rescue: rescue.id, version: rescue.version })).toMatchObject({ code: 'not-allowed' });
    expect(await now(l)).toMatchObject({ version: rescue.version, stage: 'agreed' });
    expect(l.jira.writes()).toHaveLength(writes);
  });

  it('nobody can undo, not even when there is nothing left to put back', async () => {
    const l = await looking();
    const rescue = await allAgree(l, await asking(l));
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    const undo = { rescue: saved.id, version: saved.version };
    expect(await problem('undo', l.as('dan'), undo)).toMatchObject({ code: 'not-allowed' });
    l.jira.get('KET-1').due = '2027-01-11';
    l.jira.get('KET-2').start = '2027-01-08';
    const writes = l.jira.writes().length;
    expect(await problem('undo', l.as('dan'), undo)).toMatchObject({ code: 'not-allowed' });
    expect(await now(l)).toMatchObject({ version: saved.version, stage: 'saved' });
    expect(l.jira.writes()).toHaveLength(writes);
  });

  it('a missing right on one task is said before anything is undone', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    l.jira.projects.get('KET')!.cant.set('dan', new Set(['SCHEDULE_ISSUES']));
    expect((await problem('undo', l.as('dan'), { rescue: saved.id, version: saved.version })).text).toContain('change the due date of KET-1');
    expect(await now(l)).toMatchObject({ version: saved.version });
  });
});

it('lets nobody with a partial view remind, and keeps names of hidden work out of the history', async () => {
  const l = await launch(secret);
  await ok('readPlan', l.as('boss'), { plan: l.plan });
  await ok('recordOption', l.as('boss'), faster);
  const rescue = await asking(l);
  l.clock.now += 2 * 3_600_000;
  expect(await problem('remind', l.as('dan'), { rescue: rescue.id, version: rescue.version })).toMatchObject({ code: 'not-allowed' });
  const next = await ok('remind', l.as('boss'), { rescue: rescue.id, version: rescue.version });
  expect(next.log.at(-1)!.text).toBe('Reminded Ben, Anna.');
  expect(JSON.stringify((await now(l, 'dan')).log)).not.toMatch(/Reminded/);
});
