/** Notices slips while nobody has Still On open, and says so once on the late task. */
import type { Slip, TaskId } from '../core/types';
import { daysMissed, PlanError, workdays } from './engine';
import { ask, findFields } from './jira';
import { look, notice, toPlan, wholeProject } from './plan';
import { path, type Caller, type World } from './ports';
import { plansIn, readCurrent, readPlanRecord } from './records';
import { JiraRefused, Stop } from './trouble';
import { daysText, doc, longDay, longDays, say } from './words';

/** Comments per plan and day, so nobody finds twenty at once. */
const MOST_A_DAY = 3;
const MOST_TRIES = 10;
const NEXT = 'daily-next';

/** Nobody is signed in when Jira sends an event, so everything is read as the app. */
const background = (world: World, projectKey: string | null, once: Caller['once']): Caller =>
  ({ world: { ...world, http: (request) => world.http({ ...request, as: 'app' }) }, person: 'plan-b', via: 'background', projectKey, issueKey: null, deadline: world.now().getTime() + 15_000, once });

/** Checks one plan. With `only`, just that task is reported, because the event was about it. */
export async function checkPlan(caller: Caller, id: string, only?: TaskId): Promise<TaskId[]> {
  const { store } = caller.world;
  const [record, rescue] = await Promise.all([readPlanRecord(store, id), readCurrent(store, id)]);
  if (!record) return [];
  // People are already dealing with it, or Still On is changing the dates itself.
  if (rescue && (['choosing', 'asking'].includes(rescue.stage) || rescue.busy)) return [];
  // Everybody agreed, but nobody has saved yet. Only what that plan doesn't count with is news.
  const agreed = rescue?.stage === 'agreed' ? rescue.chosen!.schedule : null;
  const inPlan = ({ task, days }: Slip) => { const [slot, before] = [agreed?.[task], record.agreed[task]]; return !!slot && (!!slot.skipped || (!!before && days <= workdays(record.calendar, before.end, slot.end))); };
  // A new task can be part of a plan about the whole project. Any other plan names its tasks.
  if (only && record.jql !== wholeProject(record.project) && !record.own.includes(only) && !record.elsewhere.includes(only)) return [];
  // Nobody can still make a date that passed weeks ago.
  if (Date.parse(record.date) < caller.world.now().getTime() - 30 * 86_400_000) return [];
  try {
    const view = await look(caller, record);
    const all = notice(view);
    // Readers of a task in another project may not know that this plan exists. There, only the page shows the delay.
    const here = all.filter((s) => (!only || s.task === only) && !inPlan(s) && view.tasks.get(s.task)!.projectKey === record.project);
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
        body: doc([say(`Still On noticed that this task is ${daysText(slip.days)} late. ${longDays(slip.reason ?? '')} That puts ${longDay(plan.goal.date)} at risk.`)], [say(agreed ? 'An agreed plan is already waiting in Still On, so save it to Jira or drop it there before you look for a way around this delay.' : 'Open Still On to see whether you can still make it, and how.')]),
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

/** Only its dates can make a task late. */
export async function onIssueChange(world: World, event: any): Promise<TaskId[]> {
  const items: any[] = event?.changelog?.items ?? [];
  const { key, fields } = event?.issue ?? {};
  const project = fields?.project?.key ?? key?.replace(/-\d+$/, '');
  // Jira has plenty of other date fields, and people change them all the time.
  const due = (i: any) => i.fieldId === 'duedate' || i.field === 'duedate';
  if (!key || !items.some((i) => due(i) || String(i.fieldId).startsWith('customfield_'))) return [];
  const caller = background(world, project, new Map());
  if (!items.some(due)) {
    const { start } = await findFields(caller);
    if (!items.some((i) => start.includes(i.fieldId))) return [];
  }
  const told: TaskId[] = [];
  // Only plans of this project: a task in another one is never commented on.
  for (const id of (await world.store.get<string[]>(plansIn(project))) ?? []) told.push(...(await checkPlan(caller, id, key)));
  return told;
}

/** Once a day, for what no event tells: a task that should have started or finished by now. */
export async function daily(world: World): Promise<void> {
  const started = world.now().getTime();
  const plans = (await world.store.list('plan:')).sort();
  // Where yesterday ran out of time. That plan may be gone by now, so the next one after it will do.
  const from = await world.store.get<string>(NEXT);
  const once: Caller['once'] = new Map();
  const first = from ? Math.max(0, plans.findIndex((k) => k >= from)) : 0;
  for (const key of [...plans.slice(first), ...plans.slice(0, first)]) {
    if (world.now().getTime() - started > 40_000) { await world.store.set(NEXT, key); return; }
    try { await checkPlan(background(world, null, once), key.slice('plan:'.length)); } catch (error) { console.error(`${key} could not be checked`, error); }
  }
  if (from) await world.store.remove([NEXT]);
}
