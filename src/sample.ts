/**
 * The sample launch as real Jira tasks, made in the project that is open. Not in a project of its own:
 * creating projects needs the "Manage Jira global settings" permission at install and a Jira admin at run time,
 * and whoever opened Still On is in a project already.
 *
 * It is made in small steps. Each call does as many as fit into its time and says how far it is.
 */
import type { Api } from '../core/api';
import type { Change, Option, TaskId } from '../core/types';
import { firstLaunchDay, sampleLaunch, type Sample } from './engine';
import { ask, blockType, fetchTasks, few, findFields, link, MARK, myPermissions, searchTasks, type Mark, type Permission, type Seen } from './jira';
import { dayIn } from './plan';
import { path, type Caller } from './ports';
import { addTo, forgetRescues, plansIn, plansWatching, takeFrom, writeOptions, writePlanRecord, planKey } from './records';
import { explain, JiraRefused, stop } from './trouble';
import { dayFrom } from './valid';
import { list } from './words';

export const SAMPLE_LABEL = 'still-on-sample';
const PER_STEP = 10;
/** Longer than any call can run, so a turn older than this belongs to a call that died. */
const TURN_MS = 30_000;

interface Step { kind: 'tasks' | 'links' | 'status' | 'plan'; from: number; count: number }
interface State {
  id: string;
  project: string;
  projectName: string;
  timeZone: string;
  today: string;
  /** The chosen launch day, if somebody chose one. */
  launch?: string;
  /** Part of the sample -> the Jira task made for it. */
  keys: Record<string, TaskId>;
  done: number;
  /** Set once removal has begun, so nothing new is added while things disappear. */
  removing?: boolean;
  removed: number;
}
interface Piece { part: string; title: string; status: 'todo' | 'doing' | 'done'; start: string; end: string; blockedBy: string[]; mark: Mark }

const stateKey = (project: string) => `sample:${project}`;

function pieces(sample: Sample, id: string): Piece[] {
  const open = sample.plan.tasks.map((t): Piece => ({
    part: t.id, title: t.title, status: t.status, start: t.start, end: t.end, blockedBy: t.blockedBy,
    mark: { sample: id, part: t.id, project: t.project, ...(t.owner ? { owner: t.owner } : {}), ...(t.type ? { kind: t.type } : {}), ...(t.status === 'todo' ? {} : { status: t.status }) },
  }));
  const finished = sample.finished.map((t): Piece => ({
    part: t.id, title: t.title, status: 'done', start: t.start, end: t.end, blockedBy: [],
    mark: { sample: id, part: t.id, project: sample.plan.goal.project, ...(t.owner ? { owner: t.owner } : {}), kind: t.type, status: 'done', took: t.days },
  }));
  return [...finished, ...open];
}
function stepsFor(all: Piece[]): Step[] {
  const chunk = (kind: Step['kind'], total: number, size: number) => Array.from({ length: Math.ceil(total / size) }, (_, i) => ({ kind, from: i * size, count: Math.min(size, total - i * size) }));
  return [...chunk('tasks', all.length, PER_STEP), ...chunk('links', linksOf(all).length, PER_STEP), ...chunk('status', moving(all).length, PER_STEP), { kind: 'plan', from: 0, count: 1 }];
}
const linksOf = (all: Piece[]) => all.flatMap((p) => p.blockedBy.map((b) => ({ blocker: b, blocked: p.part })));
const moving = (all: Piece[]) => all.filter((p) => p.status !== 'todo');

/** One call at a time does a given step. Somebody pressing the button twice just sees the progress of the first. */
async function turn(caller: Caller, name: string): Promise<string | null> {
  const { store, now } = caller.world;
  for (let n = 0; ; n++) {
    const key = `turn:${name}:${n}`;
    if (await store.claim(key, now().getTime())) return key;
    const since = await store.get<number>(key);
    if (since !== undefined && now().getTime() - since < TURN_MS) return null;
  }
}

function launchIn(value: unknown, today: string): string {
  const launch = dayFrom(value, 'The launch date');
  const first = firstLaunchDay(today);
  if (launch < first) throw stop('bad-input', `The sample launch needs 19 working days, so the earliest launch date is ${first}.`);
  if (launch > `${Number(today.slice(0, 4)) + 1}${today.slice(4)}`) throw stop('bad-input', 'Choose a launch date within the next year.');
  if ([0, 6].includes(new Date(launch).getUTCDay())) throw stop('bad-input', 'Choose a launch date from Monday to Friday.');
  return launch;
}

/** What adding the sample takes. Deleting is only needed to remove it, and new company-managed projects give that to nobody. */
export const TO_ADD = ['CREATE_ISSUES', 'EDIT_ISSUES', 'LINK_ISSUES', 'TRANSITION_ISSUES'] as const;
const WORDS = { CREATE_ISSUES: 'create', EDIT_ISSUES: 'edit', LINK_ISSUES: 'link', TRANSITION_ISSUES: 'move' };
/** For the page to say before and after adding. */
export const cantRemove = (may: Set<Permission>): { cantRemove?: string } => (TO_ADD.every((p) => may.has(p)) && !may.has('DELETE_ISSUES')
  ? { cantRemove: "You can't delete tasks in this project, so the sample's tasks stay in Jira until somebody who can deletes them. A Jira admin can give you that right." } : {});

export async function addSample(caller: Caller, projectKey: unknown, launch?: unknown): Promise<Api['addSample']['reply']> {
  const { store, now } = caller.world;
  if (typeof projectKey !== 'string' || !projectKey || projectKey !== caller.projectKey) throw stop('bad-input', 'Open Still On in the project that should get the sample.');
  let state = await store.get<State>(stateKey(projectKey));
  if (state?.removing) throw stop('bad-input', 'The sample is being removed right now. Add it again when that is finished.');
  // Every time, because somebody else can be the one who goes on with it.
  const may = await myPermissions(caller, projectKey, [...TO_ADD, 'DELETE_ISSUES']);
  const missing = TO_ADD.filter((p) => !may.has(p));
  if (missing.length) throw stop('not-allowed', `To add the sample, you need permission to ${list(missing.map((p) => WORDS[p]))} tasks in this project. Try a project where you have it.`);
  if (!state) {
    const [me, project] = await Promise.all([ask(caller, 'user', 'GET', path`/rest/api/3/myself`), ask(caller, 'user', 'GET', path`/rest/api/3/project/${projectKey}`)]);
    const timeZone = me.timeZone ?? 'UTC';
    const today = dayIn(timeZone, now());
    const fresh: State = { id: caller.world.id(), project: projectKey, projectName: project.name, timeZone, today, ...(launch == null ? {} : { launch: launchIn(launch, today) }), keys: {}, done: 0, removed: 0 };
    state = (await store.claim(stateKey(projectKey), fresh)) ? fresh : (await store.get<State>(stateKey(projectKey)))!;
  }
  const sample = sampleLaunch(state.today, state.launch);
  const all = pieces(sample, state.id);
  const steps = stepsFor(all);
  const total = steps.reduce((n, s) => n + s.count, 0);
  const progress = (s: State) => ({ plan: s.id, made: steps.slice(0, s.done).reduce((n, step) => n + step.count, 0), total, ...cantRemove(may) });

  // A few seconds per call, so the page can show that something is happening.
  const pause = now().getTime() + 4000;
  while (state.done < steps.length && now().getTime() < pause) {
    const name = `sample:${state.id}:${state.done}`;
    const mine = await turn(caller, name);
    if (!mine) break;
    // Another call may have gone on, or failed after it had made some of the tasks. What it recorded counts.
    const latest: State | undefined = await store.get<State>(stateKey(projectKey));
    if (!latest || latest.removing || latest.done !== state.done) break;
    state = latest;
    try {
      state = { ...(await doStep(caller, state, steps[state.done]!, all, sample)), done: state.done + 1 };
      await keep(caller, state);
    } catch (error) {
      // The next call may go ahead at once.
      await store.set(mine, 0);
      throw explain(error, 'make the sample tasks');
    }
  }
  if (state.done === steps.length) await store.remove(steps.flatMap((_, i) => [0, 1, 2].map((n) => `turn:sample:${state!.id}:${i}:${n}`)));
  return progress(state);
}

/** Stores how far the sample is, unless somebody has begun to remove it meanwhile. Then what was just made goes, too. */
async function keep(caller: Caller, state: State): Promise<void> {
  const { store } = caller.world;
  const latest = await store.get<State>(stateKey(state.project));
  if (latest && !latest.removing) return store.set(stateKey(state.project), state);
  await store.set(stateKey(state.project), { ...state, removing: true });
  await removeSample(caller);
  throw stop('bad-input', 'The sample was removed while it was being added.');
}

async function doStep(caller: Caller, state: State, step: Step, all: Piece[], sample: Sample): Promise<State> {
  const range = <T>(list: T[]) => list.slice(step.from, step.from + step.count);
  switch (step.kind) {
    case 'tasks': return { ...state, keys: await makeTasks(caller, state, range(all)) };
    case 'links': {
      const type = await blockType(caller).catch((error) => { throw error instanceof JiraRefused && !error.busy ? stop('bad-input', 'Links between tasks are switched off in this Jira. A Jira admin can switch them on under System, Issue linking.') : error; });
      await few(range(linksOf(all)), (l) => link(caller, 'user', type, state.keys[l.blocker]!, state.keys[l.blocked]!));
      return state;
    }
    case 'status': await few(range(moving(all)), (p) => moveTo(caller, state.keys[p.part]!, p.status as 'doing' | 'done')); return state;
    case 'plan': await makePlan(caller, state, sample); return state;
  }
}

/** Returns the keys of all tasks made so far. They are stored as soon as Jira names them: only a recorded task is ever changed or deleted. */
async function makeTasks(caller: Caller, state: State, wanted: Piece[]): Promise<Record<string, TaskId>> {
  let { keys } = state;
  const { type, has } = await taskType(caller, state.project);
  const { start } = await findFields(caller);
  const startField = start.find((f) => has.has(f)) ?? start[0];
  const missing = wanted.filter((p) => !keys[p.part]);
  if (missing.length) {
    const made = await create(caller, state.project, type, has, startField, missing);
    keys = { ...keys, ...made.keys };
    await keep(caller, { ...state, keys });
    if (made.refused) throw made.refused;
  }
  // Fields that aren't on the project's create screen can still be set afterwards.
  const late = (p: Piece) => ({ ...(has.has('duedate') ? {} : { duedate: p.end }), ...(startField && !has.has(startField) ? { [startField]: p.start } : {}) });
  await few(wanted.filter((p) => Object.keys(late(p)).length), async (p) => {
    const edit = (body: unknown) => ask(caller, 'user', 'PUT', path`/rest/api/3/issue/${keys[p.part]!}`, body);
    try { await edit({ fields: late(p) }); } catch (error) {
      if (!(error instanceof JiraRefused) || error.status !== 400) throw error;
      await edit({ fields: {}, properties: [{ key: MARK, value: { ...p.mark, end: p.end, start: p.start } }] });
    }
  });
  return keys;
}

async function create(caller: Caller, project: string, type: string, has: Set<string>, startField: string | undefined, missing: Piece[]): Promise<{ keys: Record<string, TaskId>; refused: JiraRefused | null }> {
  const keys: Record<string, TaskId> = {};
  const reply = await ask(caller, 'user', 'POST', path`/rest/api/3/issue/bulk`, {
    issueUpdates: missing.map((p) => ({
      fields: {
        project: { key: project }, issuetype: { id: type }, summary: p.title,
        ...(has.has('duedate') ? { duedate: p.end } : {}), ...(startField && has.has(startField) ? { [startField]: p.start } : {}),
        // Otherwise Jira gives them to the project lead, who would wonder why.
        ...(has.has('assignee') ? { assignee: null } : {}),
        ...(has.has('labels') ? { labels: [SAMPLE_LABEL] } : {}),
      },
      properties: [{ key: MARK, value: { ...p.mark, ...(startField ? {} : { start: p.start }) } }],
    })),
  });
  const failed = new Map<number, any>((reply.errors ?? []).map((e: any) => [e.failedElementNumber, e.elementErrors]));
  const made = [...(reply.issues ?? [])];
  missing.forEach((p, i) => { if (!failed.has(i)) keys[p.part] = made.shift().key; });
  const first = [...failed.values()][0];
  return { keys, refused: first ? new JiraRefused(400, first.errorMessages ?? [], first.errors ?? {}) : null };
}

/** A plain task type that can be created with nothing but a title. Projects can demand more, so this looks before it tries. */
async function taskType(caller: Caller, project: string): Promise<{ type: string; has: Set<string> }> {
  const reply = await ask(caller, 'user', 'GET', path`/rest/api/3/issue/createmeta/${project}/issuetypes?maxResults=100`);
  const types = (reply.issueTypes ?? reply.createMetaIssueType ?? []).filter((t: any) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  types.sort((a: any, b: any) => Number(isTask(b)) - Number(isTask(a)));
  let demands = '';
  for (const type of types.slice(0, 6)) {
    const page = await ask(caller, 'user', 'GET', path`/rest/api/3/issue/createmeta/${project}/issuetypes/${type.id}?maxResults=200`);
    const fields: any[] = page.fields ?? page.results ?? [];
    const extra = fields.filter((f) => f.required && !f.hasDefaultValue && !['summary', 'project', 'issuetype', 'reporter'].includes(f.fieldId ?? f.key));
    if (!extra.length) return { type: String(type.id), has: new Set(fields.map((f) => f.fieldId ?? f.key)) };
    demands ||= extra.map((f) => f.name).join(', ');
  }
  throw stop('bad-input', demands ? `Every new task in this project needs more than a title (${demands}), so Still On can't add the sample here. Open another project and try there.` : 'Still On can\'t create tasks in this project. Open another project and try there.');
}
const isTask = (t: any) => /^task$/i.test(t.untranslatedName ?? t.name);

/** Workflows differ, so this walks towards the wanted status one allowed step at a time. */
async function moveTo(caller: Caller, key: TaskId, wanted: 'doing' | 'done') {
  const goal = wanted === 'done' ? 'done' : 'indeterminate';
  const [seen] = await fetchTasks(caller, 'user', [key]);
  if (!seen || seen.status === wanted) return;
  const visited = new Set<string>();
  for (let hop = 0; hop < 5; hop++) {
    const { transitions = [] } = await ask(caller, 'user', 'GET', path`/rest/api/3/issue/${key}/transitions?expand=transitions.fields`);
    const open = transitions.filter((t: any) => !visited.has(t.to.id) && !Object.values(t.fields ?? {}).some((f: any) => f.required && !f.hasDefaultValue));
    const next = open.find((t: any) => t.to.statusCategory.key === goal) ?? open.find((t: any) => t.to.statusCategory.key === 'indeterminate');
    if (!next) return;
    visited.add(next.to.id);
    await ask(caller, 'user', 'POST', path`/rest/api/3/issue/${key}/transitions`, { transition: { id: next.id } });
    if (next.to.statusCategory.key === goal) return;
  }
}

async function makePlan(caller: Caller, state: State, sample: Sample) {
  const { store } = caller.world;
  const key = (part: string) => state.keys[part]!;
  const move = (c: Change): Change => (c.kind === 'overlap' ? { ...c, task: key(c.task), before: key(c.before) } : { ...c, task: key(c.task) });
  const options = sample.options.map((o): Option => ({ ...o, change: move(o.change), evidence: o.evidence.map((e) => ({ ...e, ...(e.tasks ? { tasks: e.tasks.map(key) } : {}) })) }));
  const byTask = new Map<TaskId, Option[]>();
  for (const o of options) byTask.set(o.change.task, [...(byTask.get(o.change.task) ?? []), o]);
  await few([...byTask], ([task, list]) => writeOptions(store, task, list));
  const { plan } = sample;
  await writePlanRecord(store, {
    id: state.id, title: plan.title, date: plan.goal.date, project: state.project, projectName: state.projectName, jql: null, goalTask: null,
    own: Object.values(state.keys).sort(), elsewhere: [], needs: plan.goal.needs.map(key),
    protects: plan.protectedGoals.map((g) => ({ ...g, needs: g.needs.map(key) })),
    agreed: Object.fromEntries(plan.tasks.map((t) => [key(t.id), { start: t.start, end: t.end }])),
    calendar: plan.calendar, goalTitle: plan.goal.title, ...(plan.currency ? { currency: plan.currency } : {}), timeZone: state.timeZone, people: plan.people.map((p) => ({ ...p, demo: true })), sample: true, createdBy: caller.person,
  });
  await addTo(store, plansIn(state.project), state.id);
  await addTo(store, plansWatching(state.project), state.id);
}

/**
 * Removes the sample of the open project: only tasks that were recorded when they were made and still carry the mark.
 * The mark alone proves nothing, because it goes along when somebody copies a task and anybody who can edit can write it.
 */
export async function removeSample(caller: Caller): Promise<Api['removeSample']['reply']> {
  const { store, now } = caller.world;
  const project = caller.projectKey;
  const state = project ? await store.get<State>(stateKey(project)) : undefined;
  if (!project || !state) return { removed: 0, left: 0 };
  const may = await myPermissions(caller, project, ['EDIT_ISSUES', 'DELETE_ISSUES']);
  if (!may.size) throw stop('not-allowed', 'You need permission to edit tasks in this project to remove the sample.');
  if (!state.removing) await store.set(stateKey(project), { ...state, removing: true });
  await takeFrom(store, plansIn(project), state.id);
  await takeFrom(store, plansWatching(project), state.id);
  const ours = (await fetchTasks(caller, 'user', Object.values(state.keys))).filter((t) => t.mark.sample === state.id);
  const kept: Seen[] = [];
  // Jira doesn't let this person delete these. Still On forgets the sample all the same, or nobody could add a new one.
  const locked: Seen[] = may.has('DELETE_ISSUES') ? [] : [...ours];
  let removed = 0;
  for (let i = 0; may.has('DELETE_ISSUES') && i < ours.length && now().getTime() < caller.deadline - 6000; i += 5) {
    await few(ours.slice(i, i + 5), async (task) => {
      try { await ask(caller, 'user', 'DELETE', path`/rest/api/3/issue/${task.key}`); removed += 1; } catch (error) {
        if (error instanceof JiraRefused && error.status === 404) { removed += 1; return; }
        if (error instanceof JiraRefused && error.status === 400) { kept.push(task); return; }
        if (error instanceof JiraRefused && error.status === 403) { locked.push(task); return; }
        throw explain(error, 'remove the sample');
      }
    }, 5);
  }
  const left = ours.length - removed - kept.length - locked.length;
  if (left > 0) return { removed, left };
  // The search can still list what was just deleted, so what it finds is read once more.
  const { tasks: labelled } = await searchTasks(caller, 'user', `project = "${project}" AND labels = "${SAMPLE_LABEL}"`, 200);
  const unsure = (await fetchTasks(caller, 'user', labelled.map((t) => t.key))).filter((t) => ![...kept, ...locked].some((k) => k.key === t.key));
  await few(Object.values(state.keys), (task) => writeOptions(store, task, []));
  await forgetRescues(store, state.id);
  await store.remove([planKey(state.id), stateKey(project)]);
  const reasons = [
    ...(kept.length ? [`Somebody added subtasks to ${keysText(kept)}.`] : []),
    ...(unsure.length ? [`${keysText(unsure)} ${unsure.length === 1 ? "has the sample label, but Still On can't be sure that it made it" : "have the sample label, but Still On can't be sure that it made them"}.`] : []),
  ];
  if (locked.length) {
    const one = locked.length === 1;
    const found = locked.every((t) => labelled.some((l) => l.key === t.key)) ? ` In Jira, search for labels = "${SAMPLE_LABEL}" to see them all.` : '';
    throw stop('bad-input', [`The sample is gone from Still On, but ${locked.length} sample ${one ? 'task stays' : 'tasks stay'} in Jira: ${keysText(locked)}. You can't delete tasks in this project. Ask somebody who can to delete ${one ? 'it' : 'them'}, or ask a Jira admin for that right.${found}`, ...reasons].join(' '));
  }
  if (reasons.length) {
    const one = kept.length + unsure.length === 1;
    throw stop('bad-input', `The sample is gone, except ${keysText([...kept, ...unsure])}. ${reasons.join(' ')} Delete ${one ? 'it' : 'them'} in Jira if you don't need ${one ? 'it' : 'them'}.`);
  }
  return { removed, left: 0 };
}
/** "KET-1, KET-2", and for many in a row "KET-1 to KET-28". */
function keysText(tasks: Seen[]): string {
  const parts = tasks.map(({ key }) => ({ key, project: key.replace(/\d+$/, ''), n: Number(/\d+$/.exec(key)![0]) })).sort((a, b) => a.project.localeCompare(b.project) || a.n - b.n);
  const runs: (typeof parts)[] = [];
  for (const p of parts) { const last = runs.at(-1)?.at(-1); if (last && last.project === p.project && last.n + 1 === p.n) runs.at(-1)!.push(p); else runs.push([p]); }
  return runs.flatMap((run) => (run.length > 10 ? [`${run[0]!.key} to ${run.at(-1)!.key}`] : run.map((p) => p.key))).join(', ');
}
