/** Notices slips while nobody has Still On open, and says so once on the late task. */
import type { TaskId } from '../core/types';
import { PlanError, solve } from './engine';
import { ask } from './jira';
import { look, notice, toPlan } from './plan';
import { path, type Caller, type World } from './ports';
import { plansIn, plansWatching, readActive, readPlanRecord, readRescue } from './records';
import { JiraRefused, Stop } from './trouble';
import { clean, daysText, doc, say } from './words';

/** Nobody is signed in when Jira sends an event, so everything is read as the app. */
export function appCaller(world: World, projectKey: string | null = null): Caller {
  return { world: { ...world, http: (request) => world.http({ ...request, as: 'app' }) }, person: 'plan-b', via: 'page', projectKey, issueKey: null, deadline: world.now().getTime() + 15_000 };
}

/** Checks one plan. With `only`, just that task is reported, because the event was about it. */
export async function checkPlan(caller: Caller, id: string, only?: TaskId): Promise<TaskId[]> {
  const { store } = caller.world;
  const record = await readPlanRecord(store, id);
  if (!record) return [];
  const active = await readActive(store, id);
  const rescue = active && (await readRescue(store, active));
  // People are already dealing with it, or Still On is changing the dates itself.
  if (rescue && ['choosing', 'asking', 'agreed'].includes(rescue.stage) || (rescue && rescue.busy)) return [];
  try {
    const view = await look(caller, record);
    const late = notice(view).filter((s) => !only || s.task === only);
    if (!late.length) return [];
    const plan = toPlan(view);
    const result = solve(plan, notice(view), [], []);
    if (result.kind === 'on-track') return [];
    const told: TaskId[] = [];
    for (const slip of late.slice(0, 3)) {
      const seen = view.tasks.get(slip.task)!;
      // Once per task and new date. Jira may deliver the same event twice, and the daily check sees it again.
      if (!(await store.claim(`told:${id}:${slip.task}:${seen.end ?? seen.start}`, true))) continue;
      await ask(caller, 'app', 'POST', path`/rest/api/3/issue/${slip.task}/comment`, {
        body: doc([say(`Still On noticed that this task is ${daysText(slip.days)} late. ${slip.reason ?? ''} As things stand, "${clean(plan.goal.title, 80)}" would finish on ${result.without.finish}, ${daysText(result.without.daysLate)} after ${plan.goal.date}.`)], [say('Open Still On in this project to see the cheapest way to still make the date.')]),
        properties: [{ key: 'still-on', value: { tag: `late:${id}` } }],
      });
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
  for (const key of await world.store.list('plan:')) {
    if (world.now().getTime() - started > 45_000) return;
    await checkPlan(appCaller(world), key.slice('plan:'.length));
  }
}
