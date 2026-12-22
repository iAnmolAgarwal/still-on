import { describe, expect, it } from 'vitest';
import { allAgree, asking, launch, ok, problem, seed } from './launch';
import { START } from './fake';

describe('reading a plan from Jira', () => {
  it('reads tasks, owners, dates and links, whatever the start date field is called', async () => {
    const l = await launch();
    const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.tasks.find((t) => t.id === 'KET-2')).toMatchObject({ title: 'Print brochures', owner: 'ben', status: 'todo', start: '2027-01-07', end: '2027-01-12', blockedBy: ['KET-1'] });
    expect(plan.people.find((p) => p.id === 'ben')?.name).toBe('Ben');
    expect(plan.goal).toMatchObject({ date: '2027-01-15', needs: expect.arrayContaining(['KET-4', 'KET-5']) });
    expect(plan.today).toBe('2027-01-04');
  });

  it('counts a task without a start date as one day, says so, and leaves out tasks without any date', async () => {
    const l = await launch(({ jira }) => { jira.task('KET-6', { due: '2027-01-08', assignee: 'dan' }); jira.task('KET-7', { assignee: 'dan' }); });
    const { plan, notes } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.tasks.find((t) => t.id === 'KET-6')).toMatchObject({ start: '2027-01-08', end: '2027-01-08' });
    expect(plan.tasks.some((t) => t.id === 'KET-7')).toBe(false);
    expect(notes?.map((n) => n.task).sort()).toEqual(['KET-6', 'KET-7']);
  });

  it('works in a project that has no start date at all', async () => {
    const s = seed();
    s.jira.issues.forEach((i) => { i.start = null; });
    const setup = await ok('setup', s.as('boss'), {});
    expect(setup.missing.map((m) => m.text).join(' ')).toContain('None of your tasks has a start date');
    const plan = await ok('createPlan', s.as('boss'), { title: 'Launch', date: '2027-01-15' });
    expect(plan.tasks.find((t) => t.id === 'KET-2')).toMatchObject({ start: '2027-01-12', end: '2027-01-12' });
  });

  it('says what is missing in an empty project, and in one without dates', async () => {
    const s = seed();
    s.jira.project('NEW').project('OLD');
    s.jira.task('OLD-1');
    expect((await ok('setup', s.as('boss', 'NEW'), {})).missing[0]!.text).toContain('Add the sample launch');
    expect((await ok('setup', s.as('boss', 'OLD'), {})).missing[0]).toMatchObject({ action: 'add-dates' });
  });

  it('names the exact circle of tasks that wait for each other', async () => {
    const l = await launch();
    l.jira.links.push({ id: '1', blocker: 'KET-4', blocked: 'KET-2' });
    const why = await problem('readPlan', l.as('boss'), { plan: l.plan });
    expect(why.code).toBe('bad-input');
    for (const step of ['KET-2 waits for KET-4', 'KET-4 waits for KET-3', 'KET-3 waits for KET-2']) expect(why.text).toContain(step);
    expect(why.text).not.toContain('KET-1');
    expect(why.text).not.toContain('KET-5');
  });

  it('refuses a search that finds something else for each person, and passes on what Jira says about a wrong one', async () => {
    const s = seed();
    expect((await problem('createPlan', s.as('boss'), { title: 'x', date: '2027-01-15', jql: 'assignee = currentUser()' })).text).toContain('currentUser()');
    expect((await problem('createPlan', s.as('boss'), { title: 'x', date: '2027-01-15', jql: 'nonsense' })).text).toContain('Error in the JQL Query');
    expect((await problem('createPlan', s.as('boss'), { title: 'x', date: '2027-02-30' })).code).toBe('bad-input');
    expect((await problem('createPlan', s.as('boss'), { title: 'x', date: '2026-12-01' })).text).toContain('already passed');
  });

  it('makes a plan only once when the same request arrives twice', async () => {
    const s = seed();
    const first = await ok('createPlan', s.as('boss'), { title: 'Launch', date: '2027-01-15' });
    const second = await ok('createPlan', s.as('boss'), { title: 'Launch', date: '2027-01-15' });
    expect(second.id).toBe(first.id);
    expect((await ok('setup', s.as('boss'), {})).plans).toHaveLength(1);
  });

  it('lists open tasks to tick, by word or number, and makes a plan of exactly those', async () => {
    const s = seed();
    s.jira.get('KET-5').status = 'done';
    expect((await ok('listTasks', s.as('boss'), {})).tasks).toHaveLength(4);
    expect((await ok('listTasks', s.as('boss'), { query: 'broch" OR key = "KET-5' })).tasks).toEqual([]);
    expect((await ok('listTasks', s.as('boss'), { query: 'BROCH pri' })).tasks).toEqual([{ id: 'KET-2', title: 'Print brochures', owner: 'Ben', start: '2027-01-07', end: '2027-01-12' }]);
    expect((await ok('listTasks', s.as('boss'), { query: '3' })).tasks.map((t) => t.id)).toEqual(['KET-3']);
    const plan = await ok('createPlan', s.as('boss'), { title: 'Boxes', date: '2027-01-12', jql: 'key in (KET-2, KET-3)' });
    expect(plan.goal.needs).toEqual(['KET-2', 'KET-3']);
    s.jira.issues.delete('KET-3');
    s.jira.links = s.jira.links.filter((l) => l.blocked !== 'KET-3' && l.blocker !== 'KET-3');
    expect((await ok('readPlan', s.as('boss'), { plan: plan.id })).plan.goal.needs).toEqual(['KET-2']);
  });

  it('finds suggestions in finished work, with the tasks they rest on', async () => {
    const l = await launch(({ jira }) => {
      jira.task('KET-20', { summary: 'Print brochures spring', status: 'done', assignee: 'ben', startedAt: '2026-10-05', resolved: '2026-10-06' });
      jira.task('KET-21', { summary: 'Print brochures summer', status: 'done', assignee: 'ben', startedAt: '2026-10-12', resolved: '2026-10-13' });
      jira.task('KET-22', { summary: 'Print brochures winter', status: 'done', assignee: 'ben', startedAt: '2026-10-19', resolved: '2026-10-20' });
    });
    const { suggested } = await ok('readTask', l.as('ben'), { task: 'KET-2' });
    expect(suggested).toEqual([]); // Ben already wrote down a faster print himself.
    await ok('forgetOption', l.as('ben'), { task: 'KET-2', option: l.options.print.id });
    const again = await ok('readTask', l.as('ben'), { task: 'KET-2' });
    expect(again.suggested[0]).toMatchObject({ source: 'evidence', change: { kind: 'shorten', days: 2 }, ask: ['ben'] });
    expect(again.suggested[0]!.evidence[0]!.tasks).toEqual(['KET-20', 'KET-21', 'KET-22']);
  });
});

describe('noticing a slip', () => {
  it('sees an end date that moved, and calculates from the agreed dates', async () => {
    const l = await launch();
    l.jira.get('KET-1').due = '2027-01-08';
    const { noticed, plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(noticed).toEqual([{ task: 'KET-1', days: 2, reason: expect.stringContaining('from 2027-01-06 to 2027-01-08') }]);
    expect(plan.tasks.find((t) => t.id === 'KET-1')!.end).toBe('2027-01-06');
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: noticed[0]! });
    expect(result).toMatchObject({ kind: 'plans', without: { daysLate: 2 } });
  });

  it('sees tasks that should have started or finished by now', async () => {
    const l = await launch();
    l.clock.now = Date.parse('2027-01-11T09:00:00Z');
    const { noticed } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(noticed).toEqual([
      { task: 'KET-1', days: 3, reason: expect.stringContaining('due on 2027-01-06') },
      { task: 'KET-2', days: 2, reason: expect.stringContaining('should have started on 2027-01-07') },
    ]);
  });

  it('counts every other late task in, not only the one somebody is looking at', async () => {
    const l = await launch();
    l.jira.get('KET-3').due = '2027-01-15';
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: { task: 'KET-1', days: 1 } });
    expect(result).toMatchObject({ without: { daysLate: 2 } });
  });

  it('counts all the days when a task that was moved is late again', async () => {
    const l = await launch();
    l.jira.get('KET-1').due = '2027-01-07';
    l.clock.now = Date.parse('2027-01-13T09:00:00Z');
    // Agreed for the 6th, moved to the 7th, still open on the 13th: five working days, not one.
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed.find((s) => s.task === 'KET-1')).toMatchObject({ days: 5, reason: expect.stringContaining('due on 2027-01-07') });
  });

  it('takes an earlier date as the new agreed one', async () => {
    const l = await launch();
    l.jira.get('KET-5').due = '2027-01-11';
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    l.jira.get('KET-5').due = '2027-01-12';
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toMatchObject([{ task: 'KET-5', days: 1 }]);
  });
});

describe('what a person may not see', () => {
  const withSecret = () => launch(({ jira }) => {
    jira.project('SEC', { name: 'Secret merger', hiddenFrom: new Set(['dan']) });
    jira.task('SEC-9', { summary: 'Sign the merger', assignee: 'ben', start: '2027-01-04', due: '2027-01-05' });
    jira.links.push({ id: '77', blocker: 'SEC-9', blocked: 'KET-2' });
  });

  it('says the picture is incomplete and gives away nothing', async () => {
    const l = await withSecret();
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    for (const reply of [
      await ok('readPlan', l.as('dan'), { plan: l.plan }),
      await ok('tryslip', l.as('dan'), { plan: l.plan, slip: { task: 'KET-1', days: 2 } }),
      await ok('readTask', l.as('dan'), { task: 'KET-2' }),
    ]) {
      expect(reply.incomplete).toContain('incomplete');
      expect(JSON.stringify(reply)).not.toMatch(/SEC|merger|Secret/i);
    }
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).incomplete).toBeUndefined();
  });

  it('still counts a hidden task that holds up the date, without naming it', async () => {
    const l = await launch(({ jira }) => {
      jira.project('SEC', { name: 'Secret merger', hiddenFrom: new Set(['dan']) });
      jira.task('SEC-9', { summary: 'Sign the merger', assignee: 'ben', start: '2027-01-07', due: '2027-01-08' });
    });
    // Design -> merger -> packing: the only way from the late task to the date runs through the hidden one.
    l.jira.links = l.jira.links.filter((x) => x.blocked !== 'KET-2' && x.blocked !== 'KET-3');
    l.jira.links.push({ id: '71', blocker: 'KET-1', blocked: 'SEC-9' }, { id: '72', blocker: 'SEC-9', blocked: 'KET-3' });
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    const asked = { plan: l.plan, slip: { task: 'KET-1', days: 9 } };
    const [boss, dan] = [await ok('tryslip', l.as('boss'), asked), await ok('tryslip', l.as('dan'), asked)];
    expect(boss.result.kind).not.toBe('on-track');
    expect(dan.result).toMatchObject({ kind: boss.result.kind, without: { daysLate: (boss.result as { without: { daysLate: number } }).without.daysLate } });
    expect(JSON.stringify(dan)).not.toMatch(/SEC|merger/i);
  });

  it('does not let somebody with a partial view start asking or save', async () => {
    const l = await withSecret();
    const { result } = await ok('tryslip', l.as('dan'), { plan: l.plan, slip: { task: 'KET-1', days: 2 } });
    if (result.kind !== 'plans') throw new Error('expected plans');
    const why = await problem('startRescue', l.as('dan'), { plan: l.plan, slip: { task: 'KET-1', days: 2 }, repair: result.repairs[0]!.id });
    expect(why.code).toBe('not-allowed');
    expect(why.text).not.toMatch(/SEC|merger/i);
  });

  it('answers the same way for a hidden plan as for one that does not exist', async () => {
    const l = await launch();
    l.jira.projects.get('KET')!.hiddenFrom.add('dan');
    const hidden = await problem('readPlan', l.as('dan'), { plan: l.plan });
    const absent = await problem('readPlan', l.as('dan'), { plan: 'nope' });
    expect(hidden).toEqual(absent);
  });

  it('hides a circle that runs through a place the person cannot see', async () => {
    const l = await withSecret();
    l.jira.links.push({ id: '78', blocker: 'KET-2', blocked: 'SEC-9' });
    const why = await problem('readPlan', l.as('dan'), { plan: l.plan });
    expect(why.text).toContain('circle');
    expect(why.text).not.toMatch(/SEC|KET/);
  });
});

describe('work that was finished long ago', () => {
  const old = (l: { jira: { get(key: string): object } }, key: string) => Object.assign(l.jira.get(key), { status: 'done', resolved: '2026-10-01', forgotten: true });
  const own = async (l: Awaited<ReturnType<typeof launch>>) => (await l.store.get<{ own: string[]; agreed: object }>(`plan:${l.plan}`))!;

  it('leaves the plan, so the list does not grow for ever', async () => {
    const l = await launch();
    old(l, 'KET-5');
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).toEqual(['KET-1', 'KET-2', 'KET-3', 'KET-4']);
    expect(Object.keys((await own(l)).agreed)).not.toContain('KET-5');
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.map((t) => t.id)).not.toContain('KET-5');
    // Somebody opens it again: Jira finds it, so it is back.
    Object.assign(l.jira.get('KET-5'), { status: 'todo', resolved: null, forgotten: false });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.map((t) => t.id)).toContain('KET-5');
  });

  it('stays while something still waits for it, but only as what it waits for', async () => {
    const l = await launch();
    old(l, 'KET-1');
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).not.toContain('KET-1');
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.find((t) => t.id === 'KET-1')).toMatchObject({ status: 'done' });
  });

  it('stays while people are being asked, and as long as the save can be undone', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    old(l, 'KET-5');
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).toContain('KET-5');
    Object.assign(l.jira.get('KET-5'), { status: 'todo', resolved: null, forgotten: false });
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    old(l, 'KET-5');
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).toContain('KET-5');
    l.clock.now = Date.parse(saved.record!.undoUntil!) + 1000;
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).not.toContain('KET-5');
  });

  it('stays when it was finished lately, when this person just can not see it, and when it is the goal', async () => {
    const l = await launch();
    Object.assign(l.jira.get('KET-5'), { status: 'done', resolved: '2026-12-20', forgotten: true });
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).toContain('KET-5');
    const mine = await ok('createPlan', l.as('boss'), { title: 'Mine', date: '2027-01-15', jql: 'labels = "x"', goalTask: 'KET-4' });
    const listed = async () => (await l.store.get<{ own: string[] }>(`plan:${mine.id}`))!.own;
    old(l, 'KET-4');
    await ok('readPlan', l.as('boss'), { plan: mine.id });
    expect(await listed()).toContain('KET-4');
    // For Dan it could be hidden and still belong to the plan. Somebody who sees it can tell.
    Object.assign(l.jira.get('KET-5'), { resolved: '2026-10-01', hiddenFrom: new Set(['dan']) });
    await ok('readPlan', l.as('dan'), { plan: l.plan });
    expect((await own(l)).own).toContain('KET-5');
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect((await own(l)).own).not.toContain('KET-5');
  });
});

describe('the person who asked', () => {
  const BO = { id: 'boss', name: 'Bo' };

  it('has a name in both reads, also without a task in the plan', async () => {
    const l = await launch();
    expect(await ok('readPlan', l.as('cara'), { plan: l.plan })).not.toHaveProperty('asker');
    const rescue = await asking(l);
    expect(rescue.startedBy).toBe('boss');
    const read = await ok('readPlan', l.as('cara'), { plan: l.plan });
    expect(read.asker).toEqual(BO);
    // Not one of the people a task can be given to.
    expect(read.plan.people.map((p) => p.id)).not.toContain('boss');
    expect((await ok('readTask', l.as('ben'), { task: 'KET-2' })).asker).toEqual(BO);
    // Bo sees it as well, and so does everybody after the save.
    const all = await allAgree(l, rescue);
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).asker).toEqual(BO);
    await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    expect((await ok('readPlan', l.as('cara'), { plan: l.plan })).asker).toEqual(BO);
  });

  it('is looked up only when the plan does not know the name', async () => {
    const l = await launch();
    const { result } = await ok('tryslip', l.as('anna'), { plan: l.plan, slip: { task: 'KET-1', days: 2 } });
    if (result.kind !== 'plans') throw new Error(result.kind);
    await ok('startRescue', l.as('anna'), { plan: l.plan, slip: { task: 'KET-1', days: 2 }, repair: result.repairs[0]!.id });
    const before = l.jira.log.length;
    expect((await ok('readPlan', l.as('cara'), { plan: l.plan })).asker).toEqual({ id: 'anna', name: 'Anna' });
    expect(l.jira.log.slice(before).some((r) => /\/(user|myself)/.test(r.path))).toBe(false);
  });

  it('is left out when Jira does not give the name, and the page still opens', async () => {
    const l = await launch();
    await asking(l);
    l.jira.people.delete('boss');
    expect(await ok('readPlan', l.as('cara'), { plan: l.plan })).not.toHaveProperty('asker');
    const task = await ok('readTask', l.as('ben'), { task: 'KET-2' });
    expect(task.question).not.toBeNull();
    expect(task).not.toHaveProperty('asker');
  });
});

describe('two people at the same time', () => {
  it('does not write an old picture over what a save just agreed or left behind', async () => {
    const l = await launch();
    const slow = l.as('dan');
    const { http } = slow.world;
    const key = `plan:${l.plan}`;
    const agreed = { start: '2027-01-04', end: '2027-01-08' };
    const owed = [{ task: 'KET-2', field: 'start', from: '2027-01-07', to: '2027-01-11' }];
    l.jira.task('KET-6', { assignee: 'dan', due: '2027-01-13' });
    let first = true;
    // While Dan's page is still reading Jira, somebody else's save finishes.
    slow.world = { ...slow.world, http: async (r) => { if (first) { first = false; const now = (await l.store.get<any>(key))!; await l.store.set(key, { ...now, agreed: { ...now.agreed, 'KET-1': agreed }, owed }); } return http(r); } };
    await ok('readPlan', slow, { plan: l.plan });
    const after = (await l.store.get<any>(key))!;
    expect(after.own).toContain('KET-6');
    expect(after.agreed['KET-1']).toEqual(agreed);
    expect(after.owed).toEqual(owed);
  });

  it("does not hide a project's start dates from everybody because one person can't see that field", async () => {
    const l = await launch();
    l.store.data.delete('fields');
    const blind = l.as('dan');
    const { http } = blind.world;
    blind.world = { ...blind.world, http: async (r) => { const reply = await http(r); return r.path.endsWith('/field') && r.as === 'user' ? { ...reply, body: reply.body.filter((f: { custom: boolean }) => !f.custom) } : reply; } };
    await ok('readPlan', blind, { plan: l.plan });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.find((t) => t.id === 'KET-2')!.start).toBe('2027-01-07');
  });
});

describe('when Jira has a bad day', () => {
  it('waits as long as Jira asks, then goes on', async () => {
    const l = await launch();
    l.jira.fail((r) => r.path.includes('bulkfetch'), { status: 429, retryAfter: '2' }, 2);
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(l.slept.filter((ms) => ms === 2000)).toHaveLength(2);
  });

  it('gives up before Forge would cut it off, with words for a person', async () => {
    const l = await launch();
    l.jira.fail(() => true, { status: 429, retryAfter: '60' }, 99);
    const why = await problem('readPlan', l.as('boss'), { plan: l.plan });
    expect(why).toMatchObject({ code: 'jira-down', text: expect.stringContaining('Wait a minute') });
    expect(l.slept).toEqual([]);
  });

  it('survives a short outage and reports a long one', async () => {
    const l = await launch();
    l.jira.fail((r) => r.path.includes('bulkfetch'), { status: 503 }, 1);
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    l.jira.fail(() => true, { status: 503 }, 99);
    expect((await problem('readPlan', l.as('boss'), { plan: l.plan })).code).toBe('jira-down');
  });
});

it('answers any made-up id like one that does not exist', async () => {
  const l = await launch();
  for (const id of ['Launch / January', 'x'.repeat(600), '', '../plan', 7, null, { a: 1 }]) {
    expect((await problem('readPlan', l.as('boss'), { plan: id as string })).code).toBe('not-found');
    expect((await problem('preview', l.as('boss'), { rescue: id as string })).code).toBe('not-found');
  }
});

it('never puts text from a task into a web address', async () => {
  const l = await launch();
  await problem('readTask', l.as('boss'), { task: 'KET-1/../../../myself?x=' });
  expect(l.jira.log.every((r) => !/\.\.|\s/.test(r.path))).toBe(true);
  expect(START).toMatch(/^customfield_/);
});
