import { describe, expect, it } from 'vitest';
import { daysMissed } from '../../src/engine';
import { panelStatus } from '../../src/panel';
import { daily, onIssueChange } from '../../src/watch';
import { START } from './fake';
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
    expect(l.jira.comments('KET-1')[0]).toContain('That puts 15 January 2027 at risk.');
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

  it('says nothing on a task in another project, because its readers may not know about this plan', async () => {
    const l = await launch(({ jira }) => { jira.project('PUB').task('PUB-1', { summary: 'Poster', assignee: 'ben', start: '2027-01-13', due: '2027-01-14' }); jira.links.push({ id: '5', blocker: 'PUB-1', blocked: 'KET-4' }); });
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    l.jira.get('PUB-1').due = '2027-01-19';
    expect(await onIssueChange(app(l), moved('PUB-1'))).toEqual([]);
    expect(l.jira.comments('PUB-1')).toEqual([]);
    // Whoever opens the plan does see it.
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toMatchObject([{ task: 'PUB-1' }]);
  });

  it("does not run a search somebody wrote with the app's eyes, which would tell them about hidden tasks", async () => {
    const l = await launch(({ jira }) => {
      jira.project('HR', { name: 'People', hiddenFrom: new Set(['dan']) });
      jira.task('HR-1', { summary: 'Prepare layoffs', assignee: 'zoe', start: '2027-01-11', due: '2027-01-12' });
      for (const key of ['KET-2', 'HR-1']) jira.get(key).labels = ['mine'];
    });
    const plan = await ok('createPlan', l.as('dan'), { title: 'Mine', date: '2027-01-15', jql: 'labels = "mine" AND statusCategory != Done' });
    const before = await ok('readPlan', l.as('dan'), { plan: plan.id });
    expect(before.incomplete).toBeUndefined();
    l.jira.get('KET-2').due = '2027-01-13';
    await onIssueChange(app(l), moved('KET-2'));
    await daily(app(l));
    expect((await l.store.get<{ own: string[] }>(`plan:${plan.id}`))!.own).toEqual(['KET-2']);
    expect((await ok('readPlan', l.as('dan'), { plan: plan.id })).incomplete).toBeUndefined();
  });

  it('asks Jira nothing about changes that can not make this plan late', async () => {
    const l = await launch();
    const small = await ok('createPlan', l.as('boss'), { title: 'Brochures', date: '2027-01-12', jql: 'key in (KET-2)' });
    await l.store.set('plans:KET', [small.id]);
    l.jira.get('KET-5').due = '2027-01-19';
    const asked = async (event: object) => { const n = l.jira.log.length; await onIssueChange(app(l), event); return l.jira.log.length - n; };
    expect(await asked(moved('KET-5'))).toBe(0);
    expect(await asked(moved('KET-2', 'customfield_12345'))).toBe(0);
    expect(await asked(moved('KET-2', 'summary'))).toBe(0);
    expect(await asked(moved('KET-2', START))).toBeGreaterThan(0);
    expect(await asked(moved('KET-2'))).toBeGreaterThan(0);
    // Two months after the date there is nothing left to save.
    l.clock.now += 60 * 86_400_000;
    expect(await asked(moved('KET-2'))).toBe(0);
  });

  it('speaks up about a new delay while an agreed plan waits to be saved, and says what to do with that plan', async () => {
    const l = await launch();
    await allAgree(l, await asking(l));
    // What the plan already counts with is no news.
    l.jira.get('KET-1').due = '2027-01-08';
    expect(await onIssueChange(app(l), moved('KET-1'))).toEqual([]);
    l.jira.get('KET-3').due = '2027-01-18';
    expect(await onIssueChange(app(l), moved('KET-3'))).toEqual(['KET-3']);
    const said = l.jira.comments('KET-3').at(-1)!;
    expect(said).toContain('That puts 15 January 2027 at risk.');
    expect(said).toContain('An agreed plan is already waiting in Still On, so save it to Jira or drop it there before you look for a way around this delay.');
    expect(await onIssueChange(app(l), moved('KET-3'))).toEqual([]);
  });

  it('does not blame a task whose delay changes nothing for the date', async () => {
    const l = await launch();
    l.jira.get('KET-5').due = '2027-01-13';
    l.jira.get('KET-1').due = '2027-01-08';
    expect(await onIssueChange(app(l), moved('KET-5'))).toEqual([]);
    expect(await onIssueChange(app(l), moved('KET-1'))).toEqual(['KET-1']);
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
    expect(l.jira.comments('KET-2')[0]).toContain('is 2 working days late. It should have started on 7 January 2027');
    l.jira.links.push({ id: '1', blocker: 'KET-4', blocked: 'KET-2' });
    await expect(daily(app(l))).resolves.toBeUndefined();
  });
});

it('finds the same lateness as the full calculation', async () => {
  const l = await launch();
  const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
  for (const { id } of plan.tasks) for (const days of [1, 2, 3, 5, 8]) {
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: { task: id, days } });
    expect(daysMissed(plan, [{ task: id, days }]), `${id} ${days}`).toBe(result.kind === 'on-track' ? 0 : result.without.daysLate);
  }
});

describe('the daily check', () => {
  const late = (l: Awaited<ReturnType<typeof launch>>) => [...l.jira.issues.values()].filter((i) => i.comments.some((c) => JSON.stringify(c.body).includes('noticed'))).map((i) => i.key).sort();

  it('gets to every late task, three a day, also when the first ones stay late', async () => {
    const l = await launch();
    l.clock.now = Date.parse('2027-01-18T09:00:00Z');
    await daily(app(l));
    expect(late(l)).toHaveLength(3);
    l.clock.now += 86_400_000;
    await daily(app(l));
    expect(late(l)).toEqual(['KET-1', 'KET-2', 'KET-3', 'KET-4', 'KET-5']);
  });

  it('tells people the next day when Jira did not take the comment', async () => {
    const l = await launch();
    l.jira.get('KET-1').due = '2027-01-08';
    l.jira.fail((r) => r.path.endsWith('/comment'), { status: 400 }, 1);
    await daily(app(l));
    expect(late(l)).toEqual([]);
    await daily(app(l));
    expect(late(l)).toEqual(['KET-1']);
  });

  it('goes on the next day where it ran out of time, so every plan gets its turn', async () => {
    const l = await launch();
    for (let i = 0; i < 11; i++) await ok('createPlan', l.as('boss'), { title: `Plan ${i}`, date: '2027-01-15' });
    const plans = [...l.store.data.keys()].filter((k) => k.startsWith('plan:'));
    const seen: string[][] = [];
    for (let night = 0; night < 4; night++) {
      const world = app(l);
      const { store } = world;
      const read: string[] = [];
      // Every request takes two seconds, so one night is not enough for twelve plans.
      await daily({ ...world, http: (r) => { l.clock.now += 2000; return world.http(r); }, store: { get: (k) => { if (k.startsWith('plan:')) read.push(k); return store.get(k); }, getMany: (k) => store.getMany(k), set: (k, v) => store.set(k, v), claim: (k, v) => store.claim(k, v), remove: (k) => store.remove(k), list: (p) => store.list(p) } });
      seen.push(read);
      if (new Set(seen.flat()).size === plans.length) break;
    }
    expect(seen[0]!.length).toBeLessThan(plans.length);
    expect(new Set(seen.flat())).toEqual(new Set(plans));
    // Nobody gets a second turn before everybody had one.
    expect(new Set(seen.flat().slice(0, plans.length)).size).toBe(plans.length);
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

  /** The first plan asks Cara about packing, the second asks Ben about printing. */
  const twoPlans = async () => {
    const l = await launch();
    const second = await ok('createPlan', l.as('boss'), { title: 'Brochures', date: '2027-01-12', jql: 'key in (KET-2)' });
    await ok('forgetOption', l.as('cara'), { task: 'KET-3', option: l.options.together.id });
    const first = await asking(l, { task: 'KET-1', days: 1 });
    expect(first.chosen!.toAsk).toEqual(['cara']);
    return { l, second: await asking({ ...l, plan: second.id }, { task: 'KET-2', days: 1 }), first };
  };

  it('says "Question" exactly when the panel shows one, also when a task is in two plans', async () => {
    const { l, first, second } = await twoPlans();
    for (const [task, rescue] of [['KET-2', second.id], ['KET-3', first.id], ['KET-5', null]] as const) {
      const label = await panelStatus(app(l), at(task));
      const { question } = await ok('readTask', l.as('boss'), { task });
      expect(question?.rescue.id ?? null, task).toBe(rescue);
      expect('status' in label && label.status.value.label, task).toBe(rescue ? 'Question' : false);
    }
  });

  it('shows both people of an overlap their question, on their own task', async () => {
    const l = await launch();
    for (const [person, task, o] of [['ben', 'KET-2', l.options.print], ['cara', 'KET-3', l.options.pack]] as const) await ok('forgetOption', l.as(person), { task, option: o.id });
    const rescue = await asking(l);
    expect(rescue.chosen).toMatchObject({ options: [l.options.together.id], toAsk: expect.arrayContaining(['ben', 'cara']) });
    for (const [person, task] of [['ben', 'KET-2'], ['cara', 'KET-3']] as const) {
      expect((await ok('readTask', l.as(person), { task })).question?.option.id, person).toBe(l.options.together.id);
      expect(await panelStatus(app(l), at(task))).toMatchObject({ status: { value: { label: 'Question' } } });
    }
  });

  it('shows somebody their own question first when a task has two', async () => {
    const l = await launch();
    await ok('forgetOption', l.as('ben'), { task: 'KET-2', option: l.options.print.id });
    await ok('forgetOption', l.as('cara'), { task: 'KET-3', option: l.options.together.id });
    const other = await ok('recordOption', l.as('boss'), { task: 'KET-3', change: { kind: 'overlap', task: 'KET-3', before: 'KET-2' }, hurt: 1, loses: '' });
    const rescue = await asking(l, { task: 'KET-1', days: 4 }).catch(() => null);
    const r = rescue ?? (await asking(l));
    for (const person of r.chosen!.toAsk) {
      const task = person === 'ben' ? 'KET-2' : 'KET-3';
      expect((await ok('readTask', l.as(person), { task })).question!.option.ask).toContain(person);
    }
    expect(other.ask).toContain('ben');
  });

  it('shows an open question before something that was agreed in another plan', async () => {
    const { l, first, second } = await twoPlans();
    const done = await allAgree(l, first);
    await ok('save', l.as('boss'), { rescue: done.id, version: done.version });
    expect((await ok('readTask', l.as('ben'), { task: 'KET-2' })).question!.rescue.id).toBe(second.id);
    expect(await panelStatus(app(l), at('KET-2'))).toMatchObject({ status: { value: { label: 'Question' } } });
  });

  it('needs a handful of storage requests however many plans there are', async () => {
    const l = await launch();
    for (let i = 0; i < 24; i++) await ok('createPlan', l.as('boss'), { title: `Plan ${i}`, date: '2027-01-15' });
    await asking(l);
    const before = l.store.requests;
    expect(await panelStatus(app(l), at('KET-2'))).toMatchObject({ status: { value: { label: 'Question' } } });
    expect(l.store.requests - before).toBeLessThanOrEqual(5);
  });
});
