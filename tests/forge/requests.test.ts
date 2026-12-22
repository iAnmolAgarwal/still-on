/**
 * What a person waits for. `jira` and `storage` are requests; `waits` is how many times in a row the function
 * waits, because ten requests at the same time take about as long as one.
 */
import { afterAll, expect, it } from 'vitest';
import * as ai from '../../src/ai';
import { handle } from '../../src/calls';
import type { Caller } from '../../src/ports';
import { onIssueChange } from '../../src/watch';
import type { Site } from './fake';
import { allAgree, late, launch, ok } from './launch';

type Cost = { jira: number; storage: number; waits: number };
const table: [string, Cost][] = [];
/** Jira requests, storage requests, waits. More than this is a mistake; if a change needs more, say so here. */
const EXPECTED: Record<string, [number, number, number]> = {
  'project: open': [9, 6, 7],
  'project: try a slip': [8, 4, 5],
  'project: start asking': [11, 10, 12],
  'project: answer': [7, 7, 8],
  'project: preview': [7, 5, 6],
  'project: save': [14, 12, 18],
  'sample: open': [4, 6, 6],
  'sample: try a slip': [3, 4, 4],
  'sample: start asking': [8, 10, 11],
  'sample: answer': [3, 7, 7],
  'sample: preview': [3, 5, 5],
  'sample: save': [16, 12, 19],
  'Rovo: check a slip': [9, 6, 7],
  // Two of these ask Jira for the addresses in the reply. They are kept for an hour.
  'Rovo: confirmed start': [14, 14, 18],
  'background: one changed date': [3, 4, 5],
};
afterAll(() => { if (process.env.SHOW_REQUESTS) process.stdout.write(`${table.map(([what, c]) => `${what.padEnd(40)} ${String(c.jira).padStart(3)} Jira ${String(c.storage).padStart(3)} storage ${String(c.waits).padStart(3)} waits`).join('\n')}\n`); });

async function cost(s: Site, what: string, work: (as: (person: string, via?: Caller['via']) => Caller, world: Site['world']) => Promise<unknown>): Promise<Cost> {
  const waiting: (() => void)[] = [];
  let waits = 0;
  let over = false;
  const slow = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => { await new Promise<void>((go) => waiting.push(go)); return f(...a); };
  const world: Site['world'] = (person) => {
    const w = s.world(person);
    const { store } = w;
    return { ...w, http: slow(w.http), store: { get: slow((k) => store.get(k)), getMany: slow((k) => store.getMany(k)), set: slow((k, v) => store.set(k, v)), claim: slow((k, v) => store.claim(k, v)), remove: slow((k) => store.remove(k)), list: slow((p) => store.list(p)) } as typeof store };
  };
  const before = { jira: s.jira.log.length, storage: s.store.requests };
  const done = work((person, via = 'page') => ({ ...s.as(person, 'KET', via), world: world(person) }), world).finally(() => { over = true; });
  while (!over) {
    await new Promise(setImmediate);
    if (waiting.length) { waits += 1; waiting.splice(0).forEach((go) => go()); }
  }
  await done;
  const c = { jira: s.jira.log.slice(before.jira).filter((r) => r.product === 'jira').length, storage: s.store.requests - before.storage, waits };
  table.push([what, c]);
  expect([c.jira, c.storage, c.waits], what).toEqual(EXPECTED[what]);
  return c;
}
const must = async <C extends Parameters<typeof handle>[0]>(call: C, caller: Caller, asked: Parameters<typeof handle<C>>[2]) => {
  const reply = await handle(call, caller, asked);
  if (!reply.ok) throw new Error(`${call}: ${reply.problem.text}`);
  return reply.data;
};

it('counts a real project: five tasks, and Ben agrees to print faster', async () => {
  const l = await launch();
  await ok('readPlan', l.as('boss'), { plan: l.plan });
  await cost(l, 'project: open', async (as) => { await must('setup', as('boss'), {}); await must('readPlan', as('boss'), { plan: l.plan }); });
  await cost(l, 'project: try a slip', (as) => must('tryslip', as('boss'), { plan: l.plan, slip: late }));
  const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip: late });
  if (result.kind !== 'plans') throw new Error();
  await cost(l, 'project: start asking', (as) => must('startRescue', as('boss'), { plan: l.plan, slip: late, repair: result.repairs[0]!.id }));
  const { rescue } = await ok('readPlan', l.as('boss'), { plan: l.plan });
  await cost(l, 'project: answer', (as) => must('answer', as('ben'), { rescue: rescue!.id, version: rescue!.version, answer: { option: l.options.print.id, person: 'ben', verdict: 'yes', at: '' } }));
  await cost(l, 'project: preview', (as) => must('preview', as('boss'), { rescue: rescue!.id }));
  await cost(l, 'project: save', (as) => must('save', as('boss'), { rescue: rescue!.id, version: rescue!.version + 1 }));
});

it('counts the sample: the printer is four days late', async () => {
  const l = await launch();
  const boss = () => l.as('boss');
  let plan = '';
  for (let made = 0, total = 1; made < total;) ({ plan, made, total } = await ok('addSample', boss(), { projectKey: 'KET' }));
  const read = await ok('readPlan', boss(), { plan });
  const slip = { task: read.plan.tasks.find((t) => t.title === 'Print the boxes')!.id, days: 4 };
  await cost(l, 'sample: open', async (as) => { await must('setup', as('boss'), {}); await must('readPlan', as('boss'), { plan }); });
  await cost(l, 'sample: try a slip', (as) => must('tryslip', as('boss'), { plan, slip }));
  const { result } = await ok('tryslip', boss(), { plan, slip });
  if (result.kind !== 'plans') throw new Error();
  await cost(l, 'sample: start asking', (as) => must('startRescue', as('boss'), { plan, slip, repair: result.repairs[0]!.id }));
  let rescue = (await ok('readPlan', boss(), { plan })).rescue!;
  const option = rescue.options.find((o) => rescue.chosen!.options.includes(o.id))!;
  await cost(l, 'sample: answer', (as) => must('answer', as('boss'), { rescue: rescue.id, version: rescue.version, answer: { option: option.id, person: option.ask[0]!, verdict: 'yes', at: '' } }));
  rescue = (await ok('readPlan', boss(), { plan })).rescue!;
  rescue = await allAgree({ ...l, as: () => boss() }, rescue);
  await cost(l, 'sample: preview', (as) => must('preview', as('boss'), { rescue: rescue.id }));
  await cost(l, 'sample: save', (as) => must('save', as('boss'), { rescue: rescue.id, version: rescue.version }));
});

it('counts Rovo and the background', async () => {
  const l = await launch();
  await ok('readPlan', l.as('boss'), { plan: l.plan });
  const slip = { task: 'KET-1', workingDaysLate: 2 };
  await cost(l, 'Rovo: check a slip', (as) => ai.checkSlip(as('boss', 'ai'), slip));
  const list: any = await ai.listRepairs(l.as('boss', 'KET', 'ai'), slip);
  await cost(l, 'Rovo: confirmed start', async (as) => expect(await ai.startAsking(as('boss', 'ai'), { ...slip, repair: list.repairs[0].repair, proposal: list.repairs[0].proposal, personConfirmed: true })).toMatchObject({ ok: true }));
  const quiet = await launch();
  await ok('readPlan', quiet.as('boss'), { plan: quiet.plan });
  await cost(quiet, 'background: one changed date', (_, world) => onIssueChange(world('app'), { issue: { key: 'KET-5', fields: { project: { key: 'KET' } } }, changelog: { items: [{ field: 'duedate', fieldId: 'duedate' }] } }));
});
