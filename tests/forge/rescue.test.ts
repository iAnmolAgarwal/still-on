import { describe, expect, it } from 'vitest';
import { handle } from '../../src/calls';
import type { Caller } from '../../src/ports';
import { allAgree, asking, late, launch, ok, problem, say, seed, type Launch } from './launch';

describe('asking people', () => {
  it('puts one question on the task of each affected owner, once, and tells Jira to notify them', async () => {
    const l = await launch();
    const rescue = await asking(l);
    expect(rescue.stage).toBe('asking');
    expect(rescue.chosen!.toAsk).toEqual(['ben']);
    const [question, ...more] = l.jira.comments('KET-2');
    expect(more).toEqual([]);
    expect(question).toContain('"type":"mention","attrs":{"id":"ben"');
    expect(question).toContain('in 2 working days less?');
    expect(l.jira.snapshot()).toEqual((await launch()).jira.snapshot());
  });

  it('asks nobody twice when the same start arrives again', async () => {
    const l = await launch();
    const first = await asking(l);
    const again = await ok('startRescue', l.as('boss'), { plan: l.plan, slip: late, repair: first.chosen!.id });
    expect(again.rescue.id).toBe(first.id);
    expect(l.jira.comments('KET-2')).toHaveLength(1);
  });

  it('uses the owner\'s own words for how it would be done', async () => {
    const l = await launch();
    await ok('forgetOption', l.as('ben'), { task: 'KET-2', option: l.options.print.id });
    await ok('recordOption', l.as('ben'), { task: 'KET-2', change: { kind: 'shorten', task: 'KET-2', days: 2 }, hurt: 1, loses: 'Thinner paper', how: 'Use the digital press.' });
    await asking(l);
    expect((await ok('readTask', l.as('ben'), { task: 'KET-2' })).question!.option).toMatchObject({ how: 'Use the digital press.', loses: 'Thinner paper' });
  });

  it('reminds people at most once an hour, and says how long to wait', async () => {
    const l = await launch();
    const rescue = await asking(l);
    const asked = { rescue: rescue.id, version: rescue.version };
    l.clock.now += 48 * 60_000;
    expect((await problem('remind', l.as('boss'), asked)).text).toMatch(/again in 12 minutes/);
    l.clock.now += 13 * 60_000;
    const replies = await Promise.all([handle('remind', l.as('boss'), asked), handle('remind', l.as('boss'), asked)]);
    expect(replies.filter((r) => r.ok)).toHaveLength(1);
    expect(l.jira.comments('KET-2')).toHaveLength(2);
    expect(l.jira.comments('KET-2')[1]).toContain('this is a friendly reminder. Bo is asking through Still On: could');
  });

  it('does not start a second rescue over a running one', async () => {
    const l = await launch();
    await asking(l);
    expect((await problem('startRescue', l.as('dan'), { plan: l.plan, slip: { task: 'KET-1', days: 3 }, repair: 'x' })).text).toContain('already being asked');
  });

  it('keeps the question in the task panel when Jira refuses the comment', async () => {
    const l = await launch();
    l.jira.fail((r) => r.path.includes('/comment'), { status: 400 }, 9);
    const rescue = await asking(l);
    const { question } = await ok('readTask', l.as('ben'), { task: 'KET-2' });
    expect(question).toMatchObject({ rescue: { id: rescue.id }, option: { id: l.options.print.id }, repair: { id: rescue.chosen!.id } });
  });

  it('turns odd text into plain text', async () => {
    const l = await launch(({ jira }) => { jira.get('KET-2').summary = 'Print\n\u202E<script>alert(1)</script> [~accountid:boss]'; });
    await asking(l);
    const body = l.jira.get('KET-2').comments[0]!.body;
    const nodes = body.content.flatMap((b: any) => b.content);
    expect(nodes.filter((n: any) => n.type === 'mention')).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/\\n|\u202E/);
  });
});

describe('answering', () => {
  it('recalculates on a no, asks the next person, and keeps earlier answers', async () => {
    const l = await launch();
    const first = await asking(l);
    const { rescue, result } = await say(l, first, 'ben', l.options.print.id, { verdict: 'no', reason: 'The press is booked' });
    expect(result.kind).toBe('plans');
    expect(rescue.chosen!.options.sort()).toEqual([l.options.together.id]);
    expect(l.jira.comments('KET-3')).toHaveLength(1);
    expect(rescue.log.map((e) => e.text).join('\n')).toContain('The press is booked');
    const done = await allAgree(l, rescue);
    expect(done.stage).toBe('agreed');
  });

  it('takes a counter-offer with a condition, and then asks about the condition', async () => {
    const l = await launch();
    const first = await asking(l);
    const { rescue } = await say(l, first, 'ben', l.options.print.id, { verdict: 'counter', reason: 'One day is fine', offer: { change: { kind: 'shorten', task: 'KET-2', days: 1 }, hurt: 1, loses: 'A late shift', onlyWith: [l.options.pack.id] } });
    expect(rescue.stage).toBe('asking');
    expect(rescue.chosen!.toAsk).toEqual(['cara']);
    expect(rescue.chosen!.options).toHaveLength(2);
    const done = await allAgree(l, rescue);
    expect(done.stage).toBe('agreed');
    const { edits } = await ok('preview', l.as('boss'), { rescue: done.id });
    expect(edits.find((e) => e.task === 'KET-2' && e.field === 'end')).toMatchObject({ from: '2027-01-12', to: '2027-01-13' });
  });

  it('ends without a plan when everybody says no, and names the earliest date', async () => {
    const l = await launch();
    let { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'No' });
    for (const option of [l.options.together, l.options.pack]) if (rescue.chosen?.options.includes(option.id)) ({ rescue } = await say(l, rescue, 'cara', option.id, { verdict: 'no', reason: 'No' }));
    expect(rescue).toMatchObject({ stage: 'choosing', chosen: null });
    expect(rescue.log.at(-1)!.text).toContain('The earliest you can finish is 2027-01-');
  });

  it('lets nobody answer for somebody else', async () => {
    const l = await launch();
    const rescue = await asking(l);
    const asked = (person: string) => ({ rescue: rescue.id, version: rescue.version, answer: { option: l.options.print.id, person, verdict: 'yes' as const, at: '' } });
    expect((await problem('answer', l.as('boss'), asked('ben'))).text).toBe('You can only answer for yourself.');
    expect((await problem('answer', l.as('boss'), asked('boss'))).code).toBe('not-allowed');
    expect((await problem('answer', l.as('ben'), asked('demo:ben'))).code).toBe('not-allowed');
  });

  it('lets an AI neither answer, save, undo nor drop, even for the person it works for', async () => {
    const l = await launch();
    const rescue = await asking(l);
    const before = l.jira.snapshot();
    const answer = { option: l.options.print.id, person: 'ben', verdict: 'yes' as const, at: '' };
    for (const [call, asked] of [['answer', { rescue: rescue.id, version: rescue.version, answer }], ['save', { rescue: rescue.id, version: rescue.version }], ['undo', { rescue: rescue.id, version: rescue.version }], ['drop', { rescue: rescue.id, version: rescue.version }], ['remind', { rescue: rescue.id, version: rescue.version }], ['recordOption', { task: 'KET-2', change: { kind: 'skip', task: 'KET-2' }, hurt: 1, loses: '' }], ['addSample', { projectKey: 'KET' }], ['removeSample', {}]] as const) {
      const reply = await handle(call, l.as('ben', 'KET', 'ai'), asked as never);
      expect(reply, call).toMatchObject({ ok: false, problem: { code: 'not-allowed' } });
    }
    expect(l.jira.snapshot()).toEqual(before);
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toMatchObject({ version: rescue.version, answers: [] });
  });

  it('refuses an answer based on an old state and hands over the current one', async () => {
    const l = await launch();
    const old = await asking(l);
    const { rescue: current } = await say(l, old, 'ben', l.options.print.id, { verdict: 'no', reason: 'Booked' });
    const why = await problem('answer', l.as('cara'), { rescue: old.id, version: old.version, answer: { option: l.options.together.id, person: 'cara', verdict: 'yes', at: '' } });
    expect(why).toMatchObject({ code: 'stale', latest: { version: current.version } });
  });

  it('lets only one of two answers at the same moment through', async () => {
    const l = await launch();
    const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'counter', offer: { change: { kind: 'shorten', task: 'KET-2', days: 1 }, hurt: 1, loses: '', onlyWith: [l.options.pack.id] } });
    const yes = { rescue: rescue.id, version: rescue.version, answer: { option: l.options.pack.id, person: 'cara', verdict: 'yes' as const, at: '' } };
    const no = { ...yes, answer: { ...yes.answer, verdict: 'no' as const, reason: 'Sick' } };
    const replies = await Promise.all([handle('answer', l.as('cara'), yes), handle('answer', l.as('cara'), no)]);
    expect(replies.filter((r) => r.ok)).toHaveLength(1);
    expect(replies.find((r) => !r.ok)).toMatchObject({ problem: { code: 'stale' } });
  });

  it('counts the same yes only once when it is sent again', async () => {
    const l = await launch();
    const rescue = await asking(l);
    const yes = { rescue: rescue.id, version: rescue.version, answer: { option: l.options.print.id, person: 'ben', verdict: 'yes' as const, at: '' } };
    const first = await ok('answer', l.as('ben'), yes);
    const second = await ok('answer', l.as('ben'), yes);
    expect(second.rescue.version).toBe(first.rescue.version);
    expect(second.rescue.log).toEqual(first.rescue.log);
  });
});

describe('when Jira changes after people agreed', () => {
  /** Ben says one day less if Cara packs a day faster; both agree. */
  const agreed = async () => {
    const l = await launch();
    const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'counter', offer: { change: { kind: 'shorten', task: 'KET-2', days: 1 }, hurt: 1, loses: '', onlyWith: [l.options.pack.id] } });
    return { l, rescue: await allAgree(l, rescue) };
  };

  it('drops only the agreement the change is about, and asks that person again', async () => {
    const { l, rescue } = await agreed();
    expect(rescue.stage).toBe('agreed');
    l.jira.get('KET-3').start = '2027-01-12';
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(why).toMatchObject({ code: 'conflict', conflicts: [{ task: 'KET-3', field: 'start', expected: '2027-01-13', now: '2027-01-12' }] });
    if (why.code !== 'conflict') throw new Error();
    expect(why.latest!.answers.map((a) => a.person)).toEqual(['ben']);
    expect(why.latest!.log.map((e) => e.text).join('\n')).toContain("An earlier yes no longer counts");
    expect(l.jira.writes().filter((w) => w.method === 'PUT')).toEqual([]);
  });

  it('keeps every agreement when the change is about something else, but still wants one more look before saving', async () => {
    const { l, rescue } = await agreed();
    l.jira.get('KET-5').due = '2027-01-11';
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    if (why.code !== 'conflict') throw new Error(why.text);
    expect(why.latest).toMatchObject({ stage: 'agreed' });
    expect(why.latest!.answers).toHaveLength(2);
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: rescue.id, version: why.latest!.version });
    expect(saved.stage).toBe('saved');
  });

  it('follows a slip that got worse in Jira', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    l.jira.get('KET-1').due = '2027-01-11';
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    if (why.code !== 'conflict') throw new Error(why.text);
    expect(why.latest!.slip.days).toBe(3);
  });

  it('does not save when a new task breaks what was agreed, and calculates again', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    // It waits for the late design, takes until the day of the launch, and nobody has thought of it yet.
    l.jira.task('KET-6', { summary: 'Translate brochures', assignee: 'dan', start: '2027-01-07', due: '2027-01-15', blockedBy: ['KET-1'] });
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(why).toMatchObject({ code: 'conflict', conflicts: [{ task: 'KET-6', field: 'end', expected: null, now: '2027-01-15' }], latest: { stage: 'choosing', chosen: null } });
    if (why.code !== 'conflict') throw new Error();
    expect(why.latest!.log.map((e) => e.text)).toContain('KET-6 "Translate brochures" is new in this plan: 2027-01-07 to 2027-01-15, Dan, to do.');
    expect(l.jira.writes().filter((w) => w.method === 'PUT')).toEqual([]);
  });

  it('keeps the agreement when a new task changes nothing, and does not stop for finished work that turns up again', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    l.jira.task('KET-6', { summary: 'Old work', status: 'done', assignee: 'dan', start: '2026-12-07', due: '2026-12-15' });
    expect((await ok('preview', l.as('boss'), { rescue: rescue.id })).conflicts).toEqual([]);
    l.jira.task('KET-7', { summary: 'Buy cake', assignee: 'dan', start: '2027-01-14', due: '2027-01-14' });
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    if (why.code !== 'conflict') throw new Error(why.text);
    expect(why.latest).toMatchObject({ stage: 'agreed', answers: [{ person: 'ben' }] });
    expect((await ok('save', l.as('boss'), { rescue: rescue.id, version: why.latest!.version })).rescue.stage).toBe('saved');
  });

  it('shows the difference without writing anything', async () => {
    const { l, rescue } = await agreed();
    l.jira.get('KET-3').assignee = 'dan';
    const { conflicts } = await ok('preview', l.as('boss'), { rescue: rescue.id });
    expect(conflicts).toEqual([{ task: 'KET-3', field: 'owner', expected: 'cara', now: 'dan' }]);
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!.version).toBe(rescue.version);
  });
});

describe('an agreed plan that nobody has saved yet', () => {
  it('is named to whoever wants to ask about something new, with the way out, and the way out works', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    const slip = { task: 'KET-3', days: 1 };
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip });
    if (result.kind !== 'plans') throw new Error(result.kind);
    const start = () => ({ plan: l.plan, slip, repair: result.repairs[0]!.id });
    expect((await problem('startRescue', l.as('boss'), start())).text).toBe('You already have an agreed plan waiting, so save it to Jira or drop it before you ask about anything else.');
    expect((await ok('drop', l.as('boss'), { rescue: rescue.id, version: rescue.version })).stage).toBe('dropped');
    expect((await ok('startRescue', l.as('boss'), start())).rescue.stage).toBe('asking');
  });

  it('is not mistaken for one people still have to answer, or for one that no longer works', async () => {
    const l = await launch();
    const rescue = await asking(l);
    const start = { plan: l.plan, slip: { task: 'KET-3', days: 1 }, repair: 'x' };
    expect((await problem('startRescue', l.as('boss'), start)).text).toMatch(/^People are already being asked about this plan, because KET-1 .* late\. Wait for their answers, or stop asking before you ask about anything else\.$/);
    expect(rescue.stage).toBe('asking');
  });
});

describe('one rescue at a time', () => {
  /** Two people start at the same moment: the first one waits right after its nth claim in storage until the second is done. */
  const together = async (l: Launch, n: number) => {
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: late });
    if (result.kind !== 'plans') throw new Error('expected plans');
    const start = (caller: Caller) => handle('startRescue', caller, { plan: l.plan, slip: late, repair: result.repairs[0]!.id });
    const first = l.as('boss');
    const { store } = first.world;
    let claims = 0;
    let second: Awaited<ReturnType<typeof start>> | undefined;
    first.world = { ...first.world, store: { ...bound(store), claim: async (k, v) => { const won = await store.claim(k, v); if (++claims === n) second = await start(l.as('dan')); return won; } } };
    return [await start(first), second!];
  };
  const bound = (s: Caller['world']['store']): Caller['world']['store'] => ({ get: (k) => s.get(k), getMany: (k) => s.getMany(k), set: (k, v) => s.set(k, v), claim: (k, v) => s.claim(k, v), remove: (k) => s.remove(k), list: (p) => s.list(p) });
  const checkOne = async (l: Launch, replies: Awaited<ReturnType<typeof together>>, comments: number) => {
    const won = replies.filter((r) => r.ok);
    expect(won).toHaveLength(1);
    const id = won[0]!.ok && won[0]!.data.rescue.id;
    expect(replies.find((r) => !r.ok)).toMatchObject({ problem: { code: expect.stringMatching(/stale|bad-input/) } });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toMatchObject({ id, stage: 'asking' });
    expect(l.jira.comments('KET-2').filter((c) => c.includes('could'))).toHaveLength(comments);
    expect(new Set([...l.store.data.keys()].filter((k) => k.startsWith('rescue-head:'))).size).toBe(comments);
  };

  it.each([1, 2])('starts only one when two people start at the same moment (paused after claim %i)', async (n) => {
    const l = await launch();
    await checkOne(l, await together(l, n), 1);
  });

  it.each([1, 2])('does so too when an older rescue was dropped before (paused after claim %i)', async (n) => {
    const l = await launch();
    const old = await asking(l);
    await ok('drop', l.as('boss'), { rescue: old.id, version: old.version });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toBeNull();
    await checkOne(l, await together(l, n), 2);
  });

  it('goes on with a rescue whose start died before the plan knew about it', async () => {
    const l = await launch();
    const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: late });
    if (result.kind !== 'plans') throw new Error('expected plans');
    const dying = l.as('boss');
    const { store } = dying.world;
    dying.world = { ...dying.world, store: { ...bound(store), set: (k, v) => (k.startsWith('active:') ? new Promise(() => {}) : store.set(k, v)) } };
    const asked = { plan: l.plan, slip: late, repair: result.repairs[0]!.id };
    void handle('startRescue', dying, asked);
    await new Promise((done) => setTimeout(done, 15));
    expect(await problem('startRescue', l.as('dan'), asked)).toMatchObject({ code: 'stale', latest: { stage: 'asking', startedBy: 'boss' } });
    const { rescue } = await ok('startRescue', l.as('boss'), asked);
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!.id).toBe(rescue.id);
    expect(l.jira.comments('KET-2')).toHaveLength(1);
  });

  it('keeps showing the running rescue when somebody undoes an older one', async () => {
    const l = await launch();
    const first = await allAgree(l, await asking(l));
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: first.id, version: first.version });
    const second = await asking(l, { task: 'KET-3', days: 2 });
    await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toMatchObject({ id: second.id });
  });
});

describe('when a task gets a new owner', () => {
  it('asks the new owner about something the old one wrote down', async () => {
    const l = await launch();
    l.jira.get('KET-2').assignee = 'dan';
    const rescue = await asking(l);
    expect(rescue.chosen).toMatchObject({ options: [l.options.print.id], toAsk: ['dan'] });
    expect(l.jira.comments('KET-2')[0]).toContain('"id":"dan"');
    expect((await problem('answer', l.as('ben'), { rescue: rescue.id, version: rescue.version, answer: { option: l.options.print.id, person: 'ben', verdict: 'yes', at: '' } })).code).toBe('not-allowed');
    expect((await say(l, rescue, 'dan', l.options.print.id, { verdict: 'yes' })).rescue.stage).toBe('agreed');
  });

  it('does not take the old owner\'s answer any more, and asks the new one', async () => {
    const l = await launch();
    const rescue = await asking(l);
    l.jira.get('KET-2').assignee = 'dan';
    const why = await problem('answer', l.as('ben'), { rescue: rescue.id, version: rescue.version, answer: { option: l.options.print.id, person: 'ben', verdict: 'yes', at: '' } });
    expect(why).toMatchObject({ code: 'stale', text: expect.stringContaining('KET-2 has a new owner'), latest: { stage: 'asking', answers: [], chosen: { toAsk: ['dan'] } } });
    expect(l.jira.comments('KET-2')).toHaveLength(2);
    expect(l.jira.comments('KET-2')[1]).toContain('"id":"dan"');
    const { question } = await ok('readTask', l.as('dan'), { task: 'KET-2' });
    expect((await say(l, question!.rescue, 'dan', l.options.print.id, { verdict: 'yes' })).rescue.stage).toBe('agreed');
  });

  it('takes the answer of a new owner who opens the task before anybody noticed', async () => {
    const l = await launch();
    const rescue = await asking(l);
    l.jira.get('KET-2').assignee = 'dan';
    // The task is not what it was when this was asked, so Dan gets one look at it first.
    const why = await problem('answer', l.as('dan'), { rescue: rescue.id, version: rescue.version, answer: { option: l.options.print.id, person: 'dan', verdict: 'yes', at: '' } });
    expect(why).toMatchObject({ code: 'stale', latest: { stage: 'asking', chosen: { toAsk: ['dan'] } } });
    expect((await say(l, 'latest' in why ? why.latest! : rescue, 'dan', l.options.print.id, { verdict: 'yes' })).rescue).toMatchObject({ stage: 'agreed', answers: [{ person: 'dan' }] });
  });

  it('does not take a yes to a task that changed since the question was asked', async () => {
    const l = await launch();
    const rescue = await asking(l);
    // It waits for one more thing now. That is done already, so the dates stay as they are.
    l.jira.task('KET-6', { summary: 'Paper samples', status: 'done', start: '2026-12-21', due: '2026-12-22' });
    l.jira.links.push({ id: '61', blocker: 'KET-6', blocked: 'KET-2' });
    const asked = (version: number, verdict: 'yes' | 'no') => ({ rescue: rescue.id, version, answer: { option: l.options.print.id, person: 'ben', verdict, reason: 'x', at: '' } as never });
    const why = await problem('answer', l.as('ben'), asked(rescue.version, 'yes'));
    expect(why).toMatchObject({ code: 'stale', text: expect.stringContaining('KET-2 changed in Jira since you were asked') });
    expect('latest' in why && why.latest!.answers).toEqual([]);
    expect(l.jira.comments('KET-2')).toHaveLength(1);
    expect((await ok('answer', l.as('ben'), asked(('latest' in why && why.latest!.version) as number, 'yes'))).rescue.stage).toBe('agreed');
  });

  it('drops a chain of offers when its first one is gone', async () => {
    const l = await launch();
    const offer = (task: string, onlyWith?: string[]) => ({ change: { kind: 'shorten' as const, task, days: 1 }, hurt: 1 as const, loses: '', ...(onlyWith ? { onlyWith } : {}) });
    const { rescue: a } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'counter', offer: offer('KET-2') });
    const bens = a.answers.flatMap((x) => (x.verdict === 'counter' ? [x.offer.id] : []));
    const cara = a.options.find((o) => o.id === l.options.pack.id)!;
    const view = { ...a, answers: [...a.answers, { option: cara.id, person: 'cara', at: '2027-01-04T10:00:00Z', verdict: 'counter' as const, offer: { ...cara, id: 'offer-c', onlyWith: bens, source: 'counter' as const } }] };
    const key = `rescue:${a.id}:${a.version}`;
    await l.store.set(key, { ...(await l.store.get<object>(key)), answers: view.answers, stage: 'agreed' });
    l.jira.get('KET-2').start = '2027-01-08';
    const why = await problem('save', l.as('boss'), { rescue: a.id, version: a.version });
    if (!('latest' in why)) throw new Error(why.text);
    // The reply already left it out, but what is stored counts for the next answer.
    expect((await l.store.get<{ answers: unknown[] }>(`rescue:${a.id}:${why.latest!.version}`))!.answers).toEqual([]);
  });

  it('does not save with the old owner\'s yes, and asks the new one', async () => {
    const l = await launch();
    const rescue = await allAgree(l, await asking(l));
    l.jira.get('KET-2').assignee = 'dan';
    const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    expect(why).toMatchObject({ code: 'conflict', latest: { stage: 'asking', answers: [], chosen: { toAsk: ['dan'] } } });
    expect(l.jira.comments('KET-2').at(-1)).toContain('"id":"dan"');
    expect(l.jira.writes().filter((w) => w.method === 'PUT')).toEqual([]);
  });

  it('reminds the new owner, not the old one', async () => {
    const l = await launch();
    const rescue = await asking(l);
    l.jira.get('KET-2').assignee = 'dan';
    l.clock.now += 2 * 3_600_000;
    expect(await ok('remind', l.as('boss'), { rescue: rescue.id, version: rescue.version })).toMatchObject({ chosen: { toAsk: ['dan'] } });
    const last = l.jira.comments('KET-2').at(-1)!;
    expect(last).toContain('"id":"dan"');
    expect(last).not.toContain('"id":"ben"');
    expect(l.jira.comments('KET-2')).toHaveLength(2);
  });
});

describe('people who also work for another project', () => {
  const shared = () => launch(({ jira }) => {
    jira.project('FAIR', { name: 'Trade show' });
    jira.task('FAIR-1', { summary: 'Print banners', assignee: 'ben', start: '2027-01-13', due: '2027-01-14' });
    jira.task('FAIR-2', { summary: 'Book the stand', assignee: 'ben', start: '2027-01-21', due: '2027-01-22' });
  });

  const busy = (count: number) => launch(({ jira }) => {
    jira.project('FAIR', { name: 'Trade show' }).person('zoe', 'Zoe');
    for (let i = 1; i < count; i++) jira.task(`FAIR-${i}`, { summary: `Call ${i}`, assignee: 'dan', start: '2027-01-05', due: '2027-01-05' });
    jira.task(`FAIR-${count}`, { summary: 'Print banners', assignee: 'ben', start: '2027-01-13', due: '2027-01-13' });
  });
  it('counts every task they have elsewhere, not only the first hundred', async () => {
    const l = await busy(101);
    const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.tasks.some((t) => t.id === 'FAIR-101')).toBe(true);
  });
  it('says so when there are too many to check, instead of leaving some out', async () => {
    const s = seed();
    s.jira.project('FAIR');
    for (let i = 1; i <= 501; i++) s.jira.task(`FAIR-${i}`, { assignee: 'dan', start: '2027-01-05', due: '2027-01-05' });
    expect(await problem('createPlan', s.as('boss'), { title: 'Launch', date: '2027-01-15' })).toMatchObject({ code: 'too-big', text: expect.stringContaining('more than 500 open tasks in other projects') });
  });

  it('shows the work a repair would push back before anybody is asked, and never past the other project\'s last date', async () => {
    const l = await shared();
    const { plan } = await ok('readPlan', l.as('boss'), { plan: l.plan });
    expect(plan.protectedGoals).toMatchObject([{ project: 'Trade show', date: '2027-01-22' }]);
    const reply = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: late });
    if (reply.result.kind !== 'plans') throw new Error('expected plans');
    expect(l.jira.writes()).toEqual([]);
    for (const repair of reply.result.repairs) {
      const pushed = repair.schedule['FAIR-1']!.end > '2027-01-14';
      expect(!!reply.displaced?.some((d) => d.repair === repair.id && d.task === 'FAIR-1')).toBe(pushed);
      expect(repair.schedule['FAIR-2']!.end <= '2027-01-22').toBe(true);
    }
    const together = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'x' });
    expect(together.rescue.chosen!.schedule['FAIR-1']!.end > '2027-01-14').toBe(true);
  });
});
