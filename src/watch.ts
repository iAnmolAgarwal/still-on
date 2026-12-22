/** Notices slips while nobody has Still On open, and says so once on the late task. */
import type { Slip, TaskId } from '../core/types';
import { daysMissed, PlanError } from './engine';
import { ask } from './jira';
import { look, notice, toPlan } from './plan';
import { path, type Caller, type World } from './ports';
import { plansIn, plansWatching, readCurrent, readPlanRecord } from './records';
import { JiraRefused, Stop } from './trouble';
import { daysText, doc, longDay, longDays, say } from './words';

/** Comments per plan and day, so nobody finds twenty at once. */
const MOST_A_DAY = 3;
const MOST_TRIES = 10;
const NEXT = 'daily-next';

/** Nobody is signed in when Jira sends an event, so everything is read as the app. */
export function appCaller(world: World, projectKey: string | null = null): Caller {
  return { world: { ...world, http: (request) => world.http({ ...request, as: 'app' }) }, person: 'plan-b', via: 'page', projectKey, issueKey: null, deadline: world.now().getTime() + 15_000 };
}

/** Checks one plan. With `only`, just that task is reported, because the event was about it. */
export async function checkPlan(caller: Caller, id: string, only?: TaskId): Promise<TaskId[]> {
  const { store } = caller.world;
  const record = await readPlanRecord(store, id);
  if (!record) return [];
  const rescue = await readCurrent(store, id);
  // People are already dealing with it, or Still On is changing the dates itself.
  if (rescue && ['choosing', 'asking', 'agreed'].includes(rescue.stage) || (rescue && rescue.busy)) return [];
  try {
    const view = await look(caller, record);
    const all = notice(view);
    // Readers of a task in another project may not know that this plan exists. There, only the page shows the delay.
    const here = all.filter((s) => (!only || s.task === only) && view.tasks.get(s.task)!.projectKey === record.project);
    if (!here.length) return [];
    const plan = toPlan(view);
    const missed = daysMissed(plan, all);
    if (!missed) return [];
    // A task is only told that the date is at risk if it has a part in that.
    const late = here.filter((s) => daysMissed(plan, all.filter((o) => o !== s)) < missed || daysMissed(plan, [s]) > 0);
    const told: TaskId[] = [];
    // Once per task and new date. Jira may deliver the same event twice, and the daily check sees it again.
    const mark = ({ task }: Slip) => { const seen = view.tasks.get(task)!; return `told:${id}:${task}:${seen.end ?? seen.start}`; };
    const known = await store.getMany(late.map(mark));
    for (const slip of late.filter((s) => !known.has(mark(s))).slice(0, MOST_TRIES)) {
      if (told.length >= MOST_A_DAY) break;
      if (!(await store.claim(mark(slip), true))) continue;
      try { await ask(caller, 'app', 'POST', path`/rest/api/3/issue/${slip.task}/comment`, {
        body: doc([say(`Still On noticed that this task is ${daysText(slip.days)} late. ${longDays(slip.reason ?? '')} That puts ${longDay(plan.goal.date)} at risk.`)], [say('Open Still On to see how you can still make it.')]),
        properties: [{ key: 'still-on', value: { tag: `late:${id}` } }],
      }); } catch (error) {
        // Nobody was told, so tomorrow it is tried again. One task that takes no comments doesn't hold up the others.
        await store.remove([mark(slip)]);
        if (!(error instanceof JiraRefused) || error.busy) throw error;
        continue;
      }
      told.push(slip.task);
    }
    return told;
  } catch (error) {
    // The page shows these to people; in the background there is nobody to show them to.
    if (error instanceof Stop || error instanceof PlanError || error instanceof JiraRefused) { console.warn(`Plan ${id} could not be checked: ${error.message}`); return []; }
    throw error;
  }
}

/** Only dates and status can make a task late. */
export async function onIssueChange(world: World, event: any): Promise<TaskId[]> {
  const items: any[] = event?.changelog?.items ?? [];
  const { key, fields } = event?.issue ?? {};
  const project = fields?.project?.key ?? key?.replace(/-\d+$/, '');
  if (!key || !items.some((i) => i.fieldId === 'duedate' || i.field === 'duedate' || /date/i.test(i.field ?? ''))) return [];
  const caller = appCaller(world, project);
  const [watching, living] = await Promise.all([world.store.get<string[]>(plansWatching(project)), world.store.get<string[]>(plansIn(project))]);
  const told: TaskId[] = [];
  for (const id of new Set([...(watching ?? []), ...(living ?? [])])) told.push(...(await checkPlan(caller, id, key)));
  return told;
}

/** Once a day, for what no event tells: a task that should have started or finished by now. */
export async function daily(world: World): Promise<void> {
  const started = world.now().getTime();
  const plans = (await world.store.list('plan:')).sort();
  // Where yesterday ran out of time. That plan may be gone by now, so the next one after it will do.
  const from = await world.store.get<string>(NEXT);
  const first = from ? Math.max(0, plans.findIndex((k) => k >= from)) : 0;
  for (const key of [...plans.slice(first), ...plans.slice(0, first)]) {
    if (world.now().getTime() - started > 40_000) { await world.store.set(NEXT, key); return; }
    try { await checkPlan(appCaller(world), key.slice('plan:'.length)); } catch (error) { console.error(`${key} could not be checked`, error); }
  }
  if (from) await world.store.remove([NEXT]);
}
