import { dayNumber } from './calendar';
import type { Day, Goal, Plan, Task, TaskId } from './types';

/** A plan as it comes out of Jira: dates may be missing or odd, links may point outside the plan. */
export type LooseTask = Omit<Task, 'start' | 'end'> & { start?: Day | null; end?: Day | null };
export type LoosePlan = Omit<Plan, 'tasks'> & { tasks: LooseTask[] };

export interface PlanNote {
  task: TaskId;
  code: 'no-dates' | 'one-date' | 'swapped-dates' | 'outside-link' | 'before-blocker';
  text: string;
}

/** Makes a plan the engine can work with, and says what it had to assume. */
export function tidyPlan(loose: LoosePlan): { plan: Plan; notes: PlanNote[] } {
  const notes: PlanNote[] = [];
  const read = (day: Day | null | undefined): Day | null => (typeof day === 'string' && dayNumber(day.slice(0, 10)) !== null ? day.slice(0, 10) : null);
  const undated = new Map<TaskId, LooseTask>();
  const tasks: Task[] = [];
  const byId = new Map(loose.tasks.map((t) => [t.id, t]));
  const inGoal = new Set([loose.goal, ...loose.protectedGoals].flatMap((g) => g.needs));

  for (const t of byId.values()) {
    let start = read(t.start);
    let end = read(t.end);
    if (start === null && end === null) {
      undated.set(t.id, t);
      if (t.status !== 'done') {
        const needed = inGoal.has(t.id) ? ' Your date depends on it, so give it dates to get an answer you can trust.' : '';
        notes.push({ task: t.id, code: 'no-dates', text: `${t.id} has no dates, so Still On leaves it out.${needed}` });
      }
      continue;
    }
    if (start === null || end === null) {
      notes.push({ task: t.id, code: 'one-date', text: `${t.id} has only ${start === null ? 'an end' : 'a start'} date, so it counts as a one-day task.` });
      start = end = (start ?? end)!;
    } else if (end < start) {
      notes.push({ task: t.id, code: 'swapped-dates', text: `${t.id} ends before it starts. Still On reads the two dates the other way round.` });
      [start, end] = [end, start];
    }
    tasks.push({ ...t, start, end });
  }

  // What waited for a task without dates now waits for what that task waited for.
  const through = (ids: TaskId[], outside: (id: TaskId) => void): TaskId[] => {
    const found = new Set<TaskId>();
    const seen = new Set<TaskId>();
    const visit = (id: TaskId) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (!byId.has(id)) outside(id);
      else if (!undated.has(id)) found.add(id);
      else if (undated.get(id)!.status !== 'done') undated.get(id)!.blockedBy.forEach(visit);
    };
    ids.forEach(visit);
    return [...found];
  };
  const dated = new Map(tasks.map((t) => [t.id, t]));
  for (const t of tasks) {
    t.blockedBy = through(t.blockedBy, (id) => {
      if (t.status !== 'done') notes.push({ task: t.id, code: 'outside-link', text: `${t.id} waits for ${id}, which isn't in your plan. Still On can't check that link.` });
    });
    for (const id of t.blockedBy) {
      const b = dated.get(id)!;
      if (t.status === 'todo' && b.status !== 'done' && id !== t.id && t.end < b.start) {
        notes.push({ task: t.id, code: 'before-blocker', text: `${t.id} is planned before ${id}, although it waits for it.` });
      }
    }
  }
  const goal = (g: Goal): Goal => ({ ...g, needs: through(g.needs, () => {}) });
  return { plan: { ...loose, tasks, goal: goal(loose.goal), protectedGoals: loose.protectedGoals.map(goal).filter((g) => g.needs.length > 0) }, notes };
}

