/** Every call in core/api.ts, behind one door. The page, the task panel, Rovo and MCP all come through `handle`. */
import type { AgentApi, Api, Conflict, JiraEdit, MaybeAsker, Problem, Reply } from '../core/api';
import type { Option, Plan, RepairResult, Slip, TaskId } from '../core/types';
import { readHistory, roomElsewhere } from './evidence';
import { PlanError, suggestions, solve } from './engine';
import { hider, INCOMPLETE, tasksIn } from './hide';
import { ask, fetchTasks, few, lacking, myPermissions, searchTasks, type Seen } from './jira';
import { recordPage } from './page';
import { proposalOf } from './proposal';
import { canOverlap, circleProblem, datesOf, dayIn, factsOf, look, notice, openPlan, openPlanInside, planAndNotes, toPlan, watchProjects, wholeProject, type View } from './plan';
import { once, path, type Caller } from './ports';
import { same } from './same';
import { addSample, cantRemove, removeSample, TO_ADD } from './sample';
import {
  isOpen, addTo, flip, forgetRescue, plansIn, plansWatching, readCurrents, readOptions, readRescue, takePlace,
  valueNow, writeOptions, writePlanRecord, writeRescue, type PlanRecord, type RescueRecord, type TaskEdit,
} from './records';
import { agreedHere, allSlips, askedOptions, catchUp, changedTasks, displacedBy, editsFor, everyOption, mergeOptions, pick, questionOn, recalculate, slipText, upToDate, waitingFor } from './rescue';
import { explain, JiraRefused, stop, Stop } from './trouble';
import { answerIn, changeIn, dayFrom, optionIn, slipIn, textIn, whoToAsk } from './valid';
import { changeText, clean, doc, editText, list, longDay, mention, namesFrom, optionText, partsText, questionText, waitsFor, say } from './words';
import { checkPermissions, conflictText, putBack, undoAll, writeAll } from './write';

export type Calls = Api & AgentApi;
type Call = keyof Calls;
type Handler<C extends Call> = (caller: Caller, asked: any) => Promise<Calls[C]['reply']>;

const UNDO_DAYS = 7;
/** A save is over after 25 seconds at the latest, so one that is still marked busy after this has died. */
const DEAD_AFTER = 60_000;
const THROUGH_SKIPPED = 'Your task only waits for the other one through a skipped task, so there is no link you could cut. Link the two tasks in Jira first.';
const HALFWAY = 'The last save stopped halfway. Save again to finish it, and after that you can undo it.';

const incompleteNote = (view: View) => (view.incomplete ? { incomplete: INCOMPLETE } : {});
const plays = (view: View) => view.record.sample && view.may.has('EDIT_ISSUES');

/** Written-down options first, then questions worth asking that come from history. */
async function optionsFor(caller: Caller, view: View, plan: Plan, slips: Slip[] = []): Promise<Option[]> {
  const [recorded, history] = await Promise.all([
    once(caller, `options:${plan.id}`, () => readOptions(caller.world.store, plan.tasks.filter((t) => t.status !== 'done').map((t) => t.id))),
    once(caller, `history:${plan.id}`, () => readHistory(caller, view)),
  ]);
  const inPlan = new Set(plan.tasks.map((t) => t.id));
  // Tasks change hands. The one to ask is whoever has the task now, not whoever had it when this was written down.
  const usable = recorded.filter((o) => tasksIn(o.change).every((k) => inPlan.has(k)) && canOverlap(view, o.change)).map((o) => ({ ...o, ask: whoToAsk(o.change, plan, o.ask) }));
  const found = inWords(view, () => suggestions(plan, slips, history, (k) => view.tasks.get(k)?.kinds ?? [], usable));
  return mergeOptions(usable, [...found, ...roomElsewhere(plan)]);
}

/** The core stops with task keys in its message. Those only go to people who can see the tasks. */
function inWords<T>(view: View, calculate: () => T): T {
  try { return calculate(); } catch (error) {
    if (!(error instanceof PlanError)) throw error;
    if (error.code === 'circular') throw circleProblem(error, view);
    if (error.tasks.some((k) => !view.visible.has(k))) throw stop('bad-input', "Something in a part of this plan you can't see stops the calculation. Ask somebody who can see all of it.");
    throw error;
  }
}

const setup: Handler<'setup'> = async (caller) => {
  const key = caller.projectKey;
  if (!key) throw stop('bad-input', 'Open Still On from a Jira project.');
  const { store } = caller.world;
  const [may, ids] = await Promise.all([
    myPermissions(caller, key, ['BROWSE_PROJECTS', ...TO_ADD, 'DELETE_ISSUES']),
    store.get<string[]>(plansIn(key)),
  ]);
  // An AI can name any project, so the names of its plans are only for people who can open it.
  if (!may.has('BROWSE_PROJECTS')) throw stop('not-found', "Still On can't find that project, or you don't have access to it.");
  const records = [...(await store.getMany<PlanRecord>((ids ?? []).map((id) => `plan:${id}`))).values()];
  // Only needed to say how to begin.
  const open = records.length ? { tasks: [], more: false } : await searchTasks(caller, 'user', `project = "${key}" AND statusCategory != Done ORDER BY duedate ASC`, 100);
  const missing: Api['setup']['reply']['missing'] = [];
  const undated = open.tasks.filter((t) => !datesOf(t)).length;
  const total = open.tasks.length;
  if (!records.length) {
    if (!total) missing.push({ text: 'Your project has no open tasks yet. Add the sample launch to try Still On, or create tasks with dates.' });
    else if (undated === total) missing.push({ text: 'None of your open tasks has a due date yet. Give them dates, so Still On can see what is late.', action: 'add-dates' });
    else {
      if (undated) missing.push({ text: `${undated} of your ${total}${open.more ? '+' : ''} open tasks have no due date, so Still On leaves them out.`, action: 'add-dates' });
      if (!open.tasks.some((t) => t.start)) missing.push({ text: 'None of your tasks has a start date, so each one counts as a single day.', action: 'add-dates' });
      missing.push({ text: 'Pick the date you have to make.', action: 'pick-date' });
    }
  }
  return {
    projectKey: key, me: caller.person, canEdit: may.has('EDIT_ISSUES'), missing, ...cantRemove(may),
    plans: records.map((r) => ({ id: r.id, title: r.title, date: r.date, tasks: r.own.length, demo: r.sample })),
  };
};

const listTasks: Handler<'listTasks'> = async (caller, asked) => {
  const key = caller.projectKey;
  if (!key) throw stop('bad-input', 'Open Still On from a Jira project.');
  const query = clean(asked.query, 100);
  const shown = (tasks: Seen[], more: boolean) => ({ tasks: tasks.map((t) => ({ id: t.key, title: t.title, owner: t.assigneeName, start: t.start, end: t.end })), more });
  const number = /^(?:[a-z][a-z0-9_]*-)?(\d+)$/i.exec(query);
  if (number) return shown((await fetchTasks(caller, 'user', [`${key}-${number[1]}`])).filter((t) => t.status !== 'done'), false);
  // Only letters and digits go into the search, because everything else means something in Jira's query language.
  const words = query.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 6);
  const { tasks, more } = await searchTasks(caller, 'user', [`project = "${key}"`, 'statusCategory != Done', ...words.map((w) => `summary ~ "${w}*"`)].join(' AND ') + ' ORDER BY duedate ASC', 50);
  return shown(tasks, more);
};

/** "key in (KET-1, KET-2)" is what the page sends for ticked tasks. */
const pickedKeys = (jql: string): TaskId[] | undefined => /^\s*key\s+in\s*\(([\w\s,"-]+)\)\s*$/i.exec(jql)?.[1]!.match(/[A-Z][A-Z0-9_]*-\d+/gi)?.map((k) => k.toUpperCase()).sort();

const createPlan: Handler<'createPlan'> = async (caller, asked) => {
  const key = caller.projectKey;
  if (!key) throw stop('bad-input', 'Open Still On from a Jira project.');
  const title = textIn(asked.title, 'a name for the plan', 80);
  const date = dayFrom(asked.date, 'The date');
  const goalTask = asked.goalTask ? textIn(asked.goalTask, 'the goal task', 40).toUpperCase() : null;
  const jql = asked.jql ? textIn(asked.jql, 'the search', 10_000) : wholeProject(key);
  // It would find other tasks for every person, so two people would argue about two different plans.
  if (/currentUser\s*\(/i.test(jql)) throw stop('bad-input', 'Your search uses currentUser(), which means something else for each person. Name the people instead.');
  const picked = pickedKeys(jql);
  if (picked && picked.length > 500) throw stop('too-big', 'Choose at most 500 tasks.');
  const { store } = caller.world;
  const may = await myPermissions(caller, key, ['BROWSE_PROJECTS', 'EDIT_ISSUES']);
  if (!may.has('EDIT_ISSUES')) throw stop('not-allowed', 'You need permission to edit tasks in this project to make a plan.');

  const ids = (await store.get<string[]>(plansIn(key))) ?? [];
  const made = [...(await store.getMany<PlanRecord>(ids.map((id) => `plan:${id}`))).values()].find((r) => r.title === title && r.date === date && r.goalTask === goalTask && (picked ? r.picked?.join() === picked.join() : r.jql === jql));
  if (made) return shownPlan(await openPlanInside(caller, made.id));

  const [me, project] = await Promise.all([ask(caller, 'user', 'GET', path`/rest/api/3/myself`), ask(caller, 'user', 'GET', path`/rest/api/3/project/${key}`)]);
  const timeZone = me.timeZone ?? 'UTC';
  if (date < dayIn(timeZone, caller.world.now())) throw stop('bad-input', 'That date has already passed. Pick the date you still have to make.');
  if (picked) {
    // Said here, before the app looks at them: whether a hidden task is open or due is nobody's business either.
    const visible = new Set((await fetchTasks(caller, 'user', picked)).map((t) => t.key));
    const absent = picked.filter((k) => !visible.has(k));
    if (absent.length) throw stop('not-found', `Jira can't find ${absent.slice(0, 5).join(', ')}${absent.length > 5 ? ` and ${absent.length - 5} more` : ''}, or you can't see ${absent.length === 1 ? 'it' : 'them'}.`);
  }
  let own: TaskId[] = picked ?? [];
  if (goalTask) {
    const [found] = await fetchTasks(caller, 'user', [goalTask]);
    if (!found) throw stop('not-found', `Jira can't find ${goalTask}, or you can't see it.`);
    if (!datesOf(found)) throw stop('bad-input', `${goalTask} has no dates yet. Give it a due date first.`);
    own = [...own, found.key];
  }
  const record: PlanRecord = {
    id: caller.world.id(), title, date, project: key, projectName: project.name, jql: picked ? null : jql, ...(picked ? { picked } : {}), goalTask, own, elsewhere: [], needs: null, protects: [],
    agreed: {}, calendar: { weekend: [0, 6], holidays: [], away: {} }, timeZone, people: [], sample: false, createdBy: caller.person,
  };
  const view = await look(caller, record);
  const plan = toPlan(view);
  if (!plan.goal.needs.length) throw stop('bad-input', picked ? 'None of the tasks you chose is open and has a date. Give them due dates first.' : 'None of the tasks found is due on or before that date, so Still On has nothing to watch. Give your tasks due dates, or pick a later date.');
  await writePlanRecord(store, view.record);
  await addTo(store, plansIn(key), record.id);
  await watchProjects(caller, view);
  return shownPlan(view);
};
const shownPlan = (view: View): Plan => hider(view, []).plan(toPlan(view));

const readPlan: Handler<'readPlan'> = async (caller, asked) => {
  const view = await openPlanInside(caller, asked.plan);
  const { plan, notes } = planAndNotes(view);
  const slips = notice(view);
  const rescue = view.rescue && !['undone', 'dropped'].includes(view.rescue.stage) ? view.rescue : null;
  const [options, asker] = await Promise.all([optionsFor(caller, view, plan, slips), askerIn(caller, plan, rescue)]);
  const show = hider(view, mergeOptions(rescue ? everyOption(rescue) : [], options));
  return {
    plan: show.plan(plan), options: show.options(options), ...(notes.length ? { notes: notes.map(({ task, text }) => ({ task, text })) } : {}), rescue: rescue && show.rescue(rescue),
    noticed: slips.filter((s) => view.visible.has(s.task)), ...asker, ...incompleteNote(view),
  };
};

/**
 * Somebody with a partial view gets the right dates, because hidden tasks count, but only repairs made of
 * options they can see, and no trace of the rest.
 */
const tryslip: Handler<'tryslip'> = async (caller, asked) => {
  const view = await openPlanInside(caller, asked.plan);
  const plan = toPlan(view);
  const slip = slipIn(asked.slip, hider(view, []).plan(plan));
  const slips = allSlips(view, slip);
  const every = await optionsFor(caller, view, plan, slips);
  const show = hider(view, every);
  const options = show.options(every);
  const result = inWords(view, () => solve(plan, slips, options, []));
  const displaced = result.kind === 'plans' ? result.repairs.flatMap((r) => displacedBy(r, plan)).filter((d) => view.visible.has(d.task)) : [];
  return { result: show.result(result), options, ...(displaced.length ? { displaced } : {}), ...incompleteNote(view) };
};

const NO_LONGER = 'That plan no longer works, because something changed in Jira. Look at the plans again and pick one.';

const whatIf: Handler<'whatIf'> = async (caller, asked) => {
  const view = await openPlanInside(caller, asked.plan);
  const plan = toPlan(view);
  const at = caller.world.now().toISOString();
  const running = view.rescue && isOpen(view.rescue) ? inWords(view, () => upToDate(view.rescue!, view, plan, at)) : null;
  const slip = running?.slip ?? slipIn(asked.slip, hider(view, []).plan(plan));
  const slips = allSlips(view, slip);
  const all = running ? [] : await optionsFor(caller, view, plan, slips);
  // As when somebody tries a delay: only what this person can see. People who are being asked already count either way.
  const options = running?.options ?? hider(view, all).options(all);
  const answers = running?.answers ?? [];
  const now = running ? null : inWords(view, () => solve(plan, slips, options, []));
  const listed = now?.kind === 'plans' ? now.repairs : [];
  const before = running ? running.chosen : asked.repair ? listed.find((r) => r.id === asked.repair) : listed[0] ?? null;
  if (before === undefined) throw stop('bad-input', NO_LONGER);
  const every = everyOption({ options, answers });
  // Without a chosen repair, the question is about every change this person would be asked for in any of them.
  const inPlay = new Set(running || asked.repair ? before?.options : listed.flatMap((r) => r.options));
  const refused = every.filter((o) => inPlay.has(o.id) && (asked.change ? o.id === asked.change : !!asked.person) && (!asked.person || o.ask.includes(asked.person)))
    .map((o) => ({ option: o.id, person: asked.person ?? o.ask[0]! }));
  let then = answers;
  for (const { option, person } of refused) {
    // Taking back an offer of their own is a no to the question it answered.
    const offer = then.find((a) => a.verdict === 'counter' && a.offer.id === option && a.person === person);
    const about = offer?.option ?? option;
    then = [...then.filter((a) => !(a.option === about && a.person === person)), { option: about, person, verdict: 'no', reason: 'What if', at }];
  }
  const result = now && !refused.length ? now : inWords(view, () => solve(plan, slips, options, then));
  const show = hider(view, every);
  const next = pick(result, before);
  return { slip: view.visible.has(slip.task) ? slip : { task: '', days: slip.days }, refused: refused.filter((r) => show.options(every).some((o) => o.id === r.option)), before: before && show.repair(before), then: next && show.repair(next), listed: listed.some((r) => r.id === next?.id), result: show.result(result), options: show.options(every), ...incompleteNote(view) };
};

/** More projects than this would take longer than an agent waits. */
const MOST_PROJECTS = 40;
const findPlans: Handler<'findPlans'> = async (caller) => {
  const { store } = caller.world;
  const start = plansIn('');
  const projects = (await store.list(start)).map((k) => k.slice(start.length)).sort();
  const some = projects.slice(0, MOST_PROJECTS);
  // The same rule as in `setup`: the names of plans are only for people who can open the project.
  const open = (await few(some, async (key) => ((await myPermissions(caller, key, ['BROWSE_PROJECTS'])).has('BROWSE_PROJECTS') ? key : null))).filter((k): k is string => !!k);
  const ids = [...(await store.getMany<string[]>(open.map(plansIn))).values()].flat();
  const records = [...(await store.getMany<PlanRecord>(ids.map((id) => `plan:${id}`))).values()].filter((r) => open.includes(r.project));
  return { plans: records.map((r) => ({ id: r.id, title: r.title, date: r.date, project: r.project })), more: projects.length > some.length };
};

/** What Jira calls a kind of project, and how it spells that in an address. */
const KIND: Record<string, string> = { software: 'software', business: 'core', service_desk: 'servicedesk' };
const links: Handler<'links'> = async (caller, asked) => {
  const { store, now, app } = caller.world;
  const { project } = (await openPlanInside(caller, asked.plan)).record;
  const key = `links:${project}`;
  const kept = await store.get<{ at: number; links: AgentApi['links']['reply'] }>(key);
  if (kept && now().getTime() - kept.at < HOUR) return kept.links;
  const [server, found] = await Promise.all([ask(caller, 'user', 'GET', path`/rest/api/3/serverInfo`), ask(caller, 'user', 'GET', path`/rest/api/3/project/${project}`)]).catch((error) => { if (error instanceof JiraRefused) return []; throw error; });
  if (!server) return { project };
  const site = /^https:\/\/[\w.-]+/.exec(String(server?.baseUrl ?? ''))?.[0];
  const [here, kind] = [app(), KIND[found?.projectTypeKey]];
  const known = site ? { project, site, ...(here && kind ? { page: `${site}${path`/jira/${kind}/projects/${found.key}/apps/${here.id}/${here.environment}`}` } : {}) } : { project };
  await store.set(key, { at: now().getTime(), links: known });
  return known;
};

const startRescue: Handler<'startRescue'> = async (caller, asked) => {
  const view = await openPlanInside(caller, asked.plan);
  const { store, now } = caller.world;
  if (view.incomplete) throw stop('not-allowed', `${INCOMPLETE} Somebody who can see all of it has to start this, so nobody is asked for something that can't work.`);
  if (!view.may.has('EDIT_ISSUES')) throw stop('not-allowed', 'You need permission to edit tasks in this project to ask people.');
  const plan = toPlan(view);
  const slip = slipIn(asked.slip, plan);
  const at = now().toISOString();
  const slips = allSlips(view, slip);
  const [options, quiet] = await Promise.all([optionsFor(caller, view, plan, slips), mayNotComment(caller, [...view.tasks.values()].filter((t) => t.status !== 'done'))]);
  const result = inWords(view, () => solve(plan, slips, options, []));
  if (result.kind === 'on-track') throw stop('bad-input', 'Your date still holds with this delay, so you don\'t have to ask anybody.');
  const chosen = result.kind === 'plans' ? result.repairs.find((r) => r.id === asked.repair) : undefined;

  const running = view.rescue;
  // The same request again, for example after a lost reply.
  const isThis = (r: RescueRecord) => isOpen(r) && r.slip.task === slip.task && r.slip.days === slip.days && r.startedBy === caller.person && r.chosen?.id === asked.repair && !r.answers.length;
  if (running && isOpen(running)) {
    if (isThis(running)) return finishStart(caller, view, plan, running, result);
    if (running.stage === 'agreed') throw stop('bad-input', 'You already have an agreed plan waiting, so save it to Jira or drop it before you ask about anything else.');
    if (running.stage === 'choosing') throw stop('bad-input', 'With the answers so far, no plan makes your date. Drop the last question before you ask about anything else.');
    throw stop('bad-input', `People are already being asked about this plan, because ${slipText(running.slip, namesFrom(plan))}. Wait for their answers, or stop asking before you ask about anything else.`);
  }
  if (!chosen) throw stop('bad-input', NO_LONGER);
  // An AI can't start what it never listed, or what looks different now from what the person was shown.
  if (caller.via === 'ai' && asked.proposal !== proposalOf(view.record.id, slip, chosen, options)) throw stop('bad-input', 'That plan has changed, so nobody was asked.');
  const names = namesFrom(plan);
  const record: RescueRecord = {
    id: caller.world.id(), plan: view.record.id, slip, stage: chosen.toAsk.length ? 'asking' : 'agreed', options, answers: [], chosen, version: 1, startedBy: caller.person,
    log: [
      { at, who: caller.person, tasks: [slip.task], text: `${slipText(slip, names)}.` },
      { at, who: caller.person, tasks: chosen.options.flatMap((id) => tasksIn(options.find((o) => o.id === id)!.change)), text: `Asked for: ${options.filter((o) => chosen.options.includes(o.id)).map((o) => optionText(o, names)).join('; ')}.` },
    ],
    facts: factsOf(view), ...(quiet.length ? { quiet } : {}), asked: [], edits: [], told: [],
  };
  // Its id is new, so nobody can have written this version before. Nobody can find it either until it has its place.
  const written = (await writeRescue(store, record, now().getTime()))!;
  const { first } = await takePlace(store, record.plan, running?.id ?? null, record.id);
  if (first) {
    await forgetRescue(store, record.id);
    const theirs = (await readRescue(store, first))!;
    if (isThis(theirs)) return finishStart(caller, view, plan, theirs, result);
    throw new Stop({ code: 'stale', text: 'Somebody else just started asking about this plan.', latest: hider(view, everyOption(theirs)).rescue(theirs) });
  }
  return finishStart(caller, view, plan, written, result);
};
async function finishStart(caller: Caller, view: View, plan: Plan, record: RescueRecord, result: RepairResult) {
  const asked = await askPeople(caller, plan, record);
  const show = hider(view, everyOption(asked));
  return { rescue: show.rescue(asked), result: show.result(result) };
}

/** Puts each new question on its task. If Jira won't take a comment, the question is still in the task panel. */
async function askPeople(caller: Caller, plan: Plan, record: RescueRecord): Promise<RescueRecord> {
  if (record.stage !== 'asking') return record;
  const waiting = waitingFor(record);
  const open = everyOption(record).filter((o) => !record.asked.includes(o.id) && waiting.some((w) => w.option === o.id));
  if (!open.length) return record;
  // Marked as asked before posting: after a crash a comment can be missing, but never be there twice.
  const now = caller.world.now();
  const quiet = [...new Set(open.map((o) => o.change.task))].filter((k) => record.quiet?.includes(k));
  const log = quiet.length ? [...record.log, { at: now.toISOString(), who: 'plan-b' as const, tasks: quiet, text: `Still On wrote no comment on ${quiet.join(', ')}, because whoever started this may not comment there. The question is in Still On, under Apps on the right of the task.` }] : record.log;
  const next = { ...record, log, asked: [...record.asked, ...open.map((o) => o.id)], nudgedAt: now.getTime(), version: record.version + 1 };
  const [written, asker] = await Promise.all([writeRescue(caller.world.store, next, next.nudgedAt, true), askerOf(caller, plan, record)]);
  if (!written) return (await readRescue(caller.world.store, record.id))!;
  await postQuestions(caller, plan, record, open, asker);
  return written;
}

/** Still On writes comments as itself, but only where the person it does that for may comment, too. */
async function mayNotComment(caller: Caller, tasks: (Seen | undefined)[]): Promise<TaskId[]> {
  const known = tasks.filter((t): t is Seen => !!t);
  return (await lacking(caller, new Map([['ADD_COMMENTS' as const, known]]))).flatMap((row) => row.tasks.map((t) => t.key));
}

/** Everybody who can open the task reads these, so they say nothing about other tasks. The rest is in Still On, which knows who may see what. */
async function postQuestions(caller: Caller, plan: Plan, record: RescueRecord, options: Option[], asker: string | null, again = false) {
  const names = namesFrom(plan);
  const waiting = waitingFor(record);
  const place = (task: TaskId) => plan.tasks.find((t) => t.id === task)?.project;
  await few(options.filter((o) => !record.quiet?.includes(o.change.task)), async (option) => {
    const { task } = option.change;
    const who = waiting.filter((w) => w.option === option.id).map((w) => w.person);
    // Nobody is told that they ask themselves.
    const by = asker && !who.includes(record.startedBy) ? asker : null;
    const lead = by ? `${again ? ', this is a friendly reminder. ' : ', '}${by} is asking through Still On: ` : again ? ', this is a friendly reminder from Still On: ' : ', here is a question from Still On: ';
    // Readers of this task may not know that it waits for something in another project.
    const late = record.slip.task === task ? 'This task is' : waitsFor(plan, task, record.slip.task) && place(task) === place(record.slip.task) ? 'A task before yours is' : 'Another task is';
    await comment(caller, task, `ask:${record.id}:${option.id}`, doc(
      [...who.flatMap((p, i) => [...(i ? [say(', ')] : []), mention(p, names.person(p))]), say(`${lead}${questionText(option, plan, who, names, record.chosen?.schedule[task]?.start)} ${late} running late, and your yes would help keep the date, ${longDay(plan.goal.date)}.`)],
      [say('To answer, open Still On under Apps, on the right of this task. Nothing changes until everyone has said yes.')],
    )).catch(() => undefined);
  });
}
/** The name of whoever started this. A question can go out much later, when somebody else's answer changes the plan. */
async function askerOf(caller: Caller, plan: Plan, { startedBy }: RescueRecord): Promise<string | null> {
  const known = plan.people.find((p) => p.id === startedBy)?.name;
  if (known && known !== 'Someone') return clean(known, 60);
  const user = await (startedBy === caller.person ? ask(caller, 'user', 'GET', path`/rest/api/3/myself`) : ask(caller, 'app', 'GET', path`/rest/api/3/user?accountId=${startedBy}`)).catch(() => null);
  return clean(user?.displayName, 60) || null;
}
/** The same for the page. Everybody who gets this rescue also gets the id, and the comment on the task has the name. */
async function askerIn(caller: Caller, plan: Plan, rescue: RescueRecord | null): Promise<MaybeAsker> {
  const name = rescue && (await askerOf(caller, plan, rescue));
  return name ? { asker: { id: rescue.startedBy, name } } : {};
}

const HOUR = 3_600_000;
const remind: Handler<'remind'> = async (caller, asked) => {
  const { record: stored, view, checkVersion } = await openRescue(caller, asked.rescue, asked.version);
  checkVersion();
  if (!view.may.has('EDIT_ISSUES')) throw stop('not-allowed', 'You need permission to edit tasks in this project to remind people.');
  if (view.incomplete) throw stop('not-allowed', `${INCOMPLETE} Somebody who can see all of it has to remind people.`);
  if (stored.stage !== 'asking') throw stop('bad-input', 'You\'re not waiting for an answer from anybody.');
  const now = caller.world.now().getTime();
  const plan = toPlan(view);
  const record = inWords(view, () => upToDate(stored, view, plan, new Date(now).toISOString()));
  if (record.stage !== 'asking') throw stop('bad-input', 'Something changed in Jira, so there is nobody to remind. Reload to see how it stands.');
  const wait = Math.ceil(((record.nudgedAt ?? 0) + HOUR - now) / 60_000);
  if (wait > 0) throw stop('bad-input', `Everybody was asked less than an hour ago. You can remind them again in ${wait} ${wait === 1 ? 'minute' : 'minutes'}.`);
  const names = namesFrom(plan);
  const waiting = waitingFor(record);
  const open = everyOption(record).filter((o) => waiting.some((w) => w.option === o.id));
  const people = [...new Set(waiting.map((w) => names.person(w.person)))];
  // Written first, so two people pressing the button at once send one reminder.
  const next = await advance(caller, view, { ...record, asked: [...new Set([...record.asked, ...open.map((o) => o.id)])], nudgedAt: now, log: [...record.log, { at: new Date(now).toISOString(), who: caller.person, tasks: open.flatMap((o) => tasksIn(o.change)), text: `Reminded ${people.join(', ')}.` }] });
  const known = (o: Option) => record.asked.includes(o.id);
  const asker = await askerOf(caller, plan, record);
  await postQuestions(caller, plan, next, open.filter(known), asker, true);
  await postQuestions(caller, plan, next, open.filter((o) => !known(o)), asker);
  return hider(view, everyOption(next)).rescue(next);
};

/** Speaks as Still On. Where the app may not comment, the person who acts does. */
async function comment(caller: Caller, task: TaskId, tag: string, body: unknown) {
  const send = (as: 'app' | 'user') => ask(caller, as, 'POST', path`/rest/api/3/issue/${task}/comment`, { body, properties: [{ key: 'still-on', value: { tag } }] });
  try { await send('app'); } catch (error) {
    if (!(error instanceof JiraRefused) || error.busy) throw error;
    await send('user');
  }
}

/** Only needed when a save is repeated: the first try may have posted the comment and died before writing that down. */
async function hasComment(caller: Caller, task: TaskId, tag: string): Promise<boolean> {
  const page = await ask(caller, 'app', 'GET', path`/rest/api/3/issue/${task}/comment?orderBy=-created&maxResults=50&expand=properties`);
  return (page.comments ?? []).some((c: any) => (c.properties ?? []).some((p: any) => p.key === 'still-on' && p.value?.tag === tag));
}

async function openRescue(caller: Caller, id: unknown, version: unknown, door: 'plan' | 'question' = 'plan') {
  const record = await readRescue(caller.world.store, id);
  if (!record) throw stop('not-found', "Still On can't find that question, or you don't have access to it.");
  const view = await openPlan(caller, record.plan, record);
  const isAsked = askedOptions(record).some((o) => o.ask.includes(caller.person));
  if (!view.inside && !(door === 'question' && isAsked)) throw stop('not-found', "Still On can't find that question, or you don't have access to it.");
  const show = hider(view, everyOption(record));
  const busy = record.busy && caller.world.now().getTime() - record.busy.at < DEAD_AFTER;
  return {
    record, view, show, busy,
    checkVersion() {
      if (version !== record.version) throw new Stop({ code: 'stale', text: 'Something changed since you opened this. Here is how it stands now.', latest: show.rescue(record) });
    },
  };
}

/** Writes the next version, or tells the caller that somebody was faster. */
async function advance(caller: Caller, view: View, record: RescueRecord, finishing = false): Promise<RescueRecord> {
  const next = await writeRescue(caller.world.store, { ...record, version: record.version + 1 }, caller.world.now().getTime(), finishing);
  if (next) return next;
  const latest = (await readRescue(caller.world.store, record.id))!;
  throw new Stop({ code: 'stale', text: 'Somebody else was faster. Here is how it stands now.', latest: hider(view, everyOption(latest)).rescue(latest) });
}

const answer: Handler<'answer'> = async (caller, asked) => {
  const { record, view, busy, checkVersion } = await openRescue(caller, asked.rescue, asked.version, 'question');
  const plan = toPlan(view);
  const now = caller.world.now().toISOString();
  const current = catchUp(record, view, plan, now);
  const every = everyOption(current);
  const { option: id, person, verdict } = asked.answer ?? {};
  const [was, is] = [everyOption(record), every].map((list) => list.find((o) => o.id === id));
  const speaks = person === caller.person || (String(person).startsWith('demo:') && plays(view));
  const moved = was && current !== record ? changedTasks(record.facts, view).filter((k) => tasksIn(was.change).includes(k)) : [];
  // Nobody agrees to a task they haven't seen the way it is now. A no needs no second look.
  if (moved.length && speaks && [...was!.ask, ...(is?.ask ?? [])].includes(person) && (verdict !== 'no' || !is?.ask.includes(person))) {
    checkVersion();
    if (!record.busy && isOpen(record)) {
      const task = view.visible.has(moved[0]!) ? moved[0]! : 'A task';
      const gone = is && !is.ask.includes(person);
      const next = await askPeople(caller, plan, await advance(caller, view, inWords(view, () => upToDate(record, view, plan, now))));
      throw new Stop({ code: 'stale', text: gone ? `${task} has a new owner in Jira, so the question goes to them now. Here is how it stands.` : `${task} changed in Jira since you were asked. Have a look at how it stands now, then answer again.`, latest: hider(view, everyOption(next)).rescue(next) });
    }
  }
  // Somebody with a partial view may offer only what they can see, or the refusal would tell them about the rest.
  const show = hider(view, every);
  const seen = new Set(show.options(every).map((o) => o.id));
  const given = answerIn(asked.answer, askedOptions(current), every.filter((o) => seen.has(o.id)), show.plan(plan), caller, plays(view));
  if (given.verdict === 'counter' && !canOverlap(view, given.offer.change)) throw stop('bad-input', THROUGH_SKIPPED);
  const at = given.at;
  const before = record.answers.find((a) => a.option === given.option && a.person === given.person);
  const repeated = before && before.verdict === given.verdict && given.verdict !== 'counter' && (given.verdict === 'yes' || (before as { reason: string }).reason === given.reason);
  if (!repeated) checkVersion();
  if (busy) throw stop('bad-input', 'The agreed plan is being saved right now, so you can\'t answer any more.');
  if (record.busy) throw stop('bad-input', HALFWAY);
  if (!['asking', 'agreed', 'choosing'].includes(record.stage)) throw stop('bad-input', 'This question is closed, so there is nothing left for you to answer.');

  const names = namesFrom(plan);
  const option = every.find((o) => o.id === given.option)!;
  const what = changeText(option.change, names);
  const text = { yes: `Yes: ${what}.`, no: `No: ${what}.${given.verdict === 'no' ? ` "${given.reason}"` : ''}`, counter: given.verdict === 'counter' ? `Instead of "${what}", offered: ${changeText(given.offer.change, names)}${given.offer.onlyWith ? `, but only if ${given.offer.onlyWith.map((id) => changeText(every.find((o) => o.id === id)!.change, names)).join(' and ')}` : ''}.${given.reason ? ` "${given.reason}"` : ''}` : '' }[given.verdict];
  // Every task the sentence names, so it is kept from people who can't see one of them.
  const about = [option, ...(given.verdict === 'counter' ? [given.offer, ...every.filter((o) => given.offer.onlyWith?.includes(o.id))] : [])].flatMap((o) => tasksIn(o.change));
  const answered: RescueRecord = repeated && current === record ? current : {
    ...current,
    answers: [...current.answers.filter((a) => !(a.option === given.option && a.person === given.person)), given],
    log: [...current.log, { at, who: given.person, tasks: about, text }],
  };
  const { record: next, result } = inWords(view, () => recalculate(answered, view, plan, at));
  const written = repeated && current === record ? record : await askPeople(caller, plan, await advance(caller, view, next));
  const after = hider(view, everyOption(written));
  return { rescue: after.rescue(written), result: after.result(result), ...incompleteNote(view) };
};

/** What saving would write, and what moved in Jira since people agreed. */
function conflictsIn(record: RescueRecord, view: View): Conflict[] {
  return changedTasks(record.facts, view).flatMap((key) => {
    const before = record.facts[key];
    const now = view.tasks.get(key);
    if (!before) return [{ task: key, field: 'end' as const, expected: null, now: now?.end ?? now?.start ?? null }];
    const pairs: [Conflict['field'], string | null, string | null][] = [
      ['start', before.start, now?.start ?? null], ['end', before.end, now?.end ?? null], ['owner', before.owner, now?.owner ?? null],
      ['skip', before.skipped ? 'skipped' : null, now?.skipped ? 'skipped' : null], ['link', before.blockers || null, now?.blockers.map((b) => b.key).sort().join(' ') || null],
    ];
    const found = pairs.filter(([, a, b]) => a !== b).map(([field, expected, value]) => ({ task: key, field, expected, now: value }));
    // Only the status changed: it has no field of its own in a conflict, so it is reported with the dates it affects.
    return found.length ? found : [{ task: key, field: 'end' as const, expected: before.end, now: now?.end ?? null }];
  });
}

const preview: Handler<'preview'> = async (caller, asked) => {
  const { record, view } = await openRescue(caller, asked.rescue, undefined);
  const sees = (task: TaskId | null) => !!task && view.visible.has(task);
  // A link has two ends, and either one can be somewhere this person can't look.
  const shown = (list: TaskEdit[]) => list.filter((e) => sees(e.task) && (e.field !== 'link' || sees(e.from ?? e.to)));
  const ends = (keys: string | null) => keys?.split(' ').filter(sees).join(' ') || null;
  const moved = (list: Conflict[]) => list.filter((c) => sees(c.task)).map((c) => (c.field === 'link' ? { ...c, expected: ends(c.expected), now: ends(c.now) } : c)).filter((c) => c.field !== 'link' || c.expected !== c.now);
  if (record.stage === 'saved') return { edits: shown(record.edits), conflicts: [] };
  const plan = toPlan(view);
  // With changes in Jira, what would be written is what the rescue looks like after them.
  return { edits: shown(editsFor(upToDate(record, view, plan, view.today), view, plan)), conflicts: moved(conflictsIn(record, view)) };
};

const save: Handler<'save'> = async (caller, asked) => {
  const { record, view, show, busy, checkVersion } = await openRescue(caller, asked.rescue, asked.version);
  const { world } = caller;
  const at = world.now().toISOString();
  // The same save again: it is done, so only what is missing afterwards (comments, the page) is finished.
  if (busy) throw stop('bad-input', record.busy!.what === 'undo' ? 'This is being undone right now. Give it a few seconds, then reload.' : 'This is being saved right now. Give it a few seconds, then reload.');
  if (record.busy?.what === 'undo') throw stop('bad-input', 'An undo stopped halfway. Undo again to finish it.');
  if (record.stage === 'saved' && (record.askedWith === asked.version || record.version === asked.version)) {
    if (view.incomplete) throw stop('not-allowed', `${INCOMPLETE} This is saved already.`);
    return finishSave(caller, view, record, true);
  }
  // Somebody who never got the reply about a failed save presses the same button again. Nothing changed for them.
  const retry = record.failed?.version === record.version && record.failed.askedWith === asked.version;
  if (!record.busy && !retry) checkVersion();
  if (record.stage !== 'agreed') {
    const names = namesFrom(toPlan(view));
    throw stop('bad-input', record.chosen ? `You can't save yet, because you're still waiting for ${list(show.repair(record.chosen).toAsk.map((p) => names.person(p)))}.` : 'You don\'t have an agreed plan to save yet.');
  }
  if (view.incomplete) throw stop('not-allowed', `${INCOMPLETE} Somebody who can see all of it has to save.`);
  // Even a save that ends in a refusal can drop answers and ask people again.
  if (!view.may.has('EDIT_ISSUES')) throw stop('not-allowed', 'You need permission to edit tasks in this project to save this.');

  const plan = toPlan(view);
  // A save that died has to be finished however large it is. A new one has to leave room first.
  const lock = (r: RescueRecord, askedWith: number) => advance(caller, view, { ...r, busy: { what: 'save' as const, at: world.now().getTime() }, askedWith }, !!r.busy);
  const conflicts = conflictsIn(record, view);
  if (conflicts.length) {
    // A save that died can have written something already. That goes back first, because what it was part of no longer holds.
    const { busy: _, askedWith: __, agreed: ___, ...rest } = record.busy ? await lock(record, record.askedWith!) : record;
    const left = record.busy ? await putBack(caller, record.edits) : [];
    if (record.busy) await rememberOwed(caller, view, left);
    const next = await askPeople(caller, plan, await advance(caller, view, { ...upToDate(rest, view, plan, at), edits: [] }, !!record.busy));
    throw new Stop({ code: 'conflict', text: `${conflictText(conflicts)}${left.length ? leftText(left, plan) : ''}`, conflicts, ...(left.length ? { left: left as JiraEdit[] } : {}), latest: hider(view, everyOption(next)).rescue(next) } as Problem);
  }
  let edits = record.edits;
  if (record.busy) await checkPermissions(caller, edits, view.tasks);
  else {
    edits = editsFor(record, view, plan);
    if (edits.length > 200) throw stop('too-big', `This would change ${edits.length} things in Jira at once, which is more than Still On can safely put back. Make your plan's search narrower.`);
    await checkPermissions(caller, edits, view.tasks);
    // Something an earlier save left behind that this plan doesn't want any more goes back first.
    await clearOwed(caller, view, (o) => !edits.some((e) => sameTarget(e, o)));
  }
  // From here on the plan of what is written is stored, so a save that dies can be continued by the next one.
  // Kept with the save, so that finishing it later and undoing it use the same dates.
  const agreed = record.agreed ?? newlyAgreed(view, record);
  const mine = await lock({ ...record, edits, agreed }, record.busy ? record.askedWith! : asked.version);
  const owed = view.record.owed ?? [];
  const done = await writeAll(caller, edits, (e) => !!record.busy || owed.some((o) => sameTarget(o, e)));
  if (!done.ok) {
    const { busy: _, askedWith, agreed: __, ...rest } = mine;
    const text = `${done.why.text}${done.left.length ? leftText(done.left, plan) : done.began ? ' Still On has put back everything it had already changed.' : ''}`;
    await rememberOwed(caller, view, done.left);
    const failed = await advance(caller, view, { ...rest, edits: [], failed: { askedWith: askedWith!, version: mine.version + 1 }, log: [...mine.log, { at, who: 'plan-b', tasks: [...done.left, ...('conflicts' in done.why ? done.why.conflicts : [])].map((e) => e.task), text: `Saving stopped. ${text}` }] }, true);
    throw new Stop({ ...done.why, text, ...(done.left.length ? { left: done.left as JiraEdit[] } : {}), latest: hider(view, everyOption(failed)).rescue(failed) } as Problem);
  }
  // Before the save counts as done. If this dies in between, saving again repeats it.
  await agreeDates(caller, view, agreed.after, { owed: [] });
  const { busy: _, ...rest } = mine;
  const undoUntil = new Date(world.now().getTime() + UNDO_DAYS * 86_400_000).toISOString();
  const saved = await advance(caller, view, {
    ...rest, stage: 'saved', edits, record: { undoUntil },
    log: [...mine.log, { at, who: caller.person, text: `Saved ${edits.length} ${edits.length === 1 ? 'change' : 'changes'} to Jira.` }],
  }, true);
  return finishSave(caller, view, saved);
};

const sameTarget = (a: TaskEdit, b: TaskEdit) => a.task === b.task && a.field === b.field && a.to === b.to;
const leftText = (left: TaskEdit[], plan: Plan) => ` Still On couldn't put everything back. Please check: ${left.map((e) => `${e.task} (${editText(e, namesFrom(plan))})`).join('; ')}.`;
/** Known as ours from now on, so the next save finishes the job instead of blaming somebody for a change. */
async function rememberOwed(caller: Caller, view: View, left: TaskEdit[]) {
  if (!left.length && !view.record.owed?.length) return;
  view.record = { ...view.record, owed: left };
  await writePlanRecord(caller.world.store, view.record);
}

/** Puts leftovers of a failed save back, or stops and says which ones a person has to look at. */
async function clearOwed(caller: Caller, view: View, which: (owed: TaskEdit) => boolean = () => true) {
  const owed = (view.record.owed ?? []).filter(which);
  if (!owed.length) return;
  const left = await putBack(caller, owed);
  view.record = { ...view.record, owed: [...(view.record.owed ?? []).filter((o) => !owed.includes(o)), ...left] };
  await writePlanRecord(caller.world.store, view.record);
  if (!left.length) return;
  const names = namesFrom(toPlan(view));
  throw new Stop({ code: 'jira-down', left: left as JiraEdit[], text: `An earlier save left something in Jira that Still On still can't put back. Please check: ${left.map((e) => `${e.task} (${editText(e, names)})`).join('; ')}.` });
}

type Dates = PlanRecord['agreed'];
/** The dates people just agreed to, for every task whose date moves with them. Also for one that somebody had already moved in Jira. */
function newlyAgreed(view: View, record: RescueRecord): { before: Dates; after: Dates } {
  const before: Dates = {};
  const after: Dates = {};
  for (const [task, { start, end, skipped }] of Object.entries(record.chosen!.schedule)) {
    const known = view.record.agreed[task];
    if (!known || skipped || view.tasks.get(task)?.status === 'done' || same(known, { start, end })) continue;
    before[task] = known;
    after[task] = { start, end };
  }
  return { before, after };
}
/** From now on a task counts as late when it ends after these. */
async function agreeDates(caller: Caller, view: View, dates: Dates, more: Partial<PlanRecord> = {}) {
  await writePlanRecord(caller.world.store, { ...view.record, ...more, agreed: { ...view.record.agreed, ...dates } });
}

/** Comments and the page. Every step remembers that it is done, so repeating a save fills gaps and repeats nothing. */
async function finishSave(caller: Caller, view: View, record: RescueRecord, again = false) {
  const plan = toPlan(view);
  const names = namesFrom(plan);
  const changed = [...new Set(record.edits.map((e) => e.task))];
  const todo = changed.filter((k) => !record.told.includes(k));
  let next = record;
  let note: string | undefined;
  // Finishing somebody else's save writes to Jira, so looking is not enough.
  if ((todo.length || !record.record?.pageUrl) && (!again || view.may.has('EDIT_ISSUES'))) {
    const told: TaskId[] = [];
    // At the same time as the comments. The save is done, so trouble with one may not hide the other or make it look failed.
    const writing = record.record?.pageUrl ? null : recordPage(caller, view, record, plan, names).catch((error) => {
      console.error('The decision page could not be written', error);
      return { why: 'Something went wrong with Confluence, so no page was written there. Save again to try once more; nothing in Jira is written twice.' };
    });
    const quiet = await mayNotComment(caller, todo.map((k) => view.tasks.get(k))).catch(() => todo);
    const open = todo.filter((k) => !quiet.includes(k));
    await few(open, async (task) => {
      if (again && await hasComment(caller, task, `saved:${record.id}`).catch(() => true)) { told.push(task); return; }
      const who = agreedHere(record, names, task);
      await comment(caller, task, `saved:${record.id}`, doc(
        [say(`Everyone said yes, so Still On has updated this task. ${longDay(plan.goal.date)} is still on.`)],
        record.edits.filter((e) => e.task === task).map((e) => editText(e, names, true)),
        [say(`${who.length ? `${list(who)} said yes to this change.` : task === record.slip.task ? 'Its new dates count with the delay.' : 'It moved because another part of the plan changed.'} You can see the whole plan in Still On.`)],
      )).then(() => told.push(task), () => undefined);
    });
    const page = await writing;
    if (page && 'why' in page) note = page.why;
    const silent = open.filter((k) => !told.includes(k));
    const news: { text: string; tasks?: TaskId[] }[] = [
      ...(silent.length ? [{ text: `Jira didn't take the comment on ${silent.join(', ')}.`, tasks: silent }] : []),
      ...(quiet.length ? [{ text: `Still On wrote no comment on ${quiet.join(', ')}, because the person who saved may not comment there.`, tasks: quiet }] : []),
      ...(page && 'why' in page ? [{ text: page.why }] : []),
      ...(page && 'url' in page ? [{ text: 'Still On wrote your decision down in Confluence.' }] : []),
    ].filter((n) => !record.log.some((l) => l.text === n.text));
    if (told.length || news.length) {
      const now = caller.world.now();
      const at = now.toISOString();
      const wanted = { ...record, told: [...record.told, ...told], version: record.version + 1, record: { ...record.record, ...(page && 'url' in page ? { pageUrl: page.url } : {}) }, log: [...record.log, ...news.map((n) => ({ at, who: 'plan-b' as const, ...n }))] };
      next = (await writeRescue(caller.world.store, wanted, now.getTime(), true)) ?? (await readRescue(caller.world.store, record.id))!;
    }
  }
  return { rescue: hider(view, everyOption(next)).rescue(next), edits: next.edits as JiraEdit[], ...(note ? { note } : {}) };
}

const undo: Handler<'undo'> = async (caller, asked) => {
  const { record, view, show, busy, checkVersion } = await openRescue(caller, asked.rescue, asked.version);
  const { world } = caller;
  const at = world.now().toISOString();
  if (record.stage === 'undone') return { rescue: show.rescue(record), conflicts: [] };
  if (busy) throw stop('bad-input', 'Jira is being changed right now. Give it a few seconds, then reload.');
  if (!record.busy) checkVersion();
  if (record.stage !== 'saved') throw stop('bad-input', 'There is nothing to undo, because nothing was saved.');
  if (record.record?.undoUntil && at > record.record.undoUntil) throw stop('bad-input', `Undo was possible until ${record.record.undoUntil.slice(0, 10)}. Change the dates in Jira instead.`);
  if (view.incomplete) throw stop('not-allowed', `${INCOMPLETE} Somebody who can see all of it has to undo this.`);
  if (!view.may.has('EDIT_ISSUES')) throw stop('not-allowed', 'You need permission to edit tasks in this project to undo this.');
  // Said before anything is written down. What somebody changed since stays, so it needs no permission.
  await checkPermissions(caller, record.edits.filter((e) => valueNow(view.tasks.get(e.task), e) === e.to), view.tasks, 'undone');
  const mine = await advance(caller, view, { ...record, busy: { what: 'undo', at: world.now().getTime() } }, true);
  const { busy: _, ...rest } = mine;
  let conflicts: Conflict[];
  try { conflicts = await undoAll(caller, record.edits); } catch (error) {
    const why = explain(error, 'put everything back');
    const failed = await advance(caller, view, { ...rest, log: [...mine.log, { at, who: 'plan-b', text: `Undo stopped halfway. ${why.problem.text}` }] }, true);
    throw new Stop({ ...why.problem, text: `${why.problem.text} Some changes may already be back. Undo again to finish; it only does what is missing.`, latest: show.rescue(failed) } as Problem);
  }
  const names = namesFrom(toPlan(view));
  const kept = conflicts.map((c) => c.task);
  // Back to what was agreed before, except where somebody has moved on since.
  const { before = {}, after = {} } = record.agreed ?? {};
  await agreeDates(caller, view, Object.fromEntries(Object.entries(before).filter(([k]) => !kept.includes(k) && same(view.record.agreed[k], after[k]))));
  const undone = await advance(caller, view, {
    ...rest, stage: 'undone',
    log: [...mine.log, { at, who: caller.person, tasks: kept, text: conflicts.length ? `Undid the save, except where somebody has changed something since: ${[...new Set(kept)].sort().map((k) => `${k} (${partsText(conflicts.filter((c) => c.task === k).map((c) => c.field)).replace(/\bthe |\bits /g, '')})`).join(', ')}.` : 'Undid the save. Jira is as it was before.' }],
  }, true);
  const back = record.edits.filter((e) => !conflicts.some((c) => c.task === e.task && c.field === e.field));
  const tasks = [...new Set(record.edits.map((e) => e.task))];
  const quiet = await mayNotComment(caller, tasks.map((k) => view.tasks.get(k))).catch(() => tasks);
  await few(tasks.filter((k) => !quiet.includes(k)), (task) => {
    const left = conflicts.filter((c) => c.task === task).map((c) => c.field);
    const undone = back.filter((e) => e.task === task).map((e) => editText(flip(e), names, true));
    const text = !left.length ? 'Still On has undone the change it saved here, so this task is back to how it was.'
      : undone.length ? `Still On has undone the change it saved here, except for ${partsText(left)}, because somebody has changed ${new Set(left).size > 1 ? 'those' : 'that'} since.`
        : `Still On has undone the plan, but left this task as it is, because somebody has changed ${partsText(left)} since.`;
    return comment(caller, task, `undone:${record.id}`, doc([say(text)], undone)).catch(() => undefined);
  });
  return { rescue: hider(view, everyOption(undone)).rescue(undone), conflicts };
};

const drop: Handler<'drop'> = async (caller, asked) => {
  const { record, view, show, busy, checkVersion } = await openRescue(caller, asked.rescue, asked.version);
  if (record.stage === 'dropped') return show.rescue(record);
  checkVersion();
  if (!view.may.has('EDIT_ISSUES')) throw stop('not-allowed', 'You need permission to edit tasks in this project to drop this.');
  if (busy) throw stop('bad-input', 'The agreed plan is being saved right now, so you can\'t drop it.');
  if (record.busy) throw stop('bad-input', HALFWAY);
  if (record.stage === 'saved' || record.stage === 'undone') throw stop('bad-input', record.stage === 'saved' ? 'This is already saved. Undo it instead.' : 'This was already undone.');
  // Somebody who can't see a task can't put it back either, and would never hear about it.
  if (view.incomplete && view.record.owed?.length) throw stop('not-allowed', `${INCOMPLETE} An earlier save left something there, so somebody who can see all of it has to drop this.`);
  await clearOwed(caller, view);
  const next = await advance(caller, view, { ...record, stage: 'dropped', log: [...record.log, { at: caller.world.now().toISOString(), who: caller.person, text: 'Dropped. Nothing in Jira was changed.' }] }, true);
  return hider(view, everyOption(next)).rescue(next);
};

/** The plans a task takes part in: first the one with a question about it, then those with a running rescue. */
async function plansOf(caller: Caller, project: string, task: TaskId): Promise<PlanRecord[]> {
  const { store } = caller.world;
  const lists = await store.getMany<string[]>([plansWatching(project), plansIn(project)]);
  const ids = [...new Set([...(lists.get(plansWatching(project)) ?? []), ...(lists.get(plansIn(project)) ?? [])])];
  const records = [...(await store.getMany<PlanRecord>(ids.map((id) => `plan:${id}`))).values()].filter((r) => r.own.includes(task) || r.elsewhere.includes(task));
  const rescues = await readCurrents(store, records.map((r) => r.id));
  const rank = ({ id }: PlanRecord) => { const r = rescues.get(id); return questionOn(r, task) ? 2 : r && isOpen(r) ? 1 : 0; };
  return records.sort((a, b) => rank(b) - rank(a));
}

const readTask: Handler<'readTask'> = async (caller, asked) => {
  const key = textIn(asked.task ?? caller.issueKey, 'the task', 40);
  const [seen] = await fetchTasks(caller, 'user', [key]);
  if (!seen) throw stop('not-found', `Jira can't find ${key}, or you can't see it.`);
  const [stored, plans] = await Promise.all([readOptions(caller.world.store, [seen.key]), plansOf(caller, seen.projectKey, seen.key)]);
  // An option can be about a second task, which this person may not be allowed to see.
  const others = [...new Set(stored.flatMap((o) => tasksIn(o.change)))].filter((k) => k !== seen.key);
  const visible = new Set([seen.key, ...(await fetchTasks(caller, 'user', others)).map((t) => t.key)]);
  const recorded = stored.filter((o) => tasksIn(o.change).every((k) => visible.has(k)));
  const nothing = { plan: null, recorded, suggested: [], question: null };
  for (const candidate of plans) {
    const view = await openPlan(caller, candidate.id);
    const plan = toPlan(view);
    const asking = view.rescue?.stage === 'asking' ? view.rescue : null;
    const show = hider(view, asking ? everyOption(asking) : []);
    const option = questionOn(asking, seen.key, caller.person);
    if (!view.inside && !option?.ask.includes(caller.person)) continue;
    const [all, asker] = await Promise.all([view.inside ? optionsFor(caller, view, plan, notice(view)) : [], askerIn(caller, plan, option ? asking : null)]);
    const suggested = hider(view, all).options(all).filter((o) => o.source === 'evidence' && o.change.task === seen.key);
    return { plan: show.plan(plan), recorded, suggested, question: asking && option ? { rescue: show.rescue(asking), option: show.question(option), repair: show.repair(asking.chosen!) } : null, ...asker, ...incompleteNote(view) };
  }
  return nothing;
};

/** Asked for this very task: the plan can be in another project, and Jira can lock single tasks. */
const mayDescribe = async (caller: Caller, task: Seen) => [task.owner, task.assignee].includes(caller.person) || !(await lacking(caller, new Map([['EDIT_ISSUES' as const, [task]]]))).length;

const recordOption: Handler<'recordOption'> = async (caller, asked) => {
  const key = textIn(asked.task, 'the task', 40);
  const [seen] = await fetchTasks(caller, 'user', [key]);
  if (!seen) throw stop('not-found', `Jira can't find ${key}, or you can't see it.`);
  const [record] = await plansOf(caller, seen.projectKey, seen.key);
  if (!record) throw stop('not-found', "This task isn't part of a plan yet. Open Still On in the project to make one.");
  const view = await openPlanInside(caller, record.id);
  if (!(await mayDescribe(caller, seen))) throw stop('not-allowed', "Only the task's owner, or somebody who may edit this task, can write this down.");
  const plan = shownPlan(view);
  const change = changeIn(asked.change, plan);
  if (change.task !== seen.key) throw stop('bad-input', 'Your change is about another task.');
  if (!canOverlap(view, change)) throw stop('bad-input', THROUGH_SKIPPED);
  const option: Option = { ...optionIn({ change: asked.change, hurt: asked.hurt, loses: asked.loses, money: asked.money, how: asked.how }, plan, caller.person), id: `rec-${caller.world.id()}`, source: 'recorded' };
  const before = await readOptions(caller.world.store, [seen.key]);
  const known = before.find((o) => same({ ...o, id: '' }, { ...option, id: '' }));
  if (known) return known;
  if (before.length >= 10) throw stop('too-big', 'This task already has 10 options written down. Remove one first.');
  await writeOptions(caller.world.store, seen.key, [...before, option]);
  return option;
};

const forgetOption: Handler<'forgetOption'> = async (caller, asked) => {
  const [seen] = await fetchTasks(caller, 'user', [textIn(asked.task, 'the task', 40)]);
  if (!seen) throw stop('not-found', "Jira can't find that task, or you can't see it.");
  if (!(await mayDescribe(caller, seen))) throw stop('not-allowed', "Only the task's owner, or somebody who may edit this task, can remove this.");
  const before = await readOptions(caller.world.store, [seen.key]);
  if (before.some((o) => o.id === asked.option)) await writeOptions(caller.world.store, seen.key, before.filter((o) => o.id !== asked.option));
  return { done: true };
};

const handlers: { [C in Call]: Handler<C> } = {
  setup, listTasks, createPlan, readPlan, tryslip, whatIf, findPlans, links, startRescue, answer, remind, preview, save, undo, drop, readTask, recordOption, forgetOption,
  addSample: (caller, asked) => addSample(caller, asked.projectKey, asked.launch),
  removeSample: (caller) => removeSample(caller),
};
export const callNames = Object.keys(handlers) as Call[];

/** An AI may look, calculate and start the asking. Answering for a person and changing Jira are not on this list. */
const FOR_AI: ReadonlySet<Call> = new Set<Call>(['setup', 'findPlans', 'links', 'readPlan', 'tryslip', 'whatIf', 'startRescue', 'preview']);

export async function handle<C extends Call>(call: C, who: Caller, asked: Calls[C]['ask']): Promise<Reply<Calls[C]['reply']>> {
  const caller = who.once ? who : { ...who, once: new Map() };
  try {
    if (caller.via === 'ai' && !FOR_AI.has(call)) throw stop('not-allowed', 'An AI can\'t do this. People answer for themselves and save in Jira, on the Still On page or in the task panel.');
    return { ok: true, data: await handlers[call](caller, asked ?? {}) };
  } catch (error) {
    if (error instanceof Stop) return { ok: false, problem: error.problem };
    if (error instanceof PlanError) return { ok: false, problem: { code: error.code === 'too-many-options' ? 'too-big' : 'bad-input', text: error.message } };
    if (error instanceof JiraRefused) return { ok: false, problem: explain(error, 'read this from Jira').problem };
    throw error;
  }
}
