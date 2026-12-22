/** Reads what the core's suggestions are based on: how long finished work really took. */
import type { Day, Option, Plan } from '../core/types';
import { workdays, type Finished } from './engine';
import { ask, few, searchTasks, type Seen } from './jira';
import { path, type Caller } from './ports';
import { dayIn, type View } from './plan';
import { daysText } from './words';

const MOST_HISTORY = 100;

export async function readHistory(caller: Caller, view: View): Promise<Finished[]> {
  if (view.record.sample) {
    return [...view.tasks.values()].filter((t) => t.status === 'done' && t.mark.took).map((t) => ({ id: t.key, title: t.title, owner: t.owner, kinds: t.kinds, days: t.mark.took! }));
  }
  const jql = `project = "${view.record.project}" AND statusCategory = Done AND resolutiondate >= -365d ORDER BY resolutiondate DESC`;
  // What is left of a removed sample went from start to finish within seconds, so it says nothing about real work.
  const tasks = (await searchTasks(caller, 'user', jql, MOST_HISTORY)).tasks.filter((t) => !t.mark.sample);
  if (!tasks.length) return [];
  const [changes, statuses] = await Promise.all([statusChanges(caller, tasks), ask(caller, 'user', 'GET', path`/rest/api/3/status`) as Promise<any[]>]);
  const running = new Set(statuses.filter((s) => s.statusCategory?.key === 'indeterminate').map((s) => String(s.id)));
  return tasks.flatMap((task) => {
    const started = changes.get(task.id)?.find((c) => running.has(c.to));
    if (!started || !task.resolved) return [];
    const from = dayIn(view.record.timeZone, new Date(started.at));
    if (task.resolved < from) return [];
    return [{ id: task.key, title: task.title, owner: task.owner, kinds: task.kinds, days: Math.max(1, workdays(view.record.calendar, dayBefore(from), task.resolved)) }];
  });
}
const dayBefore = (day: Day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

async function statusChanges(caller: Caller, tasks: Seen[]): Promise<Map<string, { at: number; to: string }[]>> {
  const changes = new Map<string, { at: number; to: string }[]>();
  const groups = Array.from({ length: Math.ceil(tasks.length / 50) }, (_, i) => tasks.slice(i * 50, i * 50 + 50));
  await few(groups, async (group) => {
    let nextPageToken: string | undefined;
    do {
      const page = await ask(caller, 'user', 'POST', path`/rest/api/3/changelog/bulkfetch`, { issueIdsOrKeys: group.map((t) => t.id), fieldIds: ['status'], maxResults: 1000, ...(nextPageToken ? { nextPageToken } : {}) }, { repeatable: true });
      for (const log of page.issueChangeLogs ?? []) {
        const found = (log.changeHistories ?? []).flatMap((h: any) => h.items.map((i: any) => ({ at: Number(h.created) || Date.parse(h.created), to: String(i.to) })));
        changes.set(String(log.issueId), [...(changes.get(String(log.issueId)) ?? []), ...found].sort((a, b) => a.at - b.at));
      }
      nextPageToken = page.nextPageToken ?? undefined;
    } while (nextPageToken);
  });
  return changes;
}

/**
 * Somebody in this plan also has work for another project. If that work has room before the project's last
 * date, moving it is a question worth asking. The core checks that no date over there is missed.
 */
export function roomElsewhere(plan: Plan): Option[] {
  const needed = new Set(plan.goal.needs);
  const inPlan = new Set(plan.tasks.filter((t) => needed.has(t.id) && t.status !== 'done').map((t) => t.owner));
  return plan.tasks.flatMap((task) => {
    if (task.project === plan.goal.project || task.status !== 'todo' || !task.owner || !inPlan.has(task.owner)) return [];
    const theirs = plan.protectedGoals.find((g) => g.needs.includes(task.id));
    const room = theirs ? Math.min(5, workdays(plan.calendar, task.end, theirs.date)) : 0;
    if (!room) return [];
    return [{
      id: `ev-later-${task.id}`, change: { kind: 'later' as const, task: task.id, days: room }, ask: [task.owner], hurt: 3 as const,
      loses: `Work for ${task.project} finishes later, but still before its last date.`, source: 'evidence' as const,
      evidence: [{ text: `It ends ${daysText(room)} or more before the last date in ${task.project}.`, tasks: [task.id] }],
    }];
  });
}
