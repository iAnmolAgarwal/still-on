import { describe, expect, it } from 'vitest';
import { handle } from '../../src/calls';
import { allAgree, asking, launch, ok, problem, say, type Launch } from './launch';
import { fetchTasks } from '../../src/jira';
import { checkPermissions, putBack, undoAll, writeAll } from '../../src/write';
import { START, type Site } from './fake';

const isPut = (key?: string) => (r: { method: string; path: string }) => r.method === 'PUT' && (!key || r.path.endsWith(key));
/** A Confluence space that belongs to the project. */
const withSpace = ({ jira }: Site) => { jira.spaces.push({ id: '56', key: 'KET' }); };
const agreed = async (before?: (s: Site) => void) => {
  const l = await launch(before);
  const start = l.jira.snapshot();
  const rescue = await allAgree(l, await asking(l));
  return { l, rescue, start, asked: { rescue: rescue.id, version: rescue.version } };
};
/** The launch is two days late, and Ben and Cara agree on one day each: four tasks change. */
const agreedOnMore = async (before?: (s: Site) => void) => {
  const l = await launch(before);
  const start = l.jira.snapshot();
  const { rescue: offered } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'counter', offer: { change: { kind: 'shorten', task: 'KET-2', days: 1 }, hurt: 1, loses: 'A late shift', onlyWith: [l.options.pack.id] } });
  const rescue = await allAgree(l, offered);
  return { l, rescue, start, asked: { rescue: rescue.id, version: rescue.version } };
};

describe('saving', () => {
  it('writes the agreed dates, says on each changed task who agreed, and records the decision', async () => {
    const { l, asked } = await agreed(withSpace);
    const { rescue, edits, note } = await ok('save', l.as('boss'), asked);
    expect(rescue.stage).toBe('saved');
    expect(l.jira.get('KET-1')).toMatchObject({ start: '2027-01-04', due: '2027-01-08' });
    expect(l.jira.get('KET-2')).toMatchObject({ start: '2027-01-11', due: '2027-01-12' });
    expect(l.jira.get('KET-3')).toMatchObject({ start: '2027-01-13', due: '2027-01-14' });
    expect(edits.map((e) => `${e.task} ${e.field}`)).toEqual(['KET-1 end', 'KET-2 start']);
    expect(l.jira.comments('KET-2').at(-1)).toContain('Ben said yes to this change.');
    expect(l.jira.comments('KET-1').at(-1)).toContain('Due date: 6 January 2027 → 8 January 2027');
    expect(l.jira.comments('KET-3')).toHaveLength(0);
    expect(l.jira.pages).toMatchObject([{ spaceId: '56' }]);
    expect(rescue.record!.pageUrl).toBe('https://x.test/wiki/spaces/KET/pages/9');
    expect(note).toBeUndefined();
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toEqual([]);
  });

  it('does not save before everybody has agreed', async () => {
    const l = await launch();
    const rescue = await asking(l);
    expect((await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version })).text).toBe('You can\'t save yet, because you\'re still waiting for Ben.');
  });

  it.each([
    ['there is only a space of somebody else', (l: Site) => { l.jira.spaces.push({ id: '1', key: 'ALL' }); }],
    ['there is no Confluence', (l: Site) => { l.jira.confluence = false; }],
    ['Confluence does not even answer', (l: Site) => { l.jira.fail((r) => r.product === 'confluence', { status: 503 }, 99); }],
  ])('writes no page and says nothing about one when %s, because nobody expects it', async (_, given) => {
    const { l, asked } = await agreed();
    given(l);
    // Saving twice, because the second time only fills gaps.
    for (let i = 0; i < 2; i++) {
      const reply = await ok('save', l.as('boss'), asked);
      expect(reply.rescue.stage).toBe('saved');
      expect(reply.note).toBeUndefined();
      expect(reply.rescue.record!.pageUrl).toBeUndefined();
      expect(reply.rescue.log.map((e) => e.text).join('\n')).not.toMatch(/Confluence|page/);
      expect(reply.rescue.log.at(-1)!.text).toMatch(/^Saved /);
    }
    expect(l.jira.pages).toEqual([]);
  });

  it.each([
    [403, "There is no page in Confluence, because you can't add pages to the space with this project's key, KET. You can read the whole history in Still On."],
    [400, 'There is no page in Confluence, because Confluence refused to add one. You can read the whole history in Still On.'],
    [503, "Confluence didn't answer, so no page was written there. Save again to try once more; nothing in Jira is written twice."],
  ])('says why when the project has a space and the page can not be written: %i', async (status, text) => {
    const { l, asked } = await agreed(withSpace);
    l.jira.fail((r) => r.product === 'confluence' && r.method === 'POST', { status }, 99);
    const { rescue, note } = await ok('save', l.as('boss'), asked);
    expect(note).toBe(text);
    expect(rescue.log.at(-1)!.text).toBe(text);
    // Once in the history, however often somebody tries. When it works, the link is there and the note is gone.
    expect((await ok('save', l.as('boss'), asked)).rescue.log.filter((e) => e.text === text)).toHaveLength(1);
    l.jira.heal();
    const again = await ok('save', l.as('boss'), asked);
    expect(again.note).toBeUndefined();
    expect(again.rescue.record!.pageUrl).toBeTruthy();
  });

  it("writes no page about another project's tasks, because readers of this project's space may not be allowed to see them", async () => {
    const l = await launch((s) => { withSpace(s); s.jira.project('FAIR', { name: 'Trade show' }); s.jira.task('FAIR-1', { summary: 'Print banners', assignee: 'ben', start: '2027-01-13', due: '2027-01-14' }); s.jira.task('FAIR-2', { summary: 'Book the stand', assignee: 'ben', start: '2027-01-21', due: '2027-01-22' }); });
    const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'x' });
    const all = await allAgree(l, rescue);
    const { edits, note } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    expect(edits.some((e) => e.task === 'FAIR-1')).toBe(true);
    expect(l.jira.pages).toEqual([]);
    expect(note).toContain('also changes work in another project');
  });

  describe('the page and the comments', () => {
    const withPage = async () => {
      const a = await agreed(({ jira }) => { jira.spaces.push({ id: '56', key: 'KET' }); });
      const caller = a.l.as('boss');
      return { ...a, caller, http: caller.world.http };
    };
    const isComment = (r: { method: string; path: string }) => r.method === 'POST' && r.path.endsWith('/comment');

    it('are written at the same time', async () => {
      const { asked, caller, http } = await withPage();
      const open = new Set<string>();
      let together = false;
      caller.world = { ...caller.world, http: async (r) => {
        const name = r.product === 'confluence' ? 'page' : isComment(r) ? 'comment' : '';
        if (!name) return http(r);
        open.add(name);
        await new Promise((done) => setTimeout(done, 1));
        together ||= open.size === 2;
        const reply = await http(r);
        open.delete(name);
        return reply;
      } };
      await ok('save', caller, asked);
      expect(together).toBe(true);
    });

    it('do not hide each other when the page breaks in a way nobody thought of', async () => {
      const { l, asked, caller, http } = await withPage();
      caller.world = { ...caller.world, http: async (r) => { if (r.product === 'confluence' && r.method === 'POST') throw new TypeError('no such thing'); return http(r); } };
      const reply = await ok('save', caller, asked);
      expect(reply).toMatchObject({ rescue: { stage: 'saved' }, note: expect.stringContaining('no page was written') });
      const comments = () => l.jira.comments('KET-1').length;
      const n = comments();
      expect(n).toBeGreaterThan(0);
      // Saving again writes the page that is missing, and no comment twice.
      expect((await ok('save', l.as('boss'), asked)).rescue.record!.pageUrl).toBeTruthy();
      expect(comments()).toBe(n);
    });

    it('do not hide each other when Jira takes no comments', async () => {
      const { l, asked, caller, http } = await withPage();
      caller.world = { ...caller.world, http: async (r) => (isComment(r) ? { status: 400, body: {}, retryAfter: null } : http(r)) };
      const { rescue } = await ok('save', caller, asked);
      expect(rescue.record!.pageUrl).toBeTruthy();
      expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!.log.map((e) => e.text).join()).toContain("Jira didn't take the comment on KET-1");
    });
  });

  it('refuses before the first write when a permission is missing, and names the tasks', async () => {
    const { l, asked, start } = await agreed(({ jira }) => { jira.projects.get('KET')!.cant.set('boss', new Set(['SCHEDULE_ISSUES'])); });
    const why = await problem('save', l.as('boss'), asked);
    expect(why).toMatchObject({ code: 'not-allowed', text: expect.stringContaining('change the due date of KET-1') });
    expect(l.jira.snapshot()).toEqual(start);
    expect(l.jira.writes().filter((w) => w.method === 'PUT')).toEqual([]);
  });

  it('removes a "blocks" link, changes an owner and marks a skipped task, and undo brings all of it back', async () => {
    const l = await launch();
    const start = l.jira.snapshot();
    const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'x' });
    const all = await allAgree(l, rescue);
    const { rescue: saved, edits } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    expect(edits).toContainEqual({ task: 'KET-3', field: 'link', from: 'KET-2', to: null });
    expect(l.jira.blockers('KET-3')).toEqual([]);
    expect((await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version })).conflicts).toEqual([]);
    expect(l.jira.snapshot()).toEqual(start);
  });
});

describe('a save that fails halfway', () => {
  it.each([1, 2])('puts back what it had written when write number %i of the last ones fails', async (nth) => {
    const { l, asked, start } = await agreedOnMore();
    let n = 0;
    l.jira.fail((r) => isPut()(r) && ++n >= nth, { status: 400, body: { errors: { duedate: 'A rule in this project forbids it.' } } }, 1);
    const why = await problem('save', l.as('boss'), asked);
    expect(why.text).toContain('A rule in this project forbids it.');
    expect(why.text).toContain('Still On has put back everything it had already changed.');
    expect(l.jira.snapshot()).toEqual(start);
    expect(l.jira.comments('KET-1')).toEqual([]);
    const { rescue } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(rescue!.stage).toBe('agreed');
    const again = await ok('save', l.as('boss'), { rescue: rescue!.id, version: rescue!.version });
    expect(again.rescue.stage).toBe('saved');
  });

  it('notices a write that Jira did although the reply was lost, and does not count it as a failure', async () => {
    const { l, asked } = await agreed();
    l.jira.fail(isPut('KET-2'), { status: 0 }, 1, true);
    expect((await ok('save', l.as('boss'), asked)).rescue.stage).toBe('saved');
    expect(l.jira.get('KET-2').start).toBe('2027-01-11');
  });

  /** The first write works, every later one fails, putting back included. Returns the task that is left changed. */
  const leftBehind = async () => {
    const { l, asked, start } = await agreedOnMore();
    let first = '';
    l.jira.fail((r) => { if (!isPut()(r)) return false; if (!first) { first = r.path.split('/').at(-1)!; return false; } return true; }, { status: 500 }, 99);
    const why = await problem('save', l.as('boss'), asked);
    l.jira.heal();
    expect('left' in why && [...new Set(why.left!.map((e) => e.task))]).toEqual([first]);
    expect(why.text).toContain(`couldn't put everything back. Please check: ${first}`);
    expect(l.jira.snapshot()).not.toEqual(start);
    return { l, start, first, rescue: (await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue! };
  };

  it('finishes the job on the next save without blaming anybody or asking again, and undo reaches the first state', async () => {
    const { l, start, rescue } = await leftBehind();
    expect(rescue).toMatchObject({ stage: 'agreed' });
    expect(rescue.log.at(-1)!.text).toContain('Please check');
    const read = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(read.noticed).toEqual([]);
    expect((await ok('preview', l.as('boss'), { rescue: rescue.id })).conflicts).toEqual([]);
    const { rescue: saved, edits } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(saved.answers).toEqual(rescue.answers);
    expect(edits.length).toBeGreaterThan(2);
    expect((await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version })).conflicts).toEqual([]);
    expect(l.jira.snapshot()).toEqual(start);
  });

  it('still respects a person who edited the leftover task in between', async () => {
    const { l, first, rescue } = await leftBehind();
    const theirs = '2027-01-29';
    l.jira.get(first).due = theirs;
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(why).toMatchObject({ code: 'conflict', conflicts: [{ task: first, field: 'end', now: theirs }] });
    expect(l.jira.get(first).due).toBe(theirs);
  });

  it('does not claim that nothing changed when a rescue with a leftover is dropped, and cleans up first', async () => {
    const { l, start, rescue } = await leftBehind();
    l.jira.fail(isPut(), { status: 500 }, 99);
    const why = await problem('drop', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(why.text).toContain('Please check');
    l.jira.heal();
    expect((await ok('drop', l.as('boss'), { rescue: rescue.id, version: rescue.version })).stage).toBe('dropped');
    expect(l.jira.snapshot()).toEqual(start);
  });

  it('refuses when somebody changes a task between the check and the write, and touches nothing', async () => {
    const { l, asked } = await agreed();
    // Right before the last read, which is the one the writer does itself.
    let reads = 0;
    const before = l.jira.log.length;
    l.jira.before((r) => r.path.includes('permissions/check') && l.jira.log.length > before && ++reads === 1, () => { l.jira.get('KET-2').start = '2027-01-08'; });
    const why = await problem('save', l.as('boss'), asked);
    expect(why).toMatchObject({ code: 'conflict', conflicts: [{ task: 'KET-2', field: 'start', now: '2027-01-08' }] });
    expect(l.jira.get('KET-1').due).toBe('2027-01-06');
    expect(l.jira.get('KET-2').start).toBe('2027-01-08');
  });

  it('continues a save whose function was killed in the middle', async () => {
    const { l, asked, start } = await agreedOnMore();
    const killed = l.as('boss');
    let writes = 0;
    const http = killed.world.http;
    killed.world = { ...killed.world, http: (r) => (r.method === 'PUT' && ++writes > 1 ? new Promise(() => {}) : http(r)) };
    void handle('save', killed, asked);
    await new Promise((done) => setTimeout(done, 20));
    expect(l.jira.snapshot()).not.toEqual(start);
    expect((await problem('save', l.as('boss'), asked)).text).toContain('being saved right now');
    const open = (await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!;
    expect((await problem('answer', l.as('ben'), { rescue: open.id, version: open.version, answer: { option: open.answers[0]!.option, person: 'ben', verdict: 'yes', at: '' } })).code).toBe('bad-input');
    l.clock.now += 61_000;
    const { rescue } = await ok('save', l.as('boss'), asked);
    expect(rescue.stage).toBe('saved');
    expect(l.jira.get('KET-3').due).toBe('2027-01-14');
    await ok('undo', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(l.jira.snapshot()).toEqual(start);
  });
});

/** Two plans everybody agreed to, which between them write every kind of change. */
const plans = {
  'dates of four tasks': agreedOnMore,
  'a skipped task and a cut link': async () => {
    const l = await launch();
    for (const [person, task, o] of [['ben', 'KET-2', l.options.print], ['cara', 'KET-3', l.options.pack]] as const) await ok('forgetOption', l.as(person), { task, option: o.id });
    await ok('recordOption', l.as('dan'), { task: 'KET-5', change: { kind: 'skip', task: 'KET-5' }, hurt: 1, loses: 'No snacks' });
    // Snacks are needed too and are as late as the brochures, so both changes are necessary.
    l.jira.get('KET-5').due = '2027-01-19';
    const rescue = await allAgree(l, await asking(l));
    const { edits } = await ok('preview', l.as('boss'), { rescue: rescue.id });
    expect(new Set(edits.map((e) => e.field))).toEqual(new Set(['end', 'start', 'skip', 'link']));
    return { l, rescue, start: l.jira.snapshot(), asked: { rescue: rescue.id, version: rescue.version } };
  },
};

describe.each(Object.entries(plans))('a save of %s that stops anywhere', (_, prepare) => {
  /** Runs a call that stops right before step number `last`, counting requests to Jira and writes to storage. */
  const stopAt = async (last: number, how: 'killed' | 'offline', call: 'save' | 'undo' = 'save') => {
    const { l, asked, start, rescue } = await prepare();
    const { edits } = await ok('preview', l.as('boss'), { rescue: rescue.id });
    const saved = call === 'undo' ? (await ok('save', l.as('boss'), asked)).rescue : null;
    const request = saved ? { rescue: saved.id, version: saved.version } : asked;
    const caller = l.as('boss');
    const { http, store } = caller.world;
    let steps = 0;
    const alive = <A extends unknown[], R>(work: (...a: A) => Promise<R>) => (...a: A): Promise<R> => (++steps >= last && how === 'killed' ? new Promise<R>(() => {}) : work(...a));
    caller.world = {
      ...caller.world,
      http: alive(async (r) => (steps >= last ? { status: 503, retryAfter: null, body: null } : http(r))),
      store: { get: (k) => store.get(k), getMany: (k) => store.getMany(k), list: (p) => store.list(p), set: alive((k, v) => store.set(k, v)), claim: alive((k, v) => store.claim(k, v)), remove: alive((k) => store.remove(k)) },
    };
    await Promise.race([handle(call, caller, request), new Promise((done) => setTimeout(done, how === 'killed' ? 15 : 1000))]);
    if (how === 'killed') l.clock.now += 61_000;
    return { l, start, rescue, request, edits, reached: steps >= last };
  };

  it.each(['killed', 'offline'] as const)('is finished by saving again after it was %s, and nobody is blamed or asked again', async (how) => {
    let step = 1;
    for (let reached = true; reached; step++) {
      const { l, start, rescue, request, edits, ...run } = await stopAt(step, how);
      reached = run.reached;
      const at = `${how} at step ${step}`;
      // What the page loads first: the plan, and what a save would write.
      const read = await ok('readPlan', l.as('boss'), { plan: l.plan });
      expect(read.noticed.filter((n) => n.task !== 'KET-5'), at).toEqual([]);
      expect(read.rescue!.answers, at).toEqual(rescue.answers);
      expect(await ok('preview', l.as('boss'), { rescue: rescue.id }), at).toEqual({ edits, conflicts: [] });
      // Once with the version from before, like a page that never got a reply; once like a page that was reloaded.
      const { rescue: saved, edits: written } = await ok('save', l.as('boss'), { rescue: rescue.id, version: step % 2 ? request.version : read.rescue!.version });
      expect(saved, at).toMatchObject({ stage: 'saved', answers: rescue.answers });
      expect(written, at).toEqual(edits);
      expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed, at).toEqual([]);
      for (const i of l.jira.issues.values()) expect(i.comments.filter((c) => c.properties[0]?.value.tag.startsWith('saved:')).length, `${at}: ${i.key}`).toBeLessThanOrEqual(1);
      expect((await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version })).conflicts, at).toEqual([]);
      expect(l.jira.snapshot(), at).toEqual(start);
    }
    expect(step).toBeGreaterThan(15);
  });

  it('is undone by a second undo when the first one was killed', async () => {
    let step = 1;
    for (let reached = true; reached; step++) {
      const { l, start, request, ...run } = await stopAt(step, 'killed', 'undo');
      reached = run.reached;
      expect((await ok('undo', l.as('boss'), request)).conflicts, `step ${step}`).toEqual([]);
      expect(l.jira.snapshot(), `step ${step}`).toEqual(start);
    }
    expect(step).toBeGreaterThan(10);
  });

  it('still tells a person about the edit somebody made to a half-written task', async () => {
    let step = 1;
    let run = await stopAt(step, 'killed');
    while (run.l.jira.get('KET-1').due === '2027-01-06') run = await stopAt(++step, 'killed');
    const { l, rescue } = run;
    expect(run.reached).toBe(true);
    const conflict = { task: 'KET-1', field: 'end', now: '2027-01-29' };
    l.jira.get('KET-1').due = conflict.now;
    expect((await ok('preview', l.as('boss'), { rescue: rescue.id })).conflicts).toMatchObject([conflict]);
    expect(await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version })).toMatchObject({ code: 'conflict', conflicts: [conflict] });
    expect(l.jira.get('KET-1').due).toBe(conflict.now);
  });
});

it('does not call the old owner by the name of the new one while a handover is half written', async () => {
  const l = await launch();
  const key = `plan:${l.plan}`;
  await l.store.set(key, { ...(await l.store.get<object>(key)), owed: [{ task: 'KET-2', field: 'owner', from: 'ben', to: 'dan' }] });
  l.jira.get('KET-2').assignee = 'dan';
  const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
  expect(plan.tasks.find((t) => t.id === 'KET-2')!.owner).toBe('ben');
  expect(plan.people.find((p) => p.id === 'ben')!.name).not.toBe('Dan');
});

/** Starts a save that waits right before the request `at`, while `meanwhile` happens. */
const slowSave = async (l: Launch, asked: { rescue: string; version: number }, at: string, meanwhile: () => Promise<unknown>) => {
  const slow = l.as('boss');
  const { http } = slow.world;
  let arrived = () => {};
  let go = () => {};
  const there = new Promise<void>((done) => { arrived = done; });
  const wait = new Promise<void>((done) => { go = done; });
  slow.world = { ...slow.world, http: async (r) => { if (r.path.includes(at)) { arrived(); await wait; } return http(r); } };
  const saving = handle('save', slow, asked);
  await there;
  await meanwhile();
  go();
  return saving;
};

it('does not save after somebody took their yes back, however much happened while the save was on its way', async () => {
  const { l, rescue, asked, start } = await agreed();
  const reply = await slowSave(l, asked, 'permissions/check', async () => {
    const no = await say(l, rescue, 'ben', l.options.print.id, { verdict: 'no', reason: 'The press broke' });
    const { version } = await allAgree(l, no.rescue);
    expect(version).toBeGreaterThanOrEqual(asked.version + 3);
  });
  expect(reply).toMatchObject({ ok: false, problem: { code: 'stale', latest: { stage: 'agreed' } } });
  expect(l.jira.snapshot()).toEqual(start);
});

describe('somebody edits a task while Still On is writing', () => {
  /** Runs `then` while the caller waits to try a request again. */
  const duringPause = (l: Launch, then: () => void) => { const caller = l.as('boss'); let first = true; caller.world = { ...caller.world, sleep: async (ms) => { l.clock.now += ms; if (first) then(); first = false; } }; return caller; };

  it.each([['Jira did it but the reply was lost', true], ['Jira did not do it', false]] as const)('does not write over the edit when it tries again: %s', async (_, after) => {
    const { l, asked } = await agreed();
    l.jira.fail(isPut('KET-2'), { status: 503 }, 1, after);
    const reply = await handle('save', duringPause(l, () => { l.jira.get('KET-2').start = '2027-01-08'; }), asked);
    expect(reply).toMatchObject({ ok: false, problem: { code: 'conflict', conflicts: [{ task: 'KET-2', field: 'start', now: '2027-01-08' }] } });
    expect(l.jira.get('KET-2').start).toBe('2027-01-08');
    expect(l.jira.get('KET-1').due).toBe('2027-01-06');
  });

  it('does not write over it when an undo tries again either', async () => {
    const { l, asked } = await agreed();
    const { rescue } = await ok('save', l.as('boss'), asked);
    l.jira.fail(isPut('KET-2'), { status: 503 }, 1, true);
    const why = await handle('undo', duringPause(l, () => { l.jira.get('KET-2').start = '2027-01-08'; }), { rescue: rescue.id, version: rescue.version });
    expect(why.ok).toBe(false);
    expect(l.jira.get('KET-2').start).toBe('2027-01-08');
    const now = (await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!;
    expect((await ok('undo', l.as('boss'), { rescue: now.id, version: now.version })).conflicts).toMatchObject([{ task: 'KET-2', field: 'start', now: '2027-01-08' }]);
    expect(l.jira.get('KET-1').due).toBe('2027-01-06');
  });

  it('does not take back a date somebody set themselves, even if it is the one Still On wanted', async () => {
    const { l, asked } = await agreed();
    l.jira.before((r) => r.path.includes('permissions/check'), () => { l.jira.get('KET-1').due = '2027-01-08'; });
    l.jira.fail(isPut('KET-2'), { status: 400, body: { errors: { x: 'A rule forbids it.' } } }, 1);
    expect(await problem('save', l.as('boss'), asked)).toMatchObject({ code: 'conflict', conflicts: [{ task: 'KET-1', field: 'end', now: '2027-01-08' }] });
    expect(l.jira.get('KET-1').due).toBe('2027-01-08');
    expect(l.jira.writes().filter(isPut())).toEqual([]);
  });

  it('does not put a link back that somebody removed while another write failed', async () => {
    const l = await launch();
    const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'x' });
    const all = await allAgree(l, rescue);
    l.jira.before(isPut(), () => { l.jira.links = l.jira.links.filter((x) => x.blocked !== 'KET-3'); });
    l.jira.fail(isPut(), { status: 400, body: { errors: { x: 'A rule forbids it.' } } }, 9);
    const why = await problem('save', l.as('boss'), { rescue: all.id, version: all.version });
    expect(why.text).toContain('A rule forbids it.');
    expect(l.jira.blockers('KET-3')).toEqual([]);
  });
});

it.each([
  ['finished', (l: Launch) => { l.jira.get('KET-2').status = 'done'; }],
  ['given to somebody else', (l: Launch) => { l.jira.get('KET-2').assignee = 'dan'; }],
])('does not finish a save that died when a task was %s since, and puts back what it had written', async (_, change) => {
  const { l, asked, start } = await agreedOnMore();
  const killed = l.as('boss');
  const { http } = killed.world;
  let writes = 0;
  killed.world = { ...killed.world, http: (r) => (r.method === 'PUT' && (r.path.endsWith('KET-2') || ++writes > 1) ? new Promise(() => {}) : http(r)) };
  void handle('save', killed, asked);
  await new Promise((done) => setTimeout(done, 20));
  expect(l.jira.snapshot()).not.toEqual(start);
  l.clock.now += 61_000;
  change(l);
  const theirs = l.jira.snapshot().find((t: unknown[]) => t[0] === 'KET-2');
  const why = await problem('save', l.as('boss'), asked);
  expect(why).toMatchObject({ code: 'conflict', conflicts: [{ task: 'KET-2' }] });
  expect(l.jira.snapshot()).toEqual(start.map((t: unknown[]) => (t[0] === 'KET-2' ? theirs : t)));
  const latest = 'latest' in why && why.latest!;
  expect(latest && latest.answers.map((a) => a.person)).not.toContain('ben');
  expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!.version).toBe(latest && latest.version);
  expect((await problem('save', l.as('boss'), { rescue: asked.rescue, version: (latest as { version: number }).version })).text).not.toContain('being saved');
});

it('saves on the second press when the reply about the failed first one got lost', async () => {
  const { l, rescue, asked } = await agreedOnMore();
  l.jira.fail(isPut(), { status: 500 }, 99);
  await problem('save', l.as('boss'), asked);
  l.jira.heal();
  expect((await ok('save', l.as('boss'), asked)).rescue).toMatchObject({ stage: 'saved', answers: rescue.answers });
});

describe('the same save again', () => {
  it('writes nothing twice: no dates, no comments, no page', async () => {
    const { l, asked } = await agreed();
    const first = await ok('save', l.as('boss'), asked);
    const count = l.jira.writes().length;
    const second = await ok('save', l.as('boss'), asked);
    expect(second.edits).toEqual(first.edits);
    expect(l.jira.writes()).toHaveLength(count);
  });

  it('lets one of two saves at the same moment through', async () => {
    const { l, asked } = await agreed(withSpace);
    const replies = await Promise.all([handle('save', l.as('boss'), asked), handle('save', l.as('dan'), asked)]);
    expect(replies.filter((r) => r.ok).length).toBeLessThanOrEqual(2);
    expect(l.jira.get('KET-2').comments.filter((c) => c.properties[0]?.value.tag.startsWith('saved:'))).toHaveLength(1);
    expect(l.jira.writes().filter(isPut())).toHaveLength(2);
    expect(l.jira.pages).toHaveLength(1);
  });

  it('adds only the comment that is missing', async () => {
    const { l, asked } = await agreed(withSpace);
    l.jira.fail((r) => r.path.includes('KET-1/comment'), { status: 500 }, 1);
    const { rescue } = await ok('save', l.as('boss'), asked);
    expect(rescue.log.at(-2)!.text).toContain("Jira didn't take the comment on KET-1");
    await ok('save', l.as('boss'), asked);
    expect(l.jira.comments('KET-1')).toHaveLength(1);
    expect(l.jira.comments('KET-2')).toHaveLength(2);
    expect(l.jira.pages).toHaveLength(1);
  });
});

describe('a date that somebody had moved in Jira themselves', () => {
  /** Anna moved her own date. Everybody agreed on a way to live with it, so it is the plan now. */
  const movedByHand = async () => {
    const l = await launch();
    l.jira.get('KET-1').due = '2027-01-08';
    const { noticed } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    const rescue = await allAgree(l, await asking(l, noticed[0]!));
    const { rescue: saved, edits } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(edits.some((e) => e.task === 'KET-1')).toBe(false);
    return { l, saved, noticed };
  };

  it('is not late any more once the plan around it is saved', async () => {
    const { l } = await movedByHand();
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toEqual([]);
    expect((await ok('tryslip', l.as('boss'), { plan: l.plan, slip: { task: 'KET-2', days: 0 } })).result.kind).toBe('on-track');
    // A further delay counts from the date that was agreed.
    l.jira.get('KET-1').due = '2027-01-11';
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toMatchObject([{ task: 'KET-1', days: 1 }]);
  });

  it('is late again after the save is undone', async () => {
    const { l, saved, noticed } = await movedByHand();
    await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toEqual(noticed);
  });
});

it('undoes what it can when a task that was linked has been deleted, and names the link', async () => {
  const l = await launch();
  const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'x' });
  const all = await allAgree(l, rescue);
  const { rescue: saved, edits } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
  expect(edits).toContainEqual({ task: 'KET-3', field: 'link', from: 'KET-2', to: null });
  l.jira.issues.delete('KET-2');
  l.jira.links = l.jira.links.filter((x) => x.blocker !== 'KET-2' && x.blocked !== 'KET-2');
  const { rescue: undone, conflicts } = await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  expect(undone.stage).toBe('undone');
  expect(conflicts).toContainEqual({ task: 'KET-3', field: 'link', expected: null, now: null });
  expect(l.jira.get('KET-1').due).toBe('2027-01-06');
});

it('changes a link to another project without the right to link over there, because Jira only asks for it here', async () => {
  // Jira: "Link issues project permission on the project containing the from (outward) issue". That is the task that waits.
  const l = await launch();
  l.jira.project('OPS').task('OPS-1', { summary: 'Clear customs', assignee: 'ben', start: '2027-01-07', due: '2027-01-12' });
  l.jira.links = [{ id: '90', blocker: 'OPS-1', blocked: 'KET-3' }];
  l.jira.projects.get('OPS')!.cant.set('boss', new Set(['LINK_ISSUES']));
  const edits = [{ task: 'KET-3', field: 'link' as const, from: 'OPS-1', to: null }];
  await checkPermissions(l.as('boss'), edits, new Map((await fetchTasks(l.as('boss'), 'user', ['KET-3', 'OPS-1'])).map((t) => [t.key, t])));
  expect(await writeAll(l.as('boss'), edits, () => false)).toMatchObject({ ok: true });
  expect(l.jira.blockers('KET-3')).toEqual([]);
  expect(await undoAll(l.as('boss'), edits)).toEqual([]);
  expect(l.jira.blockers('KET-3')).toEqual(['OPS-1']);
});

it('puts back a few tasks at a time, so a busy Jira is not asked everything at once', async () => {
  const l = await launch();
  const tasks = Array.from({ length: 20 }, (_, i) => `KET-${i + 10}`);
  for (const key of tasks) l.jira.task(key, { due: '2027-01-21' });
  const caller = l.as('boss');
  const { http } = caller.world;
  let open = 0;
  let most = 0;
  caller.world = { ...caller.world, http: async (r) => { if (r.method !== 'PUT') return http(r); most = Math.max(most, ++open); await new Promise((done) => setTimeout(done, 1)); const reply = await http(r); open -= 1; return reply; } };
  expect(await putBack(caller, tasks.map((task) => ({ task, field: 'end', from: '2027-01-20', to: '2027-01-21' })))).toEqual([]);
  expect(tasks.every((key) => l.jira.get(key).due === '2027-01-20')).toBe(true);
  expect(most).toBeLessThanOrEqual(4);
});

it('says on the task and in the history what an undo left alone', async () => {
  const { l, asked } = await agreedOnMore();
  const { rescue: saved, edits } = await ok('save', l.as('boss'), asked);
  // Two dates of KET-2 moved. Ben has set one of them herself since, and somebody moved the only change of KET-1.
  expect(edits.filter((e) => e.task === 'KET-2').map((e) => e.field).sort()).toEqual(['end', 'start']);
  l.jira.get('KET-2').due = '2027-01-20';
  l.jira.get('KET-1').due = '2027-01-11';
  const { rescue: undone, conflicts } = await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  expect(conflicts.map((c) => `${c.task} ${c.field}`).sort()).toEqual(['KET-1 end', 'KET-2 end']);
  const last = (key: string) => l.jira.comments(key).at(-1)!;
  expect(last('KET-2')).toContain('Still On has undone the change it saved here, except for the due date, because somebody has changed that since.');
  expect(last('KET-2')).toContain('Start date: ');
  expect(last('KET-2')).not.toContain('Due date: ');
  expect(last('KET-1')).toContain('Still On has undone the plan, but left this task as it is, because somebody has changed the due date since.');
  for (const key of ['KET-1', 'KET-2']) expect(last(key)).not.toContain('back to how it was');
  // Where nothing was left alone, it says so.
  expect(last('KET-3')).toContain('so this task is back to how it was');
  expect(undone.log.at(-1)!.text).toBe('Undid the save, except where somebody has changed something since: KET-1 (due date), KET-2 (due date).');
});

it('undoes a save although the same save is asked for once more in the middle', async () => {
  const { l, asked, start } = await agreed();
  const { rescue: saved } = await ok('save', l.as('boss'), asked);
  l.jira.get('KET-2').comments = [];
  const slow = l.as('boss');
  const { http } = slow.world;
  let again: unknown;
  slow.world = { ...slow.world, http: async (r) => { if (r.method === 'PUT' && !again) again = await handle('save', l.as('boss'), asked); return http(r); } };
  expect((await ok('undo', slow, { rescue: saved.id, version: saved.version })).rescue.stage).toBe('undone');
  expect(again).toMatchObject({ ok: false, problem: { code: 'bad-input' } });
  expect(l.jira.snapshot()).toEqual(start);
});

it('keeps what a failed save left behind when an older save is undone', async () => {
  const { l, asked } = await agreed();
  const { rescue: saved } = await ok('save', l.as('boss'), asked);
  const key = `plan:${l.plan}`;
  const owed = [{ task: 'KET-5', field: 'end', from: '2027-01-12', to: '2027-01-13' }];
  await l.store.set(key, { ...(await l.store.get<object>(key)), owed });
  l.jira.get('KET-5').due = '2027-01-13';
  await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  expect((await l.store.get<{ owed: unknown[] }>(key))!.owed).toEqual(owed);
});

describe('undo', () => {
  it('restores Jira exactly and can be repeated', async () => {
    const { l, asked, start } = await agreedOnMore();
    const { rescue } = await ok('save', l.as('boss'), asked);
    expect(l.jira.snapshot()).not.toEqual(start);
    const undo = { rescue: rescue.id, version: rescue.version };
    expect((await ok('undo', l.as('boss'), undo)).rescue.stage).toBe('undone');
    expect(l.jira.snapshot()).toEqual(start);
    expect((await ok('undo', l.as('boss'), undo)).conflicts).toEqual([]);
    expect(l.jira.snapshot()).toEqual(start);
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).noticed).toEqual([]);
  });

  it('never overwrites what a person changed since, and names it', async () => {
    const { l, asked } = await agreed();
    const { rescue } = await ok('save', l.as('boss'), asked);
    l.jira.get('KET-2').start = '2027-01-08';
    const { conflicts } = await ok('undo', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(conflicts).toEqual([{ task: 'KET-2', field: 'start', expected: '2027-01-11', now: '2027-01-08' }]);
    expect(l.jira.get('KET-2').start).toBe('2027-01-08');
    expect(l.jira.get('KET-1').due).toBe('2027-01-06');
  });

  it('can be finished after it failed halfway', async () => {
    const { l, asked, start } = await agreedOnMore();
    const { rescue } = await ok('save', l.as('boss'), asked);
    let n = 0;
    l.jira.fail((r) => isPut()(r) && ++n > 1, { status: 400 }, 1);
    const why = await problem('undo', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(why.text).toContain('Undo again to finish');
    await ok('undo', l.as('boss'), { rescue: rescue.id, version: ('latest' in why && why.latest!.version) as number });
    expect(l.jira.snapshot()).toEqual(start);
  });

  it('is offered for a week', async () => {
    const { l, asked } = await agreed();
    const { rescue } = await ok('save', l.as('boss'), asked);
    l.clock.now += 8 * 86_400_000;
    expect((await problem('undo', l.as('boss'), { rescue: rescue.id, version: rescue.version })).text).toContain('Undo was possible until');
  });
});

it('keeps a date itself when the project has no field for it on its screens', async () => {
  const { l, asked } = await agreed(({ jira }) => { jira.projects.get('KET')!.labelsField = false; jira.get('KET-3').start = null; });
  await ok('save', l.as('boss'), asked);
  // KET-3 has no start date, so none is invented for it.
  expect(l.jira.get('KET-3').start).toBeNull();
  expect(l.jira.log.some((r) => JSON.stringify(r.body ?? '').includes(`"${START}":null`))).toBe(false);
});

it('lets a rescue be dropped until it is saved, without touching Jira', async () => {
  const { l, rescue, start, asked } = await agreed();
  expect((await ok('drop', l.as('boss'), asked)).stage).toBe('dropped');
  expect(l.jira.snapshot()).toEqual(start);
  expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toBeNull();
  expect((await asking(l)).id).not.toBe(rescue.id);
});
