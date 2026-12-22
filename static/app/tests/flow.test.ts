/** The whole way through the data layer, once on the stand-in and once on the app's own functions. */
import { describe, expect, it, vi } from 'vitest';
import type { Backend } from '../src/data';
import { addSample, Desk, firstSlip, removeSample, shelf, type Opened, type Shelf } from '../src/flow';
import { agreement, applyAnswers, type Answer, type Option, type Rescue } from '../src/look/core';
import { chainOf, factsOf, peopleOf, withOthers } from '../src/look/dash/model';
import { happened } from '../src/look/dash/say';
import { memory } from '../src/look/preview/memory';
import { firstTry } from '../src/look/story';
import { namesOf } from '../src/look/words';
import { five, jira, ok, TODAY, type Jira } from './real';

const wait = async () => undefined;
const box = (): Shelf => { const m = new Map<string, string>(); return shelf(() => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }) as unknown as Storage); };
const sample = async (b: Backend) => { const r = await addSample(b, 'KET', () => undefined, { wait }); if (!r.ok) throw new Error(r.problem.text); return r.data.plan; };
const opened = async (d: Desk, plan: string, demo = true, how = {}): Promise<Opened> => { const r = await d.open(plan, demo, how); if (!r.ok) throw new Error(r.problem.text); return r.data; };
const dash = (o: Opened) => { if (o.at !== 'dashboard') throw new Error(`expected the dashboard, got ${o.at}`); return o; };
/** What the dashboard does when it appears: it asks for plans and starts with the suggested one. */
const ask = async (d: Desk, o: Opened, which = 0) => {
  const { read, slip } = dash(o), { result, options } = await ok(d, 'tryslip', { plan: read.plan.id, slip });
  if (result.kind !== 'plans') throw new Error(`expected plans, got ${result.kind}`);
  return { ...(await ok(d, 'startRescue', { plan: read.plan.id, slip, repair: result.repairs[which].id })), options };
};
const open = (r: Rescue) => agreement(r.chosen!, r.options, r.answers).waiting;
type Said = { verdict: 'yes' } | { verdict: 'no'; reason: string } | { verdict: 'counter'; offer: Option };
const answer = async (b: Pick<Backend, 'call'>, r: Rescue, person: string, said: Said | ((o: Option) => Said) = { verdict: 'yes' }) => {
  const q = open(r).find((w) => w.person === person); if (!q) throw new Error(`${person} isn't asked`);
  const option = applyAnswers(r.options, r.answers).options.find((o) => o.id === q.option)!;
  return (await ok(b, 'answer', { rescue: r.id, version: r.version, answer: { option: q.option, person, at: '', ...(typeof said === 'function' ? said(option) : said) } as Answer })).rescue;
};
const people = (r: Rescue) => open(r).map((w) => w.person.replace('demo:', '')).sort();

const backends = { 'the stand-in': () => { const w = memory({ today: TODAY, start: Date.parse(`${TODAY}T09:00:00Z`) }); return { call: w.call, open: () => undefined, here: { me: 'me', task: null } } as Backend; }, "the app's own functions": () => jira().at('boss') };
describe.each(Object.entries(backends))('the story of the sample on %s', (_, make) => {
  it('goes from an empty project to saved and back, with a condition on the way', async () => {
    const b = make();
    expect((await ok(b, 'setup', {})).plans).toEqual([]);
    const seen: number[] = [], added = await addSample(b, 'KET', (made, total) => seen.push(made / total), { wait });
    expect(added.ok && seen.length > 1 && seen.at(-1)).toBe(1);
    const { plans: [plan] } = await ok(b, 'setup', {});
    expect(plan).toMatchObject({ demo: true });

    const d = new Desk(b, box(), {}, 0), first = dash(await opened(d, plan.id, plan.demo)), names = namesOf(first.read.plan);
    expect([names.task(first.slip.task), first.slip.days]).toEqual(['“Print the boxes”', 4]);
    let { rescue } = await ask(d, first);
    expect(people(rescue)).toEqual(['jonas', 'leo', 'priya']);
    rescue = await answer(d, rescue, 'demo:jonas');
    const training = rescue.options.find((o) => o.change.kind === 'later')!;
    rescue = await answer(d, rescue, 'demo:priya', (o) => ({ verdict: 'counter', offer: { ...o, id: '', source: 'counter', ask: ['demo:priya'], evidence: [], onlyWith: [training.id] } }));
    expect(people(rescue)).toEqual(['leo', 'mei']);
    // What the dashboard draws from these replies.
    const facts = () => factsOf(first.read.plan, withOthers(rescue.slip, first.read.noticed), rescue.chosen, rescue.options, rescue.answers, true);
    expect([facts().won, facts().conditional, facts().open]).toEqual([2, 1, 1]);
    expect(peopleOf(facts()).map((r) => [r.person, r.status])).toEqual([['demo:priya', 'if'], ['demo:mei', 'waiting'], ['demo:jonas', 'yes'], ['demo:leo', 'waiting']]);
    rescue = await answer(d, await answer(d, rescue, 'demo:mei'), 'demo:leo');
    expect([rescue.stage, facts().won, facts().now.daysLate]).toEqual(['agreed', 4, 0]);
    expect(happened(rescue, names, ['demo:jonas', 'demo:priya', 'demo:leo', 'demo:mei']).map((e) => e.kind).reverse()).toEqual(['late', 'asked', 'yes', 'if', 'asked', 'yes', 'yes']);

    const before = await ok(d, 'preview', { rescue: rescue.id });
    expect([before.conflicts, before.edits.some((e) => e.field === 'skip')]).toEqual([[], true]);
    const saved = await ok(d, 'save', { rescue: rescue.id, version: rescue.version });
    expect([saved.rescue.stage, saved.edits]).toEqual(['saved', before.edits]);
    const undone = await ok(d, 'undo', { rescue: rescue.id, version: saved.rescue.version });
    expect(undone.conflicts).toEqual([]);
    expect(d.rescue).toBeNull();
    const again = dash(await opened(d, plan.id));
    expect(again.read.rescue).toBeNull();
    expect(again.read.plan.tasks).toEqual(first.read.plan.tasks);
    expect(await removeSample(b, () => undefined, { wait })).toEqual({ ok: true, data: {} });
  });

  it('keeps a yes when somebody else says no, asks the people the next plan needs, and is still there after a reload', async () => {
    const b = make(), plan = await sample(b), d = new Desk(b, box(), {}, 0);
    let { rescue } = await ask(d, await opened(d, plan));
    rescue = await answer(d, rescue, 'demo:jonas');
    rescue = await answer(d, rescue, 'demo:priya', { verdict: 'no', reason: 'The artwork needs both rounds.' });
    expect([rescue.stage, people(rescue)]).toEqual(['asking', ['leo', 'tomas']]);
    const yes = (r: Rescue) => r.answers.filter((a) => a.verdict === 'yes').map((a) => a.person);
    expect(yes(rescue)).toEqual(['demo:jonas']);
    const later = dash(await opened(new Desk(b, box(), {}, 0), plan));
    expect(later.read.rescue).toEqual(rescue);
    expect(later.slip).toEqual(rescue.slip);
    const facts = factsOf(later.read.plan, withOthers(later.slip, later.read.noticed), rescue.chosen, rescue.options, rescue.answers, true);
    expect(peopleOf(facts).filter((r) => r.status === 'yes').map((r) => r.person)).toEqual(['demo:jonas']);
    rescue = await answer(b, await answer(b, rescue, 'demo:tomas'), 'demo:leo');
    expect(rescue.stage).toBe('agreed');
  });
});

describe('the sample, when something gets in the way', () => {
  const titles = (j: Jira) => [...j.jira.issues.values()].map((i) => i.summary);
  it('goes on where it stopped after the page was closed halfway, and makes nothing twice', async () => {
    const j = jira(), b = j.at('boss');
    await ok(b, 'addSample', { projectKey: 'KET' });
    j.jira.fail((r) => r.path.includes('issueLink'), { status: 500 }, 40);
    expect(await addSample(b, 'KET', () => undefined, { wait })).toMatchObject({ ok: false, problem: { code: 'jira-down' } });
    expect((await ok(b, 'setup', {})).plans).toEqual([]);
    j.jira.heal();
    await sample(b);
    expect(new Set(titles(j)).size).toBe(28);
    expect(titles(j)).toHaveLength(28);
  });
  it('survives a lost answer', async () => {
    const j = jira(), b = j.at('boss');
    j.lose('addSample', true); j.lose('addSample');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await sample(b);
    expect(titles(j)).toHaveLength(28);
    vi.restoreAllMocks();
  });
  it('finishes a removal that was interrupted before it adds a new one', async () => {
    const j = jira(), b = j.at('boss');
    await sample(b);
    j.jira.fail((r) => r.method === 'DELETE' && r.path.includes('/issue/KET-2'), { status: 500 }, 40);
    expect((await removeSample(b, () => undefined, { wait })).ok).toBe(false);
    j.jira.heal();
    expect(await b.call('addSample', { projectKey: 'KET' })).toMatchObject({ ok: false, problem: { text: expect.stringMatching(/is being removed right now/) } });
    await sample(b);
    expect(titles(j)).toHaveLength(28);
  });
  it('tells what it left in Jira, and counts that as removed', async () => {
    const j = jira(), b = j.at('boss');
    await sample(b);
    j.jira.get('KET-3').subtasks = true;
    expect(await removeSample(b, () => undefined, { wait })).toEqual({ ok: true, data: { note: expect.stringMatching(/^The sample is gone, except KET-3/) } });
  });
  it('gives up when nothing moves any more, instead of turning for ever', async () => {
    const stuck = { call: async () => ({ ok: true, data: { plan: 'p', made: 10, total: 74, left: 3, removed: 0 } }) } as unknown as Backend;
    expect(await addSample(stuck, 'KET', () => undefined, { wait })).toMatchObject({ ok: false, problem: { text: expect.stringContaining('goes on where it stopped') } });
    expect(await removeSample(stuck, () => undefined, { wait })).toMatchObject({ ok: false });
  });
  it('says what is missing to somebody who may not create tasks', async () => {
    const j = jira((s) => { s.jira.projects.get('KET')!.cant.set('boss', new Set(['CREATE_ISSUES'])); });
    expect(await addSample(j.at('boss'), 'KET', () => undefined, { wait })).toMatchObject({ ok: false, problem: { code: 'not-allowed', text: expect.stringContaining('create tasks') } });
  });
  it('launches on the day that was asked for', async () => {
    const b = jira().at('boss');
    await addSample(b, 'KET', () => undefined, { wait, launch: '2027-03-18' });
    expect((await ok(b, 'setup', {})).plans[0].date).toBe('2027-03-18');
  });
});

describe('what the desk does for the dashboard', () => {
  it('has the plans ready when the dashboard appears, and after dropping or undoing', async () => {
    const j = jira(), b = j.at('boss'), plan = await sample(b), d = new Desk(b, box(), {}, 0), first = await opened(d, plan);
    const count = () => j.calls.filter((c) => c === 'tryslip').length;
    expect(count()).toBe(1);
    const { rescue } = await ask(d, first);
    expect(count()).toBe(1);
    await ok(d, 'drop', { rescue: rescue.id, version: rescue.version });
    expect(count()).toBe(2);
    await ok(d, 'tryslip', { plan, slip: rescue.slip });
    expect(count()).toBe(2);
    // An old answer is not used a second time.
    await ok(d, 'tryslip', { plan, slip: rescue.slip });
    expect(count()).toBe(3);
  });
  it('asks once when somebody clicks through the days, for the last one', async () => {
    const j = jira(), b = j.at('boss'), plan = await sample(b), d = new Desk(b, box(), {}, 5), { slip } = dash(await opened(d, plan)), before = j.calls.length;
    const all = await Promise.all([5, 6, 7].map((days) => ok(d, 'tryslip', { plan, slip: { ...slip, days } })));
    expect(j.calls.length - before).toBe(1);
    expect(all.map((r) => (r.result.kind === 'on-track' ? 0 : r.result.without.daysLate))).toEqual([7, 7, 7]);
  });
  it('shows a saved plan as people agreed to it in the same tab, and as a list of changes anywhere else', async () => {
    const j = jira(), b = j.at('boss'), plan = await sample(b), tab = box(), d = new Desk(b, tab, {}, 0), first = dash(await opened(d, plan));
    let { rescue } = await ask(d, first);
    for (const p of ['jonas', 'priya', 'leo']) rescue = await answer(d, rescue, `demo:${p}`);
    const { edits, rescue: saved } = await ok(d, 'save', { rescue: rescue.id, version: rescue.version });
    const same = dash(await opened(new Desk(b, tab, {}, 0), plan));
    expect(same.read.plan).toEqual(first.read.plan);
    expect(same.read.rescue).toEqual(saved);
    expect(factsOf(same.read.plan, [same.slip], saved.chosen, saved.options, saved.answers, true).now.daysLate).toBe(0);
    const other = await opened(new Desk(b, box(), {}, 0), plan);
    expect(other).toMatchObject({ at: 'saved', edits, rescue: { id: rescue.id, stage: 'saved' } });
    // A skipped task has left the plan by now. That is why the dashboard can't be drawn from Jira.
    expect(other.read.plan.tasks.length).toBe(first.read.plan.tasks.length - 1);
    expect(dash(await opened(new Desk(b, tab, {}, 0), plan, true, { fresh: true })).read.rescue).toBeNull();
  });
  it('names the tasks that undo left alone', async () => {
    const j = jira(), b = j.at('boss'), plan = await sample(b), kept: string[][] = [], d = new Desk(b, box(), { kept: (t) => kept.push(t) }, 0);
    let { rescue } = await ask(d, await opened(d, plan));
    for (const p of ['jonas', 'priya', 'leo']) rescue = await answer(d, rescue, `demo:${p}`);
    const { edits, rescue: saved } = await ok(d, 'save', { rescue: rescue.id, version: rescue.version }), moved = edits.find((e) => e.field === 'end')!.task;
    j.jira.get(moved).due = '2027-03-01';
    await ok(d, 'undo', { rescue: saved.id, version: saved.version });
    expect(kept).toEqual([[moved]]);
  });
  it('gives the screen the problem when Jira is down, with nothing lost', async () => {
    const j = jira(), b = j.at('boss'), plan = await sample(b), d = new Desk(b, box(), {}, 0);
    j.jira.fail(() => true, { status: 503 }, 500);
    expect(await d.open(plan, true)).toMatchObject({ ok: false, problem: { code: 'jira-down', text: expect.stringMatching(/Jira didn't answer/) } });
    j.jira.heal();
    expect((await d.open(plan, true)).ok).toBe(true);
  });
});

describe('a real project', () => {
  const plan = async (b: Backend, date = '2027-01-20') => (await ok(b, 'createPlan', { title: 'New menu', date })).id;
  it('says that all is well when nothing is late, instead of inventing a delay', async () => {
    const b = jira(five).at('boss');
    expect(await opened(new Desk(b, box(), {}, 0), await plan(b), false)).toMatchObject({ at: 'calm' });
  });
  it('shows the noticed delay that moves the date the most, and counts the others too', async () => {
    const j = jira((s) => { five(s); s.jira.task('KET-6', { summary: 'Order napkins', start: '2027-01-05', due: '2027-01-06' }); }), b = j.at('boss'), id = await plan(b);
    j.jira.get('KET-6').due = '2027-01-15'; j.jira.get('KET-1').due = '2027-01-08'; j.jira.get('KET-3').due = '2027-01-18';
    const d = new Desk(b, box(), {}, 0), { read, slip } = dash(await opened(d, id, false));
    expect(read.noticed.map((s) => s.task)).toEqual(['KET-6', 'KET-1', 'KET-3']);
    expect(slip.task).toBe('KET-1');
    const { result } = await ok(d, 'tryslip', { plan: id, slip });
    if (result.kind === 'on-track') throw new Error('this is late');
    // The page's own sum has to be the app's.
    const facts = factsOf(read.plan, withOthers(slip, read.noticed), null, [], [], false);
    expect([facts.without.finish, facts.without.daysLate]).toEqual([result.without.finish, result.without.daysLate]);
    expect(factsOf(read.plan, [slip], null, [], [], false).without.daysLate).toBeLessThan(result.without.daysLate);
  });
  it.each([['the person who tries it', 'boss'], ['nobody', null]])('finds the way from "no plan works" to saved, with tasks that belong to %s', async (_, owner) => {
    const j = jira((s) => five(s, owner)), b = j.at('boss'), id = await plan(b), slip = { task: 'KET-2', days: 2 }, d = new Desk(b, box(), {}, 0);
    const read = await ok(b, 'readPlan', { plan: id });
    expect(read.options).toEqual([]);
    dash({ ...(await d.look(read, slip) as { data: Opened }).data });
    const { result } = await ok(d, 'tryslip', { plan: id, slip });
    if (result.kind !== 'impossible') throw new Error(`expected impossible, got ${result.kind}`);
    expect(result.wouldHelp.length).toBeGreaterThan(0);
    const help = result.wouldHelp.find((w) => w.task !== slip.task)!;
    expect(help.person).toBe(owner);
    await ok(d, 'recordOption', { task: help.task, change: { kind: 'shorten', task: help.task, days: help.needDays }, hurt: 2, loses: 'One tasting' });
    const { rescue } = await ask(d, { at: 'dashboard', read, slip });
    // The one who is asked is the owner. A task without one goes to whoever wrote the change down.
    expect(open(rescue)).toEqual([{ option: rescue.options[0].id, person: 'boss' }]);
    const panel = await ok(j.at('boss', { task: help.task }), 'readTask', { task: help.task });
    expect(panel.question?.option.id).toBe(rescue.options[0].id);
    const agreed = await answer(d, rescue, 'boss');
    expect(agreed.stage).toBe('agreed');
    const saved = await ok(d, 'save', { rescue: agreed.id, version: agreed.version });
    expect([saved.rescue.stage, saved.edits.length > 0]).toEqual(['saved', true]);
    expect(j.jira.get('KET-5').due).toBe('2027-01-20');
  });
  it('opens and works out a plan with 400 tasks in time', async () => {
    const j = jira((s) => { five(s); s.jira.person('zoe', 'Zoe').person('ann', 'Ann'); for (let i = 6; i <= 400; i++) s.jira.task(`KET-${i}`, { summary: `Small job ${i}`, assignee: i % 2 ? 'zoe' : 'ann', start: '2027-01-11', due: '2027-01-12', blockedBy: i % 7 ? [] : [`KET-${i - 3}`] }); });
    const b = j.at('boss'), id = await plan(b);
    j.jira.get('KET-2').due = '2027-01-14';
    const from = performance.now(), { read, slip } = dash(await opened(new Desk(b, box(), {}, 0), id, false)), names = namesOf(read.plan);
    expect(read.plan.tasks).toHaveLength(400);
    const facts = factsOf(read.plan, withOthers(slip, read.noticed), null, [], [], false);
    expect(chainOf(read.plan, slip, facts, 'New menu').steps.at(-1)!.left).toBe(2);
    expect(names.task('KET-2')).toBe('“Agree the prices”');
    expect(performance.now() - from).toBeLessThan(6000);
    expect(Buffer.byteLength(JSON.stringify(read))).toBeLessThan(1_000_000);
  });
  it('gives somebody with a partial view a first delay they can see, or none', async () => {
    const j = jira((s) => { five(s); s.jira.person('dan', 'Dan'); }), boss = j.at('boss'), id = await plan(boss);
    j.jira.get('KET-2').due = '2027-01-14'; j.jira.get('KET-2').hiddenFrom = new Set(['dan']);
    const read = await ok(j.at('dan'), 'readPlan', { plan: id });
    expect(read.incomplete).toMatch(/incomplete/);
    expect(JSON.stringify(read)).not.toMatch(/KET-2|Agree the prices/);
    expect(firstSlip(read, false)).toBeNull();
  });
});

describe('the delay the sample opens with', () => {
  const told = (o: Opened) => { const { read, slip } = dash(o); return [read.plan.tasks.find((t) => t.id === slip.task)!.title, slip.days]; };
  const add = async (b: Backend, launch?: string) => { const r = await addSample(b, 'KET', () => undefined, { launch, wait }); if (!r.ok) throw new Error(r.problem.text); return r.data.plan; };
  const task = (j: Jira, summary: string) => [...j.jira.issues.values()].find((i) => i.summary === summary)!;

  for (const [when, launch] of [['the usual launch day', undefined], ['a launch day in March', '2027-03-18']] as const) {
    for (const [where, make] of Object.entries(backends)) it(`is its own story on ${where}, with ${when}`, async () => {
      const b = make(); expect(told(await opened(new Desk(b, box(), {}, 0), await add(b, launch)))).toEqual(['Print the boxes', 4]);
    });
  }
  // Seen in a real project: the artwork was not in progress, and being the longest task it took the story's place.
  it('is its own story with a launch day in March when the artwork has not been started', async () => {
    const j = jira(), b = j.at('boss'), plan = await add(b, '2027-03-18'); task(j, 'Box artwork').status = 'todo';
    expect(firstTry((await ok(b, 'readPlan', { plan })).plan)).toEqual({ task: task(j, 'Box artwork').key, days: 6 });
    expect(told(await opened(new Desk(b, box(), {}, 0), plan))).toEqual(['Print the boxes', 4]);
  });
  // With the usual launch day the artwork should be under way by now. If it isn't, that is a real delay.
  it('is a real delay when a task should have been started by now and moves the date', async () => {
    const j = jira(), b = j.at('boss'), plan = await add(b); task(j, 'Box artwork').status = 'todo';
    expect(told(await opened(new Desk(b, box(), {}, 0), plan))).toEqual(['Box artwork', 1]);
  });
  it('is still its own story when that task has been started', async () => {
    const j = jira(), b = j.at('boss'), plan = await add(b, '2027-03-18');
    task(j, 'Print the boxes').status = 'doing';
    expect(told(await opened(new Desk(b, box(), {}, 0), plan))).toEqual(['Print the boxes', 4]);
  });
  it.each([['renamed', (j: Jira) => { task(j, 'Print the boxes').summary = 'Print all boxes'; }], ['finished', (j: Jira) => { task(j, 'Print the boxes').status = 'done'; }]])('is another sensible one when that task was %s', async (_, change) => {
    const j = jira(), b = j.at('boss'), plan = await add(b, '2027-03-18'); change(j);
    const first = dash(await opened(new Desk(b, box(), {}, 0), plan));
    expect(first.slip).toEqual(firstTry(first.read.plan)); expect(first.slip.task).not.toBe(task(j, 'Print the boxes')?.key);
  });
  it('is a real delay when a task got a later date in Jira and moves the launch', async () => {
    const j = jira(), b = j.at('boss'), plan = await add(b, '2027-03-18');
    const pack = task(j, 'Pack 500 kettles'); pack.due = '2027-03-17';
    const first = dash(await opened(new Desk(b, box(), {}, 0), plan));
    expect(first.read.noticed.map((s) => s.task)).toContain(pack.key); expect(told(first)[0]).toBe('Pack 500 kettles');
  });
});

it('without the right to delete tasks, the sample can be added, removed and added again', async () => {
  const j = jira((x) => { x.jira.projects.get('KET')!.cant = new Map([['boss', new Set(['DELETE_ISSUES'])]]); }), b = j.at('boss');
  expect((await ok(b, 'setup', {})).cantRemove).toMatch(/stay in Jira/);
  await sample(b);
  const gone = await removeSample(b, () => undefined, { wait });
  expect(gone.ok && gone.data.note).toMatch(/^The sample is gone from Still On, but 28 sample tasks stay in Jira: KET-1 to KET-28\./);
  expect(j.jira.issues.size).toBe(28); expect((await ok(b, 'setup', {})).plans).toEqual([]);
  await sample(b); expect((await ok(b, 'setup', {})).plans).toHaveLength(1);
});
