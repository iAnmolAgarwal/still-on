import { calendars, dayText, readDay, type WorkDays } from './calendar';
import { PlanError } from './errors';
import type { Goal, PersonId, Plan, Slip, Task, TaskId } from './types';

/** `from` blocks a task. `keep` working days of overlap were already in the plan. `id` numbers all links. */
export interface Link { id: number; from: number; keep: number }
export interface GoalModel { goal: Goal; date: number; tasks: number[] }

/** A plan with its slips, turned into numbers once. Days are positions counted from `base`. */
export interface Model {
  plan: Plan;
  base: number;
  today: number;
  ids: TaskId[];
  tasks: Task[];
  index: Map<TaskId, number>;
  people: PersonId[];
  person: Map<PersonId, number>;
  everyone: WorkDays;
  calendar: WorkDays[];
  done: boolean[];
  doing: boolean[];
  owner: number[];
  start: number[];
  end: number[];
  /** Planned working days. 0 for a task planned only on days off. */
  work: number[];
  /** Working days it takes with the slip, at least 1. */
  length: number[];
  /** For running tasks: days already worked before today. */
  worked: number[];
  /** A task on days off that keeps its dates unless something pushes it. */
  fixed: boolean[];
  links: Link[][];
  linkCount: number;
  /** Every link again, found by its two tasks: direct[t].get(p) is the link by which p blocks t. */
  direct: Map<number, Link>[];
  /** waits[t][p]: t waits for p, directly or through other tasks. */
  waits: boolean[][];
  /** Tasks the same owner had planned directly before this one. */
  behind: number[][];
  /** Open tasks in the order they get their dates: running, then blockers first, otherwise as planned. */
  order: number[];
  /** Open tasks so that everything that can free a task comes before it, by a link or by being directly before it. */
  freeing: number[];
  /** Place in the planned order of work: running first, then planned start, planned end, key. */
  rank: number[];
  /** Same owner, and the plan already lets them overlap. */
  together: boolean[][];
  /** The main goal first, then the protected ones. */
  goals: GoalModel[];
}

const MOST_DAYS = 2000;

export function buildModel(plan: Plan, slips: Slip[]): Model {
  const tasks = plan.tasks;
  const n = tasks.length;
  const index = new Map(tasks.map((t, i) => [t.id, i]));
  if (index.size !== n) throw new PlanError('unknown-task', 'Two tasks in the plan have the same key.');

  const from = tasks.map((t) => readDay(t.start, t.id, [t.id]));
  const to = tasks.map((t) => readDay(t.end, t.id, [t.id]));
  tasks.forEach((t, i) => {
    if (to[i] < from[i]) throw new PlanError('bad-date', `${t.id} ends before it starts.`, [t.id]);
  });
  const todayNumber = readDay(plan.today, 'Today');
  const goals = [plan.goal, ...plan.protectedGoals];
  const goalDates = goals.map((g) => readDay(g.date, `The goal "${g.title}"`));
  const base = Math.min(todayNumber, ...from, ...goalDates) - 14;
  const today = todayNumber - base;
  const cal = calendars(plan.calendar, base);
  const start = from.map((d) => d - base);
  const end = to.map((d) => d - base);

  const people: PersonId[] = [];
  const person = new Map<PersonId, number>();
  const meet = (id: PersonId) => {
    if (!person.has(id)) { person.set(id, people.length); people.push(id); }
    return person.get(id)!;
  };
  plan.people.forEach((p) => meet(p.id));
  const owner = tasks.map((t) => (t.owner === null ? -1 : meet(t.owner)));
  const calendar = people.map((p) => cal.of(p));
  const ownCalendar = (i: number) => (owner[i] < 0 ? cal.everyone : calendar[owner[i]]);

  const done = tasks.map((t) => t.status === 'done');
  const doing = tasks.map((t) => t.status === 'doing');
  const work = tasks.map((_, i) => cal.everyone.count(start[i], end[i]));
  const slip = readSlips(slips, index);
  const length = tasks.map((_, i) => {
    let late = slip[i];
    // A slip counts from the plan, so days lost by not having started are already part of it.
    if (late > 0 && !doing[i] && start[i] < today) late = Math.max(0, late - ownCalendar(i).count(start[i], today - 1));
    return Math.max(1, work[i] + late);
  });
  const worked = tasks.map((_, i) => (doing[i] ? ownCalendar(i).count(start[i], today - 1) : 0));
  const fixed = tasks.map((_, i) => {
    if (work[i] > 0 || slip[i] > 0 || start[i] < today) return false;
    for (let d = start[i]; d <= end[i]; d++) if (owner[i] >= 0 && cal.isAway(people[owner[i]], d)) return false;
    return true;
  });

  const blockers = tasks.map((t) => {
    const known = new Set<number>();
    for (const id of t.blockedBy) {
      const j = index.get(id);
      if (j === undefined) throw new PlanError('unknown-task', `${t.id} waits for ${id}, which is not in the plan.`, [t.id]);
      known.add(j);
    }
    return [...known];
  });
  let linkCount = 0;
  const links = tasks.map((_, i): Link[] => {
    // Finished tasks block nobody, and a running task has not waited.
    if (done[i] || doing[i]) return [];
    return blockers[i].filter((j) => !done[j])
      .map((j) => ({ id: linkCount++, from: j, keep: cal.everyone.count(start[i], end[j]) }));
  });

  const planned = tasks.map((_, i) => i).filter((i) => !done[i]);
  planned.sort((a, b) => Number(doing[b]) - Number(doing[a]) || start[a] - start[b] || end[a] - end[b] || (tasks[a].id < tasks[b].id ? -1 : 1));
  const rank = new Array<number>(n).fill(-1);
  planned.forEach((t, p) => { rank[t] = p; });
  const order = placingOrder(tasks, planned, links);
  const direct = links.map((list) => new Map(list.map((l) => [l.from, l])));
  const waits = tasks.map(() => new Array<boolean>(n).fill(false));
  for (const t of order) {
    for (const { from } of links[t]) {
      waits[t][from] = true;
      for (let p = 0; p < n; p++) if (waits[from][p]) waits[t][p] = true;
    }
  }
  const sameOwner = (a: number, b: number) => a !== b && owner[a] >= 0 && owner[a] === owner[b];
  const together = tasks.map((_, a) =>
    tasks.map((__, b) => sameOwner(a, b) && start[a] <= end[b] && start[b] <= end[a]));
  const { behind, freeing } = whatFrees(planned, links, (t, u) => sameOwner(t, u) && !doing[u] && end[t] < start[u]
    && work[t] > 0 && cal.everyone.next(end[t] + 1) === cal.everyone.next(start[u]));

  const goalModels = goals.map((goal, g): GoalModel => {
    const needed = new Set<number>();
    const visit = (i: number) => {
      if (needed.has(i)) return;
      needed.add(i);
      if (!done[i]) blockers[i].forEach(visit);
    };
    for (const id of goal.needs) {
      const i = index.get(id);
      if (i === undefined) throw new PlanError('unknown-task', `The goal "${goal.title}" needs ${id}, which is not in the plan.`, [id]);
      visit(i);
    }
    if (needed.size === 0) throw new PlanError('empty-goal', `The goal "${goal.title}" has no tasks yet, so there is nothing to check.`);
    return { goal, date: goalDates[g] - base, tasks: [...needed].sort((a, b) => a - b) };
  });

  return {
    plan, base, today, ids: tasks.map((t) => t.id), tasks, index, people, person, everyone: cal.everyone, calendar,
    done, doing, owner, start, end, work, length, worked, fixed, links, linkCount, direct, waits,
    behind, order, freeing, rank, together, goals: goalModels,
  };
}

function readSlips(slips: Slip[], index: Map<TaskId, number>): number[] {
  const days = new Array<number>(index.size).fill(0);
  for (const s of slips) {
    const i = index.get(s.task);
    if (i === undefined) throw new PlanError('unknown-task', `The delay is about ${s.task}, which is not in the plan.`, [s.task]);
    if (!Number.isFinite(s.days) || Math.abs(s.days) > MOST_DAYS) {
      throw new PlanError('bad-slip', `A delay has to be a number of working days, at most ${MOST_DAYS}.`, [s.task]);
    }
    days[i] = Math.ceil(s.days);
  }
  return days;
}

/**
 * Finds the pairs where one person planned u directly after t, and an order in which both links and pairs point forward.
 * A pair that would close a circle is left out: t can't free u if t has to wait for u.
 */
function whatFrees(planned: number[], links: Link[][], directly: (t: number, u: number) => boolean): { behind: number[][]; freeing: number[] } {
  const behind = links.map((): number[] => []);
  const comesAfter = (t: number, u: number, seen = new Set<number>()): boolean => {
    if (t === u) return true;
    if (seen.has(t)) return false;
    seen.add(t);
    return links[t].some((l) => comesAfter(l.from, u, seen)) || behind[t].some((p) => comesAfter(p, u, seen));
  };
  for (const u of planned) for (const t of planned) if (directly(t, u) && !comesAfter(t, u)) behind[u].push(t);
  const freeing: number[] = [];
  const placed = new Set<number>();
  const place = (t: number) => {
    if (placed.has(t)) return;
    placed.add(t);
    links[t].forEach((l) => place(l.from));
    behind[t].forEach(place);
    freeing.push(t);
  };
  planned.forEach(place);
  return { behind, freeing };
}

/** The planned order, but blockers before what they block. Stops on a loop. */
function placingOrder(tasks: Task[], open: number[], links: Link[][]): number[] {
  const placed = new Set<number>();
  const order: number[] = [];
  while (order.length < open.length) {
    const next = open.find((i) => !placed.has(i) && links[i].every((l) => placed.has(l.from)));
    if (next === undefined) {
      const loop = findLoop(open.filter((i) => !placed.has(i)), links, placed).map((i) => tasks[i].id);
      const text = loop.length === 1
        ? `${loop[0]} is marked as waiting for itself. Remove that link in Jira first.`
        : `${loop.join(', ')} wait for each other in a circle, so none of them can start. Remove one of those links in Jira first.`;
      throw new PlanError('circular', text, loop);
    }
    placed.add(next);
    order.push(next);
  }
  return order;
}

function findLoop(stuck: number[], links: Link[][], placed: Set<number>): number[] {
  const path: number[] = [];
  let at = stuck[0];
  while (!path.includes(at)) {
    path.push(at);
    at = links[at].find((l) => !placed.has(l.from))!.from;
  }
  return path.slice(path.indexOf(at)).reverse();
}

export function dayOf(m: Model, d: number): string { return dayText(m.base + d); }

export function nameOf(m: Model, person: PersonId): string {
  return m.plan.people.find((p) => p.id === person)?.name ?? person;
}
