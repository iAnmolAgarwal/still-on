import type { Change, Day, Goal, Person, PersonId, Plan, Slip, Task, TaskId } from '../core/types';
import { PlanError, tidy, workdays, type PlanNote } from './engine';
import { fetchTasks, myPermissions, searchTasks, type Permission, type Seen } from './jira';
import { once, type Caller } from './ports';
import { addTo, plansWatching, isId, isMadeUp, isOpen, readCurrent, readPlanRecord, underWay, valueNow, writePlanRecord, type Fact, type PlanRecord, type RescueRecord, type TaskEdit } from './records';
import { same } from './same';
import { JiraRefused, stop } from './trouble';

export const MOST_TASKS = 500;
const CHAIN_ROUNDS = 5;

export function dayIn(timeZone: string, at: Date): Day {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** A plan with fresh facts from Jira, and which of them this person may see. */
export interface View {
  record: PlanRecord;
  /** The plan's latest rescue, or the one that was asked for. */
  rescue: RescueRecord | null;
  /** Everything Still On can read. Used to calculate; always passed through hide.ts before a person sees it. */
  tasks: Map<TaskId, Seen>;
  visible: Set<TaskId>;
  /** Some of the plan is somewhere this person can't look. */
  incomplete: boolean;
  /** This person can open the plan's own project. */
  inside: boolean;
  may: Set<Permission>;
  today: Day;
}

const quoted = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;

/** What a plan looks at unless somebody writes a search of their own: everything open, and what was finished lately. */
export const wholeProject = (key: string) => `project = ${quoted(key)} AND (statusCategory != Done OR updated >= -60d)`;

/** Open work of these people in other projects, from today until a while after the date. */
function elsewhereJql(owners: PersonId[], today: Day, except: string | null) {
  return `assignee in (${owners.map(quoted).join(', ')}) AND statusCategory != Done${except ? ` AND project != ${quoted(except)}` : ''} AND duedate >= ${quoted(today)} ORDER BY duedate ASC`;
}
/** Jira refuses a search that names a project the caller can't open. */
const unlessRefused = <T>(work: Promise<T>, otherwise: () => T | Promise<T>): Promise<T> => work.catch((error) => {
  if (error instanceof JiraRefused && !error.busy) return otherwise();
  throw error;
});
const NOTHING = { tasks: [] as Seen[], more: false };

/**
 * Reads the plan twice, as the person and as the app. The difference between the two is what the person
 * may not see: it takes part in the calculation, and shows up only as "this picture is incomplete".
 * With `insideOnly`, somebody who can't open the plan's project gets the same refusal as for a plan that doesn't exist.
 */
export async function look(caller: Caller, record: PlanRecord, rescue: RescueRecord | null = null, insideOnly = false): Promise<View> {
  const today = dayIn(record.timeZone, caller.world.now());
  const byApp = new Map<TaskId, Seen>();
  const byPerson = new Map<TaskId, Seen>();
  // Tasks can be left over from a sample that was removed. Outside the sample nobody can answer for its people.
  const real = (t: Seen): Seen => (isMadeUp(t.owner) ? { ...t, owner: t.assignee, ownerName: t.assigneeName } : t);
  // The sample tells the same story in every workflow. A task that is meant to be under way is, until Jira says it is further.
  const story = (t: Seen): Seen => (t.mark.status === 'done' || (t.mark.status === 'doing' && t.status === 'todo') ? { ...t, status: t.mark.status } : t);
  const keep = (into: Map<TaskId, Seen>, tasks: Seen[]) => tasks.forEach((t) => into.set(t.key, record.sample ? story(t) : real(t)));
  const nobody = caller.via === 'background';
  // Also those that Jira didn't give, because they are hidden or gone. Asking again gives the same.
  const tried = new Set<TaskId>();
  const load = async (keys: Iterable<TaskId>) => {
    const all = [...new Set(keys)].filter((k) => !tried.has(k));
    all.forEach((k) => tried.add(k));
    const [asApp, asPerson] = await Promise.all([fetchTasks(caller, 'app', all), nobody ? [] : fetchTasks(caller, 'user', all)]);
    keep(byApp, asApp);
    keep(byPerson, asPerson);
  };

  const permissions = nobody ? Promise.resolve(new Set<Permission>()) : myPermissions(caller, record.project, ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'DELETE_ISSUES', 'LINK_ISSUES']);
  const [may, asPerson, asApp] = await Promise.all([
    permissions,
    // People can be asked about a task of theirs without being able to open the plan's project.
    record.jql && !nobody ? searchTasks(caller, 'user', record.jql, MOST_TASKS).catch(async (error) => { if (error instanceof JiraRefused && !error.busy && !(await permissions).has('BROWSE_PROJECTS')) return NOTHING; throw error; }) : NOTHING,
    // The app also finds what a security level hides from this person. Not for a search somebody wrote: "is the
    // picture incomplete" would then answer any question about tasks they may not see. In the background such a
    // plan is checked with the tasks that people found when they opened it.
    record.jql === wholeProject(record.project) ? unlessRefused(searchTasks(caller, 'app', record.jql, MOST_TASKS), () => NOTHING) : NOTHING,
    load([...record.own, ...record.elsewhere]),
  ]);
  const inside = nobody || may.has('BROWSE_PROJECTS');
  if (insideOnly && !inside) throw noPlan();
  const found = { tasks: [...asPerson.tasks, ...asApp.tasks], more: asPerson.more || asApp.more };
  if (found.more) throw stop('too-big', `Your plan's search finds more than ${MOST_TASKS} tasks. Make it narrower, for example by leaving out finished work.`);
  const own = new Set([...record.own, ...found.tasks.map((t) => t.key)]);
  await load(own);

  const owners = [...new Set([...own].map((k) => (byApp.get(k) ?? byPerson.get(k))?.owner).filter((o): o is string => !!o && !o.startsWith('demo:')))].sort();
  const elsewhere = new Set(record.elsewhere);
  if (owners.length && !record.sample) {
    // Whoever can't open this project doesn't see its tasks anyway, so for them it need not be named.
    const search = (as: 'user' | 'app') => unlessRefused(searchTasks(caller, as, elsewhereJql(owners, today, record.project), MOST_TASKS), () => searchTasks(caller, as, elsewhereJql(owners, today, null), MOST_TASKS));
    const [asPerson, asApp] = await Promise.all([nobody ? NOTHING : search('user'), search('app')]);
    // Leaving one out could give somebody two things to do at once without a word.
    if (asPerson.more || asApp.more) throw stop('too-big', `The people in your plan have more than ${MOST_TASKS} open tasks in other projects, too many to check that nobody gets two things at once. Make your plan's search narrower, so it covers fewer people.`);
    [...asPerson.tasks, ...asApp.tasks].forEach((t) => elsewhere.add(t.key));
    await load(elsewhere);
  }
  for (let round = 0; round < CHAIN_ROUNDS; round++) {
    const next = [...new Set([...byApp.values(), ...byPerson.values()].flatMap((t) => t.blockers.map((b) => b.key)))].filter((k) => !tried.has(k));
    if (!next.length) break;
    if (byApp.size + next.length > MOST_TASKS * 2) throw stop('too-big', 'Your plan is connected to too many tasks to calculate. Choose one task as the goal, so Still On only follows what leads to it.');
    await load(next);
  }

  // Jira leaves links to hidden tasks out of the person's copy, so the app's copy counts where there are both.
  const tasks = new Map([...byPerson, ...byApp]);
  const owed = asIfPutBack(tasks, record.owed ?? []);
  asIfPutBack(tasks, underWay(rescue));
  const view: View = {
    record, rescue, tasks, today, may,
    visible: new Set((nobody ? byApp : byPerson).keys()),
    incomplete: !nobody && [...tasks.keys()].some((k) => !byPerson.has(k)),
    inside,
  };
  if (!inside) return view;
  // Work of the same people, and whatever this plan waits for in other projects, whoever does it.
  const waitedFor = new Set([...tasks.values()].flatMap((t) => t.blockers.map((b) => b.key)));
  const outside = [...tasks.values()].filter((t) => !own.has(t.key) && t.status !== 'done' && (elsewhere.has(t.key) || waitedFor.has(t.key))).map((t) => t.key);
  // Without this a plan would keep, and read, everything its search ever found.
  const over = new Set(found.tasks.length && !inUse(rescue, caller.world.now()) ? longDone(view, new Set(found.tasks.map((t) => t.key))) : []);
  await remember(caller, view, [...own].filter((k) => tasks.has(k) && !over.has(k)), outside, owed);
  return view;
}

/**
 * A save that failed or died can leave a change of ours behind. Where Jira still holds exactly that value, the task is read
 * as it was before. A value somebody else wrote since is theirs, so it is read as it is and no longer owed.
 */
function asIfPutBack(tasks: Map<TaskId, Seen>, owed: TaskEdit[]): TaskEdit[] {
  const still = owed.filter((e) => valueNow(tasks.get(e.task), e) === e.to);
  for (const { task: key, field, from, to } of still) {
    const task = { ...tasks.get(key)! };
    if (field === 'start') task.start = from;
    if (field === 'end') task.end = from;
    if (field === 'owner') { task.owner = from; task.ownerName = [...tasks.values()].find((t) => t.owner === from)?.ownerName ?? null; }
    if (field === 'skip') task.skipped = from !== null;
    if (field === 'link') task.blockers = from ? [...task.blockers, { key: from, link: '' }] : task.blockers.filter((b) => b.key !== to);
    tasks.set(key, task);
  }
  return still;
}

/** People are being asked about these tasks, or an undo still needs them. */
const inUse = (r: RescueRecord | null, now: Date) => !!r && (isOpen(r) || !!r.busy || (r.stage === 'saved' && now.toISOString() <= (r.record?.undoUntil ?? '')));
/** Finished more than 60 days ago and no longer found, although this person would see it. */
function longDone({ record, tasks, visible, today }: View, found: Set<TaskId>): TaskId[] {
  const limit = new Date(Date.parse(today) - 60 * 86_400_000).toISOString().slice(0, 10);
  return record.own.filter((k) => { const t = tasks.get(k); return t?.status === 'done' && !!t.resolved && t.resolved < limit && !found.has(k) && visible.has(k) && k !== record.goalTask; });
}

/** Keeps the record in step with Jira: new tasks join, finished work leaves, earlier dates become the agreed ones. */
async function remember(caller: Caller, view: View, own: TaskId[], elsewhere: TaskId[], owed: TaskEdit[]) {
  const { record } = view;
  const agreed: PlanRecord['agreed'] = {};
  // Whoever is writing these dates says what was agreed about them.
  const writing = new Set(underWay(view.rescue).map((e) => e.task));
  for (const key of [...own, ...elsewhere]) {
    if (writing.has(key) && record.agreed[key]) { agreed[key] = record.agreed[key]; continue; }
    const dates = datesOf(view.tasks.get(key)!);
    if (!dates) continue;
    const before = record.agreed[key];
    agreed[key] = before && before.end < dates.end ? before : dates;
  }
  const next = { ...record, own: own.sort(), elsewhere: elsewhere.sort(), agreed, owed };
  if (same(next, { ...record, owed: record.owed ?? [] })) return;
  view.record = next;
  // Reading Jira takes a while. What a save or another reader stored meanwhile is newer than what this one started from.
  const latest = await readPlanRecord(caller.world.store, record.id);
  // Not stored yet, or removed meanwhile.
  if (!latest) return;
  const added = (now: TaskId[], before: TaskId[], mine: TaskId[]) => [...new Set([...mine, ...now.filter((k) => !before.includes(k))])].sort();
  const theirs = Object.entries(latest.agreed).filter(([k, dates]) => !same(dates, record.agreed[k]));
  view.record = {
    ...latest, own: added(latest.own, record.own, next.own), elsewhere: added(latest.elsewhere, record.elsewhere, next.elsewhere),
    agreed: { ...agreed, ...Object.fromEntries(theirs) }, owed: same(latest.owed ?? [], record.owed ?? []) ? owed : latest.owed ?? [],
  };
  await writePlanRecord(caller.world.store, view.record);
  await watchProjects(caller, view);
}
/** So that a changed task in any of these projects leads to this plan. */
export async function watchProjects(caller: Caller, view: View) {
  const projects = new Set([...view.record.own, ...view.record.elsewhere].flatMap((k) => view.tasks.get(k)?.projectKey ?? []));
  for (const project of projects) await addTo(caller.world.store, plansWatching(project), view.record.id);
}

/** The same words whether the plan doesn't exist or is hidden, so nobody learns which. */
const noPlan = () => stop('not-found', "Still On can't find that plan, or you don't have access to its project.");

export async function openPlan(caller: Caller, id: unknown, rescue?: RescueRecord, insideOnly = false): Promise<View> {
  const { store } = caller.world;
  if (!isId(id)) throw noPlan();
  const [record, current] = await Promise.all([readPlanRecord(store, id), rescue ?? readCurrent(store, id)]);
  if (!record) throw noPlan();
  return look(caller, record, current, insideOnly);
}
export const openPlanInside = (caller: Caller, id: unknown): Promise<View> => once(caller, `plan:${id}`, () => openPlan(caller, id, undefined, true));

/** The same reading as the core's `tidyPlan`: one date is a one-day task, swapped dates are read the other way round. */
export function datesOf(task: Seen): { start: Day; end: Day } | null {
  const [a, b] = [task.start ?? task.end, task.end ?? task.start];
  return a && b ? { start: a < b ? a : b, end: a < b ? b : a } : null;
}

/** Jira's dates, except for a task that was pushed back: that one shows the agreed dates, and the push is a slip. */
function plannedDates(view: View, task: Seen) {
  const now = datesOf(task);
  const agreed = view.record.agreed[task.key];
  return now && agreed && task.status !== 'done' && now.end > agreed.end ? agreed : null;
}

/** The plan for the core, and what had to be assumed because Jira doesn't say. */
export function planAndNotes(view: View): { plan: Plan; notes: PlanNote[] } {
  const { record } = view;
  const own = new Set(record.own);
  // Finished sample work is there to compare with. It was never part of this plan.
  const seen = [...view.tasks.values()].filter((t) => !t.skipped && t.mark.took === undefined).sort((a, b) => (a.start ?? a.end ?? '').localeCompare(b.start ?? b.end ?? '') || a.key.localeCompare(b.key));
  const tasks = seen.map((t) => {
    const pushed = plannedDates(view, t);
    return {
      id: t.key, title: t.title, project: t.projectName || t.projectKey, owner: t.owner, status: t.status, ...(t.mark.kind ? { type: t.mark.kind } : {}),
      ...(pushed ?? { start: t.start, end: t.end }),
      blockedBy: t.status === 'done' ? [] : waitsFor(view, t),
    };
  });
  const dated = tasks.filter((t): t is Task => !!t.end || !!t.start);
  const has = new Set(tasks.map((t) => t.id));
  const undone = new Set(dated.filter((t) => t.status !== 'done').map((t) => t.id));
  const needs = record.needs && pastSkipped(view, record.needs).filter((k) => has.has(k))
    || record.picked && pastSkipped(view, record.picked).filter((k) => undone.has(k))
    || (record.goalTask ? pastSkipped(view, [record.goalTask]).filter((k) => has.has(k)) : dated.filter((t) => own.has(t.id) && t.status !== 'done' && (t.end ?? t.start) <= record.date).map((t) => t.id));
  const goal: Goal = { id: record.id, title: record.goalTitle ?? record.title, date: record.date, needs, project: tasks.find((t) => own.has(t.id))?.project ?? record.projectName };
  const { plan, notes } = tidy({
    id: record.id, title: record.title, today: view.today, tasks, people: peopleIn(view), goal,
    protectedGoals: [...record.protects.map((g) => ({ ...g, needs: pastSkipped(view, g.needs) })), ...otherProjects(dated, own, goal)], calendar: record.calendar,
    ...(record.currency ? { currency: record.currency } : {}),
  });
  const hidden = [...view.tasks.keys()].filter((k) => !view.visible.has(k));
  return { plan, notes: notes.filter((n) => !hidden.some((k) => n.task === k || n.text.includes(k))) };
}
export function toPlan(view: View): Plan { return planAndNotes(view).plan; }

/**
 * A skipped task takes no time, but what came after it still waits for what came before it (ENGINE.md, rule 3).
 * Leaving the link out instead would call a plan on track that isn't.
 */
function waitsFor(view: View, task: Seen): TaskId[] {
  // By way of a skipped task a task can lead back to itself. That holds nobody up.
  const direct = task.blockers.map((b) => b.key);
  return pastSkipped(view, direct).filter((k) => k !== task.key || direct.includes(k));
}
/** These tasks, with every skipped one replaced by what it waited for. */
function pastSkipped(view: View, keys: TaskId[]): TaskId[] {
  const found = new Set<TaskId>();
  const passed = new Set<TaskId>();
  const queue = [...keys];
  for (let key = queue.pop(); key; key = queue.pop()) {
    const task = view.tasks.get(key);
    if (!task?.skipped) { found.add(key); continue; }
    if (passed.has(key)) continue;
    passed.add(key);
    // Also when it is closed by now. People close what they dropped, and that finishes nothing before it.
    queue.push(...task.blockers.map((b) => b.key));
  }
  return [...found].sort();
}

/** An overlap cuts a link in Jira, so there has to be one between just these two tasks. */
export const canOverlap = (view: View, change: Change) => change.kind !== 'overlap' || !!view.tasks.get(change.task)?.blockers.some((b) => b.key === change.before);

/** Which tasks wait for each other in a circle, in words. Names nothing the person can't see. */
export function circleProblem(error: PlanError, view: View) {
  if (error.tasks.some((k) => !view.visible.has(k))) return stop('bad-input', "Some tasks wait for each other in a circle, and part of it is somewhere you can't see. Ask a Jira admin to check the \"blocks\" links.");
  const steps = error.tasks.map((key, i, all) => `${all[(i + 1) % all.length]} waits for ${key}`);
  return stop('bad-input', `These tasks wait for each other in a circle, so none of them can start: ${steps.join(', ')}. Remove one of these "blocks" links in Jira, then reload.`);
}

const lastDay = (t: Task) => t.end ?? t.start;
/** Other projects keep their last date: work there may move, but never past the end it has today. */
function otherProjects(tasks: Task[], own: Set<TaskId>, goal: Goal): Goal[] {
  const groups = new Map<string, Task[]>();
  for (const t of tasks) if (!own.has(t.id) && t.status !== 'done' && !goal.needs.includes(t.id)) groups.set(t.project, [...(groups.get(t.project) ?? []), t]);
  return [...groups].map(([project, list]) => {
    const last = list.reduce((a, b) => (lastDay(b) > lastDay(a) ? b : a));
    return { id: `last-date:${last.id}`, title: last.title, date: lastDay(last), needs: list.map((t) => t.id), project };
  });
}

function peopleIn(view: View): Person[] {
  const people = new Map(view.record.people.map((p) => [p.id, p]));
  for (const t of view.tasks.values()) if (t.owner && !people.has(t.owner)) people.set(t.owner, { id: t.owner, name: t.ownerName ?? 'Someone' });
  return [...people.values()];
}

/** Slips nobody typed: an end date that moved, or a task that should have started or finished by now. */
export function notice(view: View): Slip[] {
  const { calendar, agreed } = view.record;
  const slips: Slip[] = [];
  for (const task of view.tasks.values()) {
    const now = datesOf(task);
    if (!now || task.skipped || task.status === 'done') continue;
    const before = agreed[task.key];
    const moved = before && now.end > before.end ? workdays(calendar, before.end, now.end) : 0;
    // A task that was moved is planned with its agreed dates, so all of its lateness counts from those.
    const planned = moved ? before! : now;
    const lateStart = task.status === 'todo' && now.start < view.today ? workdays(calendar, planned.start, view.today) : 0;
    const overdue = now.end < view.today ? workdays(calendar, planned.end, view.today) : 0;
    const days = Math.max(moved, lateStart, overdue);
    if (!days) continue;
    const reason = days === moved ? `Its end date in Jira moved from ${before!.end} to ${now.end}.` : days === lateStart ? `It should have started on ${now.start} and hasn't.` : `It was due on ${now.end} and isn't done.`;
    slips.push({ task: task.key, days, reason });
  }
  return slips.sort((a, b) => b.days - a.days || a.task.localeCompare(b.task));
}

export function factOf(task: Seen): Fact {
  return { start: task.start, end: task.end, owner: task.owner, status: task.status, skipped: task.skipped, blockers: task.blockers.map((b) => b.key).sort().join(' ') };
}
export const factsOf = (view: View): Record<TaskId, Fact> => Object.fromEntries([...view.tasks.values()].filter((t) => datesOf(t)).map((t) => [t.key, factOf(t)]));
