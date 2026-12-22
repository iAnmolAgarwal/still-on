import { addWorkingDays } from '../../core/index';
import type { Calendar, Change, Goal, Option, Plan, Task } from '../../core/types';

/** Monday 4 January 2027. Days in these helpers are working days from here. */
export const TODAY = '2027-01-04';
const week: Calendar = { weekend: [0, 6], holidays: [], away: {} };
export const day = (n: number) => addWorkingDays(week, TODAY, n);

export const task = (id: string, owner: string | null, from: number, to: number, blockedBy: string[] = [], more: Partial<Task> = {}): Task =>
  ({ id, title: `Task ${id}`, project: 'P', owner, status: 'todo', start: day(from), end: day(to), blockedBy, ...more });

export const goal = (id: string, date: number, needs: string[]): Goal => ({ id, title: `Goal ${id}`, date: day(date), needs, project: 'P' });

export function plan(tasks: Task[], main: Goal, more: Partial<Plan> = {}): Plan {
  const owners = [...new Set(tasks.flatMap((t) => (t.owner ? [t.owner] : [])))];
  return {
    id: 'plan', title: 'Plan', today: TODAY, tasks, people: owners.map((id) => ({ id, name: id })), goal: main, protectedGoals: [], calendar: week, ...more,
  };
}

export const option = (id: string, change: Change, ask: string, hurt: Option['hurt'] = 1, more: Partial<Option> = {}): Option =>
  ({ id, change, ask: [ask], hurt, loses: '', source: 'recorded', evidence: [], ...more });
