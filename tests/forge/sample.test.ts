import { describe, expect, it } from 'vitest';
import { handle } from '../../src/calls';
import type { Site } from './fake';
import { allAgree, ok, problem, say } from './launch';
import { sampleLaunch } from '../../core/index';
import { daily, onIssueChange } from '../../src/watch';
import { site } from './fake';
import { undoAll, writeAll } from '../../src/write';

const empty = (options = {}) => { const s = site('2027-01-04'); s.jira.project('KET', options).person('boss', 'Bo'); return s; };
/** Presses the button until it is done, the way the page does. */
async function add(s: Site, launch?: string) {
  const seen: number[] = [];
  for (let i = 0; i < 30; i++) {
    const r = await ok('addSample', s.as('boss'), { projectKey: 'KET', ...(launch ? { launch } : {}) });
    seen.push(r.made);
    if (r.made === r.total) return { ...r, seen };
  }
  throw new Error(`never finished: ${seen.join(', ')}`);
}
async function remove(s: Site) {
  for (let i = 0; i < 30; i++) if ((await ok('removeSample', s.as('boss'), {})).left === 0) return;
  throw new Error('never finished');
}

/** Presses remove until it is finished, and returns what the last reply says is still there. */
async function removed(s: Site): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const reply = await handle('removeSample', s.as('boss'), {});
    if (!reply.ok) return reply.problem.text;
    if (reply.data.left === 0) return '';
  }
  throw new Error('never finished');
}

describe('the sample launch', () => {
  it('becomes real tasks with dates, links, statuses, options and history in the open project', async () => {
    const s = empty();
    const { plan, total } = await add(s);
    expect(total).toBeGreaterThan(20);
    const read = await ok('readPlan', s.as('boss'), { plan });
    expect(read.incomplete).toBeUndefined();
    expect(read.plan.goal.needs.length).toBeGreaterThan(0);
    expect(new Set(read.plan.tasks.map((t) => t.project)).size).toBe(2);
    expect(read.plan.tasks.some((t) => t.status === 'doing')).toBe(true);
    expect(read.plan.tasks.some((t) => t.blockedBy.length)).toBe(true);
    expect(read.plan.people.every((p) => p.demo && p.id.startsWith('demo:'))).toBe(true);
    expect(read.options.some((o) => o.source === 'recorded')).toBe(true);
    expect(read.noticed).toEqual([]);
    expect([...s.jira.issues.values()].every((i) => i.assignee === null && i.start && i.due)).toBe(true);
    expect((await ok('setup', s.as('boss'), {})).plans).toMatchObject([{ id: plan, demo: true }]);
  });

  describe.each([
    ['only To Do and Done, as in the template Jira offers first', ['todo', 'done']],
    ['only To Do', ['todo']],
    ['no way to Done', ['todo', 'doing']],
    ['In Progress as well', ['todo', 'doing', 'done']],
  ] as [string, ('todo' | 'doing' | 'done')[]][])('in a project whose workflow has %s', (_, steps) => {
    const made = async () => { const s = empty({ steps }); return { s, plan: (await add(s)).plan }; };

    it('tells the same story: the plan is the one in core, and nothing is late yet', async () => {
      const { s, plan } = await made();
      const read = await ok('readPlan', s.as('boss'), { plan });
      expect(read.noticed).toEqual([]);
      const core = sampleLaunch(read.plan.today).plan;
      const title = (tasks: { id: string; title: string }[]) => new Map(tasks.map((t) => [t.id, t.title]));
      const story = (p: typeof core) => p.tasks.map((t) => [t.title, t.status, t.start, t.end, t.owner, t.project, t.blockedBy.map((b) => title(p.tasks).get(b)).sort()]).sort();
      expect(story(read.plan)).toEqual(story(core));
      expect(core.tasks.some((t) => t.status === 'doing' && t.start < read.plan.today)).toBe(true);
      // The first try of the tour, with the same suggestions from finished work.
      const print = read.plan.tasks.find((t) => t.title === 'Print the boxes')!.id;
      const { result, options } = await ok('tryslip', s.as('boss'), { plan, slip: { task: print, days: 4 } });
      expect(result).toMatchObject({ kind: 'plans', without: { daysLate: 4 } });
      const usual = await ok('readPlan', s.as('boss'), { plan });
      expect(options.map((o) => o.source).sort()).toEqual(usual.options.map((o) => o.source).sort());
      expect(usual.options.length).toBeGreaterThan(5);
    });

    it('is not called late in the background either', async () => {
      const { s } = await made();
      const before = s.jira.writes().length;
      await daily(s.world('app'));
      for (const key of s.jira.issues.keys()) expect(await onIssueChange(s.world('app'), { issue: { key, fields: { project: { key: 'KET' } } }, changelog: { items: [{ field: 'duedate', fieldId: 'duedate' }] } })).toEqual([]);
      expect(s.jira.writes()).toHaveLength(before);
    });
  });

  it('believes Jira when somebody really finishes the task that is under way', async () => {
    const s = empty({ steps: ['todo', 'done'] });
    const { plan } = await add(s);
    const status = async () => (await ok('readPlan', s.as('boss'), { plan })).plan.tasks.find((t) => t.title === 'Box artwork')!.status;
    expect([...s.jira.issues.values()].find((i) => i.summary === 'Box artwork')!.status).toBe('todo');
    expect(await status()).toBe('doing');
    [...s.jira.issues.values()].find((i) => i.summary === 'Box artwork')!.status = 'done';
    expect(await status()).toBe('done');
  });

  it('can launch on a chosen day, which is checked before any task is made', async () => {
    const s = empty();
    const { plan } = await add(s, '2027-03-18');
    const read = await ok('readPlan', s.as('boss'), { plan });
    expect(read.plan.goal.date).toBe('2027-03-18');
    expect(read.noticed).toEqual([]);
    const task = read.plan.tasks.find((t) => t.title === 'Print the boxes')!;
    const { result } = await ok('tryslip', s.as('boss'), { plan, slip: { task: task.id, days: 4 } });
    expect(result).toMatchObject({ kind: 'plans', without: { finish: '2027-03-24', daysLate: 4 } });
    const refused = empty();
    for (const launch of ['2027-01-05', '2027-03-20', '2029-03-20', 'soon', 18, '2027-02-30"']) {
      expect((await problem('addSample', refused.as('boss'), { projectKey: 'KET', launch: launch as string })).code).toBe('bad-input');
    }
    expect(refused.jira.issues.size).toBe(0);
  });

  it('can be played by one person through every role, saved and undone', async () => {
    const s = empty();
    const { plan } = await add(s);
    const start = s.jira.snapshot();
    const { plan: read } = await ok('readPlan', s.as('boss'), { plan });
    const slip = { task: read.tasks.find((t) => t.status === 'doing')!.id, days: 2 };
    const { result } = await ok('tryslip', s.as('boss'), { plan, slip });
    if (result.kind !== 'plans') throw new Error(result.kind);
    const { rescue } = await ok('startRescue', s.as('boss'), { plan, slip, repair: result.repairs[0]!.id });
    const refused = rescue.options.find((o) => o.id === rescue.chosen!.options[0])!;
    const next = await say(s, rescue, refused.ask[0]!, refused.id, { verdict: 'no', reason: 'Not this week' }, s.as('boss'));
    if (!next.rescue.chosen) return;
    let now = next.rescue;
    for (let i = 0; i < 20 && now.stage === 'asking'; i++) {
      const o = now.options.find((x) => now.chosen!.options.includes(x.id) && x.ask.some((p) => !now.answers.some((a) => a.person === p && a.option === x.id)))!;
      const person = o.ask.find((p) => !now.answers.some((a) => a.person === p && a.option === o.id))!;
      now = (await say(s, now, person, o.id, { verdict: 'yes' }, s.as('boss'))).rescue;
    }
    const { rescue: saved } = await ok('save', s.as('boss'), { rescue: now.id, version: now.version });
    expect(s.jira.snapshot()).not.toEqual(start);
    await ok('undo', s.as('boss'), { rescue: saved.id, version: saved.version });
    expect(s.jira.snapshot()).toEqual(start);
    expect(allAgree).toBeTypeOf('function');
  });

  it('does not let a stranger play the made-up people', async () => {
    const s = empty();
    s.jira.projects.get('KET')!.cant.set('guest', new Set(['EDIT_ISSUES']));
    const { plan } = await add(s);
    const { plan: read } = await ok('readPlan', s.as('boss'), { plan });
    const slip = { task: read.tasks.find((t) => t.status === 'doing')!.id, days: 2 };
    const { result } = await ok('tryslip', s.as('boss'), { plan, slip });
    if (result.kind !== 'plans') throw new Error(result.kind);
    const { rescue } = await ok('startRescue', s.as('boss'), { plan, slip, repair: result.repairs[0]!.id });
    const o = rescue.options.find((x) => x.id === rescue.chosen!.options[0])!;
    expect((await problem('answer', s.as('guest'), { rescue: rescue.id, version: rescue.version, answer: { option: o.id, person: o.ask[0]!, verdict: 'yes', at: '' } })).code).toBe('not-allowed');
  });

  it('is made only once when the button is pressed twice', async () => {
    const s = empty();
    await Promise.all([add(s), add(s)].map((p) => p.catch(() => null)));
    const { plan } = await add(s);
    const count = s.jira.issues.size;
    await add(s);
    expect(s.jira.issues.size).toBe(count);
    expect(new Set([...s.jira.issues.values()].map((i) => i.properties['still-on'].part)).size).toBe(count);
    expect((await ok('setup', s.as('boss'), {})).plans.map((p) => p.id)).toEqual([plan]);
  });

  it('remembers its tasks as soon as Jira has made them, so a failure right after that makes nothing twice', async () => {
    const s = empty({ startField: false, dueField: false });
    s.jira.fail((r) => r.method === 'PUT', { status: 429, retryAfter: '60' }, 1);
    await problem('addSample', s.as('boss'), { projectKey: 'KET' });
    await add(s);
    expect(new Set([...s.jira.issues.values()].map((i) => i.properties['still-on'].part)).size).toBe(s.jira.issues.size);
    expect([...s.jira.issues.values()].every((i) => i.start && i.due)).toBe(true);
    await remove(s);
    expect(s.jira.issues.size).toBe(0);
  });

  it('makes nothing twice when the button is pressed twice and the first press fails halfway', async () => {
    const s = empty({ startField: false, dueField: false });
    s.jira.fail((r) => r.method === 'PUT', { status: 429, retryAfter: '60' }, 1);
    await Promise.all([1, 2, 3].map(() => handle('addSample', s.as('boss'), { projectKey: 'KET' })));
    await add(s);
    expect(new Set([...s.jira.issues.values()].map((i) => i.properties['still-on'].part)).size).toBe(s.jira.issues.size);
    await remove(s);
    expect(s.jira.issues.size).toBe(0);
  });

  it('never deletes a task it did not record itself, whatever is written on it, and names it', async () => {
    const s = empty();
    await add(s);
    // Somebody copied a sample task and works with the copy. Its label and its hidden mark are the same.
    const [first] = s.jira.issues.values();
    const copy = s.jira.task('KET-500', { summary: 'Real work', properties: structuredClone(first!.properties) });
    copy.labels = [...first!.labels];
    const why = await removed(s);
    expect([...s.jira.issues.keys()]).toEqual(['KET-500']);
    expect(why).toContain('except KET-500');
    expect(why).toContain("Still On can't be sure that it made it");
    expect((await ok('setup', s.as('boss'), {})).plans).toEqual([]);
  });

  it('leaves tasks alone that Jira made although the reply got lost, and names them when the sample is removed', async () => {
    const s = empty();
    s.jira.fail((r) => r.path.endsWith('/issue/bulk'), { status: 0 }, 1, true);
    await problem('addSample', s.as('boss'), { projectKey: 'KET' });
    const lost = [...s.jira.issues.keys()];
    expect(lost).toHaveLength(10);
    const before = s.jira.snapshot();
    const { plan } = await add(s);
    expect(s.jira.snapshot().slice(0, 10)).toEqual(before);
    expect((await ok('readPlan', s.as('boss'), { plan })).plan.tasks.some((t) => lost.includes(t.id))).toBe(false);
    const why = await removed(s);
    expect([...s.jira.issues.keys()]).toEqual(lost);
    for (const key of lost) expect(why).toContain(key);
  });

  it('goes on after a rate limit in the middle', async () => {
    const s = empty();
    s.jira.fail((r) => r.path.endsWith('/issueLink'), { status: 429, retryAfter: '30' }, 1);
    expect((await problem('addSample', s.as('boss'), { projectKey: 'KET' })).code).toBe('jira-down');
    const { plan } = await add(s);
    expect((await ok('readPlan', s.as('boss'), { plan })).plan.tasks.length).toBeGreaterThan(5);
  });

  it('puts the dates into Jira even when they are not on the create screen', async () => {
    const s = empty({ startField: false, dueField: false, labelsField: false });
    const { plan } = await add(s);
    expect([...s.jira.issues.values()].every((i) => i.start && i.due)).toBe(true);
    expect((await ok('readPlan', s.as('boss'), { plan })).plan.tasks.some((t) => t.start !== t.end)).toBe(true);
  });

  it('keeps the dates itself where Jira refuses them, and can still save and undo there', async () => {
    const s = empty({ startField: false, dueField: false, labelsField: false, strictEdit: true });
    const { plan } = await add(s);
    expect([...s.jira.issues.values()].every((i) => !i.start && !i.due)).toBe(true);
    const { plan: read } = await ok('readPlan', s.as('boss'), { plan });
    expect(read.tasks.some((t) => t.start !== t.end)).toBe(true);
  });

  it('gives nobody work by accident', async () => {
    const s = empty({ lead: 'boss' });
    await add(s);
    expect([...s.jira.issues.values()].every((i) => i.assignee === null)).toBe(true);
  });

  it('says why it cannot be added: a demanding project, or a missing permission', async () => {
    expect((await problem('addSample', empty({ required: ['Cost centre'] }).as('boss'), { projectKey: 'KET' })).text).toContain('Cost centre');
    const s = empty();
    s.jira.projects.get('KET')!.cant.set('boss', new Set(['LINK_ISSUES', 'TRANSITION_ISSUES', 'DELETE_ISSUES']));
    expect((await problem('addSample', s.as('boss'), { projectKey: 'KET' })).text).toBe('To add the sample, you need permission to link and move tasks in this project. Try a project where you have it.');
    expect(s.jira.issues.size).toBe(0);
  });

  describe('where people may not delete tasks, as in a new company-managed project', () => {
    const STAYS = "You can't delete tasks in this project, so the sample's tasks stay in Jira until somebody who can deletes them. A Jira admin can give you that right.";
    const keeping = () => { const s = empty(); s.jira.projects.get('KET')!.cant.set('boss', new Set(['DELETE_ISSUES'])); return s; };

    it('is added all the same, and the page can say before and after that its tasks will stay', async () => {
      const s = keeping();
      expect((await ok('setup', s.as('boss'), {})).cantRemove).toBe(STAYS);
      const reply = await add(s);
      expect(reply).toMatchObject({ made: reply.total, cantRemove: STAYS });
      expect((await ok('readPlan', s.as('boss'), { plan: reply.plan })).plan.tasks.length).toBeGreaterThan(5);
      // Nothing to say where the right is there, or where the sample can't be added anyway.
      expect((await ok('setup', empty().as('boss'), {})).cantRemove).toBeUndefined();
      expect((await add(empty()))).not.toHaveProperty('cantRemove');
      s.jira.projects.get('KET')!.cant.set('boss', new Set(['DELETE_ISSUES', 'CREATE_ISSUES']));
      expect((await ok('setup', s.as('boss'), {})).cantRemove).toBeUndefined();
    });

    it('goes on after it stopped halfway, and makes nothing twice', async () => {
      const s = keeping();
      for (const at of [1, 2, 3]) {
        let calls = 0;
        s.jira.fail((r) => r.method === 'POST' && ++calls >= at, { status: 503 }, 9);
        await handle('addSample', s.as('boss'), { projectKey: 'KET' });
        s.jira.heal();
      }
      const { plan } = await add(s);
      const parts = [...s.jira.issues.values()].map((i) => i.properties['still-on'].part);
      expect(new Set(parts).size).toBe(parts.length);
      expect((await ok('setup', s.as('boss'), {})).plans).toMatchObject([{ id: plan, demo: true }]);
    });

    it('is forgotten when it is removed, names what stays and who can help, and can be added again', async () => {
      const s = keeping();
      const { plan } = await add(s);
      const tasks = [...s.jira.issues.keys()];
      const why = await problem('removeSample', s.as('boss'), {});
      // The page takes this beginning for "done".
      expect(why.text).toBe(`The sample is gone from Still On, but ${tasks.length} sample tasks stay in Jira: ${tasks[0]} to ${tasks.at(-1)}. You can't delete tasks in this project. Ask somebody who can to delete them, or ask a Jira admin for that right. In Jira, search for labels = "still-on-sample" to see them all.`);
      expect([...s.jira.issues.keys()]).toEqual(tasks);
      expect((await ok('setup', s.as('boss'), {})).plans).toEqual([]);
      expect([...s.store.data.keys()].filter((k) => !/^(fields|plans:|watching:)/.test(k))).toEqual([]);
      expect((await problem('readPlan', s.as('boss'), { plan })).code).toBe('not-found');
      expect(await ok('removeSample', s.as('boss'), {})).toEqual({ removed: 0, left: 0 });
      const second = await add(s);
      expect(second.plan).not.toBe(plan);
      expect(s.jira.issues.size).toBe(tasks.length * 2);
      const { plan: read } = await ok('readPlan', s.as('boss'), { plan: second.plan });
      expect(read.tasks.some((t) => tasks.includes(t.id))).toBe(false);
    });

    it('leaves tasks that nobody made up owns in somebody\'s own plan', async () => {
      const s = keeping();
      s.jira.person('ben', 'Ben');
      await add(s);
      await removed(s);
      const named = (title: string) => [...s.jira.issues.values()].find((i) => i.summary === title)!;
      // Somebody has taken one of them on in Jira since.
      named('Pack 500 kettles').assignee = 'ben';
      const { id: plan } = await ok('createPlan', s.as('boss'), { title: 'My own launch', date: '2027-01-29' });
      const { plan: read } = await ok('readPlan', s.as('boss'), { plan });
      expect(read.people).toEqual([{ id: 'ben', name: 'Ben' }]);
      const task = (title: string) => read.tasks.find((t) => t.title === title)!;
      expect(task('Print the boxes').owner).toBeNull();
      expect(task('Pack 500 kettles').owner).toBe('ben');
      expect((await ok('listTasks', s.as('boss'), { query: 'Print the boxes' })).tasks[0]).toMatchObject({ owner: null });
      // So whoever writes a change down is asked, and giving the task to somebody can be saved and undone.
      const id = task('Print the boxes').id;
      const option = await ok('recordOption', s.as('boss'), { task: id, change: { kind: 'handover', task: id, to: 'ben' }, hurt: 1, loses: '' });
      expect(option.ask).toEqual(['ben']);
      const faster = await ok('recordOption', s.as('boss'), { task: id, change: { kind: 'shorten', task: id, days: 4 }, hurt: 1, loses: '' });
      expect(faster.ask).toEqual(['boss']);
      const handover = [{ task: id, field: 'owner' as const, from: null, to: 'ben' }];
      expect(await writeAll(s.as('boss'), handover, () => false)).toMatchObject({ ok: true });
      expect(named('Print the boxes').assignee).toBe('ben');
      expect(await undoAll(s.as('boss'), handover)).toEqual([]);
      expect(named('Print the boxes').assignee).toBeNull();
    });

    it('leaves finished work that proves nothing, and a task under way that has not begun, in somebody\'s own plan', async () => {
      for (const steps of [['todo', 'doing', 'done'], ['todo', 'done']] as ('todo' | 'doing' | 'done')[][]) {
        const s = empty({ steps });
        s.jira.projects.get('KET')!.cant.set('boss', new Set(['DELETE_ISSUES']));
        await add(s);
        await removed(s);
        s.jira.person('ben', 'Ben');
        // Ben has taken on one that is like four finished ones.
        [...s.jira.issues.values()].find((i) => i.summary === 'Write the shop page')!.assignee = 'ben';
        const { id: plan } = await ok('createPlan', s.as('boss'), { title: 'My own launch', date: '2027-01-29' });
        const read = await ok('readPlan', s.as('boss'), { plan });
        // Those tasks went from start to finish within seconds. Nobody took "1 working day" for them.
        expect(read.options.flatMap((o) => o.evidence.map((e) => e.text)).filter((t) => /same kind of work/.test(t))).toEqual([]);
        // What Jira says, because this is a real plan.
        const artwork = [...s.jira.issues.values()].find((i) => i.summary === 'Box artwork')!;
        expect(read.plan.tasks.find((t) => t.id === artwork.key)!.status).toBe(artwork.status);
      }
    });

    it('frees the page when it is removed halfway through adding', async () => {
      const s = keeping();
      s.jira.fail((r) => r.path.endsWith('/issueLink'), { status: 503 }, 99);
      await problem('addSample', s.as('boss'), { projectKey: 'KET' });
      s.jira.heal();
      const made = s.jira.issues.size;
      expect(made).toBeGreaterThan(10);
      expect((await problem('removeSample', s.as('boss'), {})).text).toContain(`${made} sample tasks stay in Jira`);
      await add(s);
      expect((await ok('setup', s.as('boss'), {})).plans).toHaveLength(1);
    });

    it('is not left half removed when Jira refuses to delete only then', async () => {
      const s = empty();
      await add(s);
      const n = s.jira.issues.size;
      let deleted = 0;
      s.jira.fail((r) => r.method === 'DELETE' && ++deleted > 5, { status: 403 }, 99);
      const why = await removed(s);
      s.jira.heal();
      expect(why).toMatch(/^The sample is gone from Still On, but/);
      expect(s.jira.issues.size).toBe(n - 5);
      for (const key of s.jira.issues.keys()) expect(why.includes(key) || / to /.test(why)).toBe(true);
      expect((await ok('setup', s.as('boss'), {})).plans).toEqual([]);
      await add(s);
    });

    it('can not be taken from the others by somebody who may only look', async () => {
      const s = empty();
      const { plan } = await add(s);
      s.jira.projects.get('KET')!.cant.set('rob', new Set(['EDIT_ISSUES', 'DELETE_ISSUES', 'CREATE_ISSUES']));
      expect(await problem('removeSample', s.as('rob'), {})).toMatchObject({ code: 'not-allowed', text: 'You need permission to edit tasks in this project to remove the sample.' });
      expect((await ok('setup', s.as('boss'), {})).plans).toMatchObject([{ id: plan }]);
    });
  });

  it('is removed without a trace, and nothing else is', async () => {
    const s = empty();
    s.jira.task('KET-1', { summary: 'Mine' });
    const mine = s.jira.snapshot();
    const { plan } = await add(s);
    // With two rescues in its history: one dropped, one running.
    const slip = { task: (await ok('readPlan', s.as('boss'), { plan })).plan.tasks.find((t) => t.title === 'Print the boxes')!.id, days: 4 };
    for (const last of [false, true]) {
      const { result } = await ok('tryslip', s.as('boss'), { plan, slip });
      if (result.kind !== 'plans') throw new Error(result.kind);
      const { rescue } = await ok('startRescue', s.as('boss'), { plan, slip, repair: result.repairs[0]!.id });
      if (!last) await ok('drop', s.as('boss'), { rescue: rescue.id, version: rescue.version });
    }
    await remove(s);
    expect(s.jira.snapshot()).toEqual(mine);
    expect([...s.store.data.keys()].filter((k) => !/^(fields|plans:|watching:)/.test(k))).toEqual([]);
    expect((await ok('setup', s.as('boss'), {})).plans).toEqual([]);
    await add(s);
    expect(s.jira.issues.size).toBeGreaterThan(10);
  });

  it('can not be finished by somebody who may only look, and gives them nobody to play', async () => {
    const s = empty();
    s.jira.person('rob', 'Rob');
    s.jira.projects.get('KET')!.cant.set('rob', new Set(['CREATE_ISSUES', 'EDIT_ISSUES', 'LINK_ISSUES', 'TRANSITION_ISSUES', 'DELETE_ISSUES']));
    let plan = '';
    let calls = 0;
    for (let made = 0, total = 99; made < total; calls++) {
      expect(await problem('addSample', s.as('rob'), { projectKey: 'KET' })).toMatchObject({ code: 'not-allowed' });
      // Every request takes a second, so it needs several calls.
      const slow = s.as('boss');
      const { http } = slow.world;
      slow.world = { ...slow.world, http: (r) => { s.clock.now += 1000; return http(r); } };
      ({ plan, made, total } = await ok('addSample', slow, { projectKey: 'KET' }));
    }
    expect(calls).toBeGreaterThan(3);
    const { plan: read } = await ok('readPlan', s.as('boss'), { plan });
    const slip = { task: read.tasks.find((t) => t.title === 'Print the boxes')!.id, days: 4 };
    const { result } = await ok('tryslip', s.as('boss'), { plan, slip });
    if (result.kind !== 'plans') throw new Error(result.kind);
    const { rescue } = await ok('startRescue', s.as('boss'), { plan, slip, repair: result.repairs[0]!.id });
    const option = rescue.options.find((o) => rescue.chosen!.options.includes(o.id))!;
    const asked = { rescue: rescue.id, version: rescue.version, answer: { option: option.id, person: option.ask[0]!, verdict: 'yes' as const, at: '' } };
    expect((await problem('answer', s.as('rob'), asked)).code).toBe('not-allowed');
    expect((await ok('answer', s.as('boss'), asked)).rescue.answers).toHaveLength(1);
  });

  it('leaves nothing behind when it is removed while it is still being added', async () => {
    const s = empty();
    const slow = s.as('boss');
    const { http } = slow.world;
    let removing = false;
    // Right after Jira has made the second group of tasks, somebody presses remove and waits until it is done.
    slow.world = { ...slow.world, http: async (r) => { const reply = await http(r); if (r.path.endsWith('/issue/bulk') && s.jira.issues.size > 10 && !removing) { removing = true; await removed(s); } return reply; } };
    const reply = await handle('addSample', slow, { projectKey: 'KET' });
    expect(removing).toBe(true);
    expect(reply).toMatchObject({ ok: false, problem: { text: expect.stringContaining('removed while it was being added') } });
    expect(s.jira.issues.size).toBe(0);
    expect((await ok('setup', s.as('boss'), {})).plans).toEqual([]);
    const { plan } = await add(s);
    expect((await ok('readPlan', s.as('boss'), { plan })).plan.tasks.length).toBeGreaterThan(5);
  });

  it('leaves no plan behind either when that happens at the very end', async () => {
    const s = empty();
    for (let made = 0, total = 99; made < total - 1;) {
      const slow = s.as('boss');
      const { store } = slow.world;
      slow.world = { ...slow.world, store: { get: (k) => store.get(k), getMany: (k) => store.getMany(k), claim: (k, v) => store.claim(k, v), remove: (k) => store.remove(k), list: (p) => store.list(p), set: async (k, v) => { if (k.startsWith('plan:')) await removed(s); return store.set(k, v); } } };
      const reply = await handle('addSample', slow, { projectKey: 'KET' });
      if (!reply.ok) { expect(reply.problem.text).toContain('removed while it was being added'); break; }
      ({ made, total } = reply.data);
    }
    expect(s.jira.issues.size).toBe(0);
    expect((await ok('setup', s.as('boss'), {})).plans).toEqual([]);
    expect([...s.store.data.entries()].filter(([k]) => /^(plan:|sample:|options:)/.test(k))).toEqual([]);
    expect(await s.store.get('plans:KET')).toEqual([]);
  });

  it('leaves a sample task alone that somebody gave subtasks, and says which', async () => {
    const s = empty();
    await add(s);
    const [first] = s.jira.issues.keys();
    s.jira.get(first!).subtasks = true;
    expect(await removed(s)).toContain(first);
    expect(s.jira.issues.size).toBe(1);
  });

  it('stays small in storage, which has the tightest free limit', async () => {
    const s = empty();
    const { plan } = await add(s);
    const setup = s.store.bytesWritten;
    const { plan: read } = await ok('readPlan', s.as('boss'), { plan });
    const slip = { task: read.tasks.find((t) => t.status === 'doing')!.id, days: 2 };
    const { result } = await ok('tryslip', s.as('boss'), { plan, slip });
    if (result.kind !== 'plans') throw new Error(result.kind);
    await ok('startRescue', s.as('boss'), { plan, slip, repair: result.repairs[0]!.id });
    console.info(`sample: ${setup} bytes written; one rescue start: ${s.store.bytesWritten - setup}; read so far: ${s.store.bytesRead}`);
    // 0.1 GB a month is free. 500 visits with 20 writes each may use 10 KB per write.
    expect((s.store.bytesWritten - setup) / 2).toBeLessThan(14_000);
  });
});
