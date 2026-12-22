/** A small launch that every test starts from. Monday 4 January 2027; the launch is on Friday 15 January. */
import type { Api, Call, Rescue } from '../../core/api';
import type { Answer, Change, Option } from '../../core/types';
import { handle } from '../../src/calls';
import type { Caller } from '../../src/ports';
import { site, type Site } from './fake';

export const ok = async <C extends Call>(call: C, caller: Caller, asked: Api[C]['ask']): Promise<Api[C]['reply']> => {
  const reply = await handle(call, caller, asked);
  if (!reply.ok) throw new Error(`${call} failed: ${JSON.stringify(reply.problem).slice(0, 600)}`);
  return reply.data;
};
export const problem = async <C extends Call>(call: C, caller: Caller, asked: Api[C]['ask']) => {
  const reply = await handle(call, caller, asked);
  if (reply.ok) throw new Error(`${call} should have failed: ${JSON.stringify(reply.data).slice(0, 600)}`);
  return reply.problem;
};

export function seed(): Site {
  const s = site('2027-01-04');
  s.jira.project('KET').person('anna', 'Anna').person('ben', 'Ben').person('cara', 'Cara').person('dan', 'Dan').person('boss', 'Bo');
  s.jira.task('KET-1', { summary: 'Design brochures', status: 'doing', assignee: 'anna', start: '2027-01-04', due: '2027-01-06' });
  s.jira.task('KET-2', { summary: 'Print brochures', assignee: 'ben', start: '2027-01-07', due: '2027-01-12', blockedBy: ['KET-1'] });
  s.jira.task('KET-3', { summary: 'Pack the boxes', assignee: 'cara', start: '2027-01-13', due: '2027-01-14', blockedBy: ['KET-2'] });
  s.jira.task('KET-4', { summary: 'Launch event', assignee: 'anna', start: '2027-01-15', due: '2027-01-15', blockedBy: ['KET-3'] });
  s.jira.task('KET-5', { summary: 'Order snacks', assignee: 'dan', start: '2027-01-11', due: '2027-01-12' });
  return s;
}

export interface Launch extends Site { plan: string; options: { print: Option; pack: Option; together: Option } }
export async function launch(before: (s: Site) => void = () => {}): Promise<Launch> {
  const s = seed();
  before(s);
  const { id } = await ok('createPlan', s.as('boss'), { title: 'Autumn launch', date: '2027-01-15' });
  const record = (person: string, task: string, change: Change, hurt: Option['hurt'], loses: string) => ok('recordOption', s.as(person), { task, change, hurt, loses });
  const print = await record('ben', 'KET-2', { kind: 'shorten', task: 'KET-2', days: 2 }, 2, 'Thinner paper');
  const pack = await record('cara', 'KET-3', { kind: 'shorten', task: 'KET-3', days: 1 }, 1, 'No gift wrap');
  const together = await record('cara', 'KET-3', { kind: 'overlap', task: 'KET-3', before: 'KET-2' }, 4, 'Boxes get opened twice');
  return { ...s, plan: id, options: { print, pack, together } };
}
export const late = { task: 'KET-1', days: 2 };

/** Starts asking about the repair that uses only Ben's faster print. */
export async function asking(l: Launch, slip = late): Promise<Rescue> {
  const { result } = await ok('tryslip', l.as('boss'), { plan: l.plan, slip });
  if (result.kind !== 'plans') throw new Error(`expected plans, got ${JSON.stringify(result).slice(0, 400)}`);
  return (await ok('startRescue', l.as('boss'), { plan: l.plan, slip, repair: result.repairs[0]!.id })).rescue;
}
type Said = { verdict: 'yes' } | { verdict: 'no'; reason: string } | { verdict: 'counter'; offer: Omit<Option, 'id' | 'source' | 'ask' | 'evidence'>; reason?: string };
export const say = (l: Site, rescue: Rescue, person: string, option: string, said: Said, caller = l.as(person)) =>
  ok('answer', caller, { rescue: rescue.id, version: rescue.version, answer: { option, person, at: '', ...said } as Answer });
/** Everybody who is still asked says yes. */
export async function allAgree(l: Site, rescue: Rescue, except: string[] = []): Promise<Rescue> {
  let now = rescue;
  for (let i = 0; i < 20; i++) {
    const open = [...now.options, ...now.answers.flatMap((a) => (a.verdict === 'counter' ? [a.offer] : []))]
      .filter((o) => now.chosen?.options.includes(o.id))
      .flatMap((o) => o.ask.map((person) => ({ option: o.id, person })))
      .find((q) => !except.includes(q.person) && now.chosen!.toAsk.includes(q.person) && !now.answers.some((a) => a.person === q.person && a.option === q.option));
    if (!open) return now;
    now = (await say(l, now, open.person, open.option, { verdict: 'yes' })).rescue;
  }
  return now;
}
