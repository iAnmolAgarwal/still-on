/** The only file that calls the calculation core. */
import { repair, scheduleFor, suggestOptions, tidyPlan, workingDaysBetween, type Answer, type Calendar, type Day, type FinishedTask, type LoosePlan, type Option, type Plan, type RepairResult, type Slip } from '../core/index';

export { agreement, firstLaunchDay, PlanError, sampleLaunch, type PlanNote, type Sample } from '../core/index';
export const tidy = (plan: LoosePlan) => tidyPlan(plan);
export const solve = (plan: Plan, slips: Slip[], options: Option[], answers: Answer[]): RepairResult => repair({ plan, slips: slips.filter((s) => s.days !== 0), options, answers });

/** By how many working days the date is missed if nobody changes anything. Much cheaper than looking for repairs. */
export const daysMissed = (plan: Plan, slips: Slip[]): number => scheduleFor(plan, slips.filter((s) => s.days !== 0)).daysLate;

/** Whether the date holds, and every other date the plan protects as well. */
export function allDatesHold(plan: Plan, slips: Slip[]): boolean {
  const { daysLate, alsoLate } = scheduleFor(plan, slips.filter((s) => s.days !== 0));
  return daysLate === 0 && !alsoLate.length;
}

const nextDay = (day: Day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
/** Working days after `from`, up to and including `to`. */
export const workdays = (calendar: Calendar, from: Day, to: Day) => (to <= from ? 0 : workingDaysBetween(calendar, nextDay(from), to));

/** Finished work as Jira shows it. `kinds` are its components and kind of work, `title` the fallback. */
export interface Finished { id: string; title: string; owner: string | null; days: number; kinds: string[] }

const COMMON = new Set(['and', 'the', 'for', 'with', 'from', 'into', 'our', 'your', 'new', 'all', 'task']);
const wordsOf = (title: string) => new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !COMMON.has(w) && !/^\d+$/.test(w)));
/** At least half of the shorter title's words are in the other one, and at least two unless there is only one. */
function alike(x: Set<string>, y: Set<string>): boolean {
  const shared = [...x].filter((w) => y.has(w)).length;
  const shorter = Math.min(x.size, y.size);
  return shared >= Math.min(2, shorter) && shared > 0 && shared * 2 >= shorter;
}
interface Work { words: Set<string>; kinds: string[] }
const sameKind = (a: Work, b: Work) => (a.kinds.length && b.kinds.length ? a.kinds.some((k) => b.kinds.includes(k)) : alike(a.words, b.words));

/**
 * The core compares tasks by one word for the kind of work. Jira has no such field, so each open task gets
 * its own word here, and every finished task that resembles it is listed under that word.
 */
export function suggestions(plan: Plan, slips: Slip[], history: Finished[], kindsOf: (task: string) => string[], known: Option[]): Option[] {
  const open = plan.tasks.filter((t) => t.status !== 'done');
  const past = history.map((h) => ({ ...h, words: wordsOf(h.title) }));
  const like = (t: { id: string; title: string }) => { const work = { words: wordsOf(t.title), kinds: kindsOf(t.id) }; return past.filter((h) => h.id !== t.id && sameKind(h, work)); };
  const finished: FinishedTask[] = open.flatMap((t) => like(t).map(({ id, title, owner, days }) => ({ id, title, owner, days, type: t.id })));
  return suggestOptions({ plan: { ...plan, tasks: plan.tasks.map((t) => ({ ...t, type: t.id })) }, slips, finished, known });
}
