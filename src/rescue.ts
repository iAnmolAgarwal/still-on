/** What a rescue is allowed to do next, and what Jira must look like when it is saved. No calls to Jira here. */
import type { Displaced, RescueStage } from '../core/api';
import type { Answer, Option, Plan, Repair, RepairResult, Slip, TaskId } from '../core/types';
import type { Fact, RescueRecord, TaskEdit } from './records';
import { factsOf, notice, type View } from './plan';
import { agreement, solve } from './engine';
import { tasksIn } from './hide';
import { same } from './same';
import { whoToAsk } from './valid';
import { changeText, clean, daysText, namesFrom, optionText, type Names } from './words';

/** The slip people are looking at, plus everything else that is late, so no lateness is left out of the sum. */
export function allSlips(view: View, slip: Slip): Slip[] {
  return [slip, ...notice(view).filter((s) => s.task !== slip.task)];
}

/** Recorded and suggested options plus every offer. Offers live in the answers, because the core puts them in place itself. */
export const everyOption = (r: { options: Option[]; answers: Answer[] }): Option[] => [...r.options, ...r.answers.flatMap((a) => (a.verdict === 'counter' ? [a.offer] : []))];
export const waitingFor = (r: RescueRecord) => (r.chosen ? agreement(r.chosen, r.options, r.answers).waiting : []);

/** The open question on this task, if there is one. The label on the task and the panel behind it both go by this. */
export const questionOn = (r: RescueRecord | null | undefined, task: TaskId, person?: string): Option | undefined => {
  if (r?.stage !== 'asking') return undefined;
  const waiting = waitingFor(r);
  const about = everyOption(r).filter((o) => tasksIn(o.change).includes(task) && waiting.some((w) => w.option === o.id));
  // A task can have two questions for two people. Each one gets their own first.
  return about.find((o) => waiting.some((w) => w.option === o.id && w.person === person)) ?? about[0];
};

/** What people were really asked: the plan they are asked about, every question already put to them, and what they answered. */
export const askedOptions = (r: RescueRecord): Option[] => everyOption(r).filter((o) => r.chosen?.options.includes(o.id) || r.asked.includes(o.id) || r.answers.some((a) => a.option === o.id));

export const mergeOptions = (first: Option[], more: Option[]) => [...first, ...more.filter((m) => !first.some((f) => f.id === m.id))];

/** Tasks whose dates, owner, status or links in Jira differ from what the rescue was calculated from, and tasks it didn't know. */
export function changedTasks(before: Record<TaskId, Fact>, view: View): TaskId[] {
  const now = factsOf(view);
  // Finished work holds nobody up, so it may come and go.
  const matters = (f: Fact | undefined) => !!f && f.status !== 'done' && !f.skipped;
  return [...Object.keys(before).filter((k) => !same(before[k], now[k]) && (now[k] || matters(before[k]))), ...Object.keys(now).filter((k) => !before[k] && matters(now[k]))].sort();
}

const MOST_LINES = 10;
const STATUS = { todo: 'to do', doing: 'in progress', done: 'done' } as Record<string, string>;
const says = (f: Fact | undefined, names: Names) => (f ? [`${f.start ?? '?'} to ${f.end ?? '?'}`, names.person(f.owner), f.skipped ? 'skipped' : STATUS[f.status] ?? f.status].join(', ') : 'no longer there');

/**
 * Jira moved on after people answered. Only agreements about a task that changed are dropped; for a handover,
 * also when the new owner's own work changed. Everybody else's answer stays.
 */
export function catchUp(record: RescueRecord, view: View, plan: Plan, at: string): RescueRecord {
  const changed = new Set(changedTasks(record.facts, view));
  if (!changed.size) return record;
  const names = namesFrom(plan);
  const now = factsOf(view);
  const touches = (o: Option | undefined) => !!o && (tasksIn(o.change).some((k) => changed.has(k))
    || (o.change.kind === 'handover' && [...changed].some((k) => record.facts[k]?.owner === (o.change as { to: string }).to || now[k]?.owner === (o.change as { to: string }).to)));
  const every = everyOption(record);
  const optionOf = (a: Answer) => (a.verdict === 'counter' ? a.offer : every.find((o) => o.id === a.option));
  const direct = record.answers.filter((a) => a.verdict !== 'no' && (touches(optionOf(a)) || touches(every.find((o) => o.id === a.option))));
  // An offer that is gone takes along the answers to it, and offers that were made on condition of it, and so on.
  const lost = new Set<string>();
  let dropped = direct;
  for (let known = -1; known < lost.size;) {
    known = lost.size;
    dropped.forEach((a) => { if (a.verdict === 'counter') lost.add(a.offer.id); });
    dropped = record.answers.filter((a) => direct.includes(a) || lost.has(a.option) || (a.verdict === 'counter' && a.offer.onlyWith?.some((id) => lost.has(id))));
  }
  const moved = notice(view).find((s) => s.task === record.slip.task);
  const keys = [...changed];
  // After a change to many tasks at once, a line for each would tell nobody anything.
  const log: RescueRecord['log'] = keys.length > MOST_LINES ? [{ at, who: 'plan-b', tasks: keys, text: `${keys.length} tasks changed in Jira: ${keys.slice(0, MOST_LINES).join(', ')} and ${keys.length - MOST_LINES} more.` }] : keys.map((k) => ({ at, who: 'plan-b', tasks: [k], text: record.facts[k] ? `${names.task(k)} changed in Jira: ${says(record.facts[k], names)} → ${says(now[k], names)}.` : `${names.task(k)} is new in this plan: ${says(now[k], names)}.` }));
  // No name in what is stored: account ids are all Still On keeps about people, and Jira gives the names when somebody looks.
  for (const a of dropped) {
    const option = optionOf(a)!;
    log.push({ at, who: 'plan-b', tasks: tasksIn(option.change), text: `An earlier yes no longer counts, because it was about a task that changed: ${changeText(option.change, names)}.` });
  }
  const gone = new Set(dropped.flatMap((a) => [a.option, ...(a.verdict === 'counter' ? [a.offer.id] : [])]));
  // Whoever has the task now is the one to ask, not whoever had it when the option was written down.
  const options = record.options.map((o) => {
    const ask = tasksIn(o.change).some((k) => changed.has(k)) ? whoToAsk(o.change, plan, o.ask) : o.ask;
    if (sameSet(ask, o.ask)) return o;
    gone.add(o.id);
    return { ...o, ask };
  });
  return {
    ...record,
    options,
    facts: factsOf(view),
    slip: moved && moved.days !== record.slip.days ? { ...moved, ...(record.slip.reason ? { reason: record.slip.reason } : {}) } : record.slip,
    answers: record.answers.filter((a) => !dropped.includes(a)),
    asked: record.asked.filter((id) => !gone.has(id)),
    log: [...record.log, ...log],
  };
}

/** Works out the best plan again and what that means for the rescue. */
export function recalculate(record: RescueRecord, view: View, plan: Plan, at: string): { record: RescueRecord; result: RepairResult } {
  const result = solve(plan, allSlips(view, record.slip), record.options, record.answers);
  const chosen = pick(result, record.chosen);
  const stage: RescueStage = !chosen ? 'choosing' : chosen.toAsk.length ? 'asking' : 'agreed';
  const names = namesFrom(plan);
  const log = [...record.log];
  const unchanged = chosen && record.chosen && sameSet(chosen.options, record.chosen.options);
  if (result.kind === 'on-track') log.push({ at, who: 'plan-b', text: 'Your date holds now without any change.' });
  else if (!chosen) log.push({ at, who: 'plan-b', text: `With what people have offered, no plan makes your date any more.${result.kind === 'impossible' ? ` The earliest you can finish is ${result.earliest}.` : ''}` });
  else if (!unchanged) {
    const about = everyOption(record).filter((o) => chosen.options.includes(o.id));
    log.push({ at, who: 'plan-b', tasks: about.flatMap((o) => tasksIn(o.change)), text: `The best plan is now: ${about.map((o) => optionText(o, names)).join('; ')}.` });
  }
  if (stage === 'agreed' && record.stage !== 'agreed') log.push({ at, who: 'plan-b', text: 'Everybody has agreed. Nothing in Jira changes until somebody saves.' });
  return { record: { ...record, chosen, stage, log }, result };
}
/** The rescue as it would stand if somebody touched it now: Jira's changes taken in, and calculated again if there were any. */
export function upToDate(record: RescueRecord, view: View, plan: Plan, at: string): RescueRecord {
  const current = catchUp(record, view, plan, at);
  return current === record ? record : recalculate(current, view, plan, at).record;
}
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** Stay with the plan people are being asked about if it still works, then with one of the same kind, then the cheapest. */
export function pick(result: RepairResult, before: Repair | null): Repair | null {
  if (result.kind !== 'plans') return null;
  return result.repairs.find((r) => before && sameSet(r.options, before.options))
    ?? result.repairs.find((r) => before && r.styles.some((s) => before.styles.includes(s)))
    ?? result.repairs[0] ?? null;
}

/** What has to change in Jira so that it says what was agreed. Tasks without a date in a field never get one invented. */
export function editsFor(record: RescueRecord, view: View, plan: Plan): TaskEdit[] {
  if (!record.chosen) return [];
  const edits: TaskEdit[] = [];
  const pushed = new Set(allSlips(view, record.slip).map((s) => s.task));
  const add = (task: TaskId, field: TaskEdit['field'], from: string | null, to: string | null) => { if (from !== to) edits.push({ task, field, from, to }); };
  for (const task of plan.tasks) {
    const slot = record.chosen.schedule[task.id];
    const seen = view.tasks.get(task.id);
    if (!slot || !seen || seen.status === 'done') continue;
    if (slot.skipped) { add(task.id, 'skip', null, 'skipped'); continue; }
    add(task.id, 'owner', seen.owner, slot.owner);
    // Nothing moved, so odd dates in Jira stay as somebody typed them.
    if (!pushed.has(task.id) && slot.start === task.start && slot.end === task.end) continue;
    if (seen.start !== null) add(task.id, 'start', seen.start, slot.start);
    if (seen.end !== null) add(task.id, 'end', seen.end, slot.end);
  }
  for (const id of record.chosen.options) {
    const change = everyOption(record).find((o) => o.id === id)?.change;
    if (change?.kind === 'overlap') add(change.task, 'link', change.before, null);
  }
  return edits;
}

const carried = (record: RescueRecord) => everyOption(record).filter((o) => record.chosen?.options.includes(o.id));
const agreedTo = (record: RescueRecord, o: Option) => record.answers.filter((a) => (a.verdict === 'yes' && a.option === o.id) || (a.verdict === 'counter' && a.offer.id === o.id));
/** Who agreed to a change of this very task. */
export const agreedHere = (record: RescueRecord, names: Names, task: TaskId) => [...new Set(carried(record).filter((o) => o.change.task === task).flatMap((o) => agreedTo(record, o)).map((a) => names.person(a.person)))];
/** Who agreed to what, for the record. */
export function agreements(record: RescueRecord, names: Names): string[] {
  return carried(record).flatMap((o) => agreedTo(record, o).map((a) => `${names.person(a.person)} agreed on ${a.at.slice(0, 10)}: ${optionText(o, names)}${a.verdict === 'counter' ? ' (their own offer)' : ''}`));
}

export function displacedBy(repair: Repair, plan: Plan): Displaced[] {
  return plan.tasks.filter((t) => t.project !== plan.goal.project && t.status !== 'done').flatMap((t) => {
    const slot = repair.schedule[t.id];
    return slot && !slot.skipped && slot.end > t.end ? [{ repair: repair.id, task: t.id, title: t.title, project: t.project, owner: slot.owner, from: { start: t.start, end: t.end }, to: { start: slot.start, end: slot.end } }] : [];
  });
}

export const slipText = (slip: Slip, names: Names) => `${names.task(slip.task)} is ${daysText(slip.days)} late${slip.reason ? ` (${clean(slip.reason)})` : ''}`;
