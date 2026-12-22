import { buildModel, nameOf } from './model';
import { Scheduler } from './schedule';
import type { Evidence, Option, PersonId, Plan, Slip, TaskId } from './types';

/** A task that is done, with the working days it really took. */
export interface FinishedTask { id: TaskId; title: string; type: string; owner: PersonId | null; days: number; url?: string }

/** Fewer finished tasks than this say nothing about the next one. */
export const ENOUGH_TASKS = 3;
/** A shorter time counts only if at least this share of them stayed within it. */
export const USUAL_SHARE = 0.75;
/** "Nothing waits for it" means something only if at least this share of the open tasks has links. */
export const LINKS_IN_USE = 0.5;
/** More questions than this and nobody reads them. */
export const MOST_QUESTIONS = 6;

export interface EvidenceInput {
  plan: Plan;
  slips?: Slip[];
  finished: FinishedTask[];
  /** All options already recorded, also refused ones, so nobody is asked the same thing twice. */
  known?: Option[];
}

/** Options nobody recorded, as questions, each with the finished tasks or links it rests on. */
export function suggestOptions({ plan, slips = [], finished, known = [] }: EvidenceInput): Option[] {
  const m = buildModel(plan, slips);
  const s = new Scheduler(m);
  s.load([]);
  s.place(0);
  const late = new Set(slips.filter((x) => x.days > 0).map((x) => x.task));
  const has = (task: TaskId, kind: Option['change']['kind']) => known.some((o) => o.change.task === task && o.change.kind === kind);
  const ofType = new Map<string, FinishedTask[]>();
  for (const f of [...finished].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (Number.isFinite(f.days) && f.days >= 1) ofType.set(f.type, [...(ofType.get(f.type) ?? []), f]);
  }
  const inGoal = new Set(m.goals[0].tasks);
  const inAnyGoal = new Set(m.goals.flatMap((g) => g.tasks));
  const blocks = new Set(m.order.flatMap((t) => m.tasks[t].blockedBy));
  const linked = m.order.filter((t) => m.tasks[t].blockedBy.length > 0 || blocks.has(m.ids[t])).length;
  const linksInUse = linked >= m.order.length * LINKS_IN_USE;
  const shorter: Option[] = [];
  const other: Option[] = [];

  for (const t of m.order) {
    const task = m.tasks[t];
    const alike = (task.type && ofType.get(task.type)) || [];
    if (inGoal.has(t) && task.owner !== null && !late.has(task.id) && !has(task.id, 'shorten') && alike.length >= ENOUGH_TASKS) {
      const took = alike.map((f) => f.days).sort((a, b) => a - b);
      const usual = Math.ceil(took[Math.ceil(took.length * USUAL_SHARE) - 1]);
      const less = m.work[t] - usual;
      if (less >= 1) {
        shorter.push({
          id: `evidence:shorten:${task.id}`, change: { kind: 'shorten', task: task.id, days: less }, ask: [task.owner], hurt: 2,
          how: `Do "${task.title}" in ${usual} working day${usual === 1 ? '' : 's'}`, loses: `the spare time in "${task.title}"`, source: 'evidence',
          evidence: [{ text: `${list(alike.map((f) => f.id))} were the same kind of work and took ${list(alike.map((f) => String(f.days)))} working days. ${task.id} is planned for ${m.work[t]}. Would ${usual} be enough?`, tasks: alike.map((f) => f.id) }],
        });
      }
    }
    if (inGoal.has(t) && task.owner !== null && !m.doing[t] && !has(task.id, 'handover')) {
      const best = plan.people
        .filter((p) => p.id !== task.owner && free(p.id, t))
        .map((p) => ({ p, did: alike.filter((f) => f.owner === p.id) }))
        .filter(({ did }) => did.length >= ENOUGH_TASKS)
        .sort((a, b) => b.did.length - a.did.length || (a.p.id < b.p.id ? -1 : 1))[0];
      if (best) {
        other.push({
          id: `evidence:handover:${task.id}`, change: { kind: 'handover', task: task.id, to: best.p.id }, ask: [best.p.id, task.owner], hurt: 3,
          how: `Let ${best.p.name} do "${task.title}"`, loses: `the free days ${best.p.name} has then`, source: 'evidence',
          evidence: [{ text: `${best.p.name} finished ${list(best.did.map((f) => f.id))}, the same kind of work, and has nothing else planned on the days of ${task.id}. Could ${best.p.name} take it over from ${nameOf(m, task.owner)}?`, tasks: best.did.map((f) => f.id) }],
        });
      }
    }
    if (linksInUse && !inAnyGoal.has(t) && !blocks.has(task.id) && !m.doing[t] && task.owner !== null && !has(task.id, 'skip')) {
      const text: Evidence = { text: `No other task waits for ${task.id}, and no date depends on it. Does it have to happen?`, tasks: [task.id] };
      other.push({
        id: `evidence:skip:${task.id}`, change: { kind: 'skip', task: task.id }, ask: [task.owner], hurt: 3,
        how: `Drop "${task.title}"`, loses: `"${task.title}"`, source: 'evidence', evidence: [text],
      });
    }
  }
  return [...shorter, ...other].slice(0, MOST_QUESTIONS);

  /** Not away and without other work, on the days this task is planned and on the days it would now happen. */
  function free(person: PersonId, t: number): boolean {
    const p = m.person.get(person)!;
    const spans = [[m.start[t], m.end[t]], [s.begin[t], s.finish[t]]];
    return spans.every(([from, to]) =>
      m.calendar[p].count(from, to) === m.everyone.count(from, to)
      && m.order.every((o) => m.owner[o] !== p || s.finish[o] < from || s.begin[o] > to));
  }
}

function list(words: string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}
