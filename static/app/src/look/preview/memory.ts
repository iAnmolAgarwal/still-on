/**
 * Answers the calls in core/api.ts from memory, with the real engine doing every calculation. It follows the rules of
 * the Forge functions in planb/src: agreed dates, answers that lapse when a task changes, saves that are all or nothing.
 */
import {
  addWorkingDays, agreement, PlanError, repair, sampleLaunch, suggestOptions, tidyPlan, workingDaysBetween,
  type Answer, type Api, type Calendar, type Call, type Conflict, type Day, type FinishedTask, type Goal, type JiraEdit, type LooseTask, type Option,
  type Person, type PersonId, type Plan, type Problem, type Repair, type RepairResult, type Reply, type Rescue, type Slip, type Task, type TaskId,
} from '../core';

type Issue = LooseTask & { skipped?: boolean };
interface Record_ { id: string; title: string; date: Day; own: TaskId[]; needs: TaskId[] | null; protects: Goal[]; people: Person[]; calendar: Calendar; currency?: string; agreed: Record<TaskId, { start: Day; end: Day }>; demo: boolean }
interface Kept extends Rescue { facts: Record<TaskId, string>; edits: JiraEdit[]; nudgedAt: number; before: Map<TaskId, Issue> }

class Stop extends Error { constructor(readonly problem: Problem) { super(problem.text); } }
const stop = (code: 'not-allowed' | 'not-found' | 'too-big' | 'jira-down' | 'bad-input', text: string) => new Stop({ code, text });
const copy = <T,>(v: T): T => structuredClone(v);
const wd = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;

export type Fault = 'none' | 'put-back' | 'left-behind';
export interface World {
  call<C extends Call>(name: C, ask: Api[C]['ask']): Promise<Reply<Api[C]['reply']>>;
  me: PersonId;
  /** The hard moments, switched on from the strip under the preview. */
  canEdit: boolean;
  nextSave: Fault;
  /** Somebody edits a task in Jira while people are answering. Returns what they did, in words. */
  editInJira(): string;
  /** Gives one of the people work in another project that the best plan would push back. */
  addWorkElsewhere(): void;
  /** Fills the project with somebody's own tasks instead of the sample. */
  useOwnProject(): void;
}

export function memory({ today, wait = 0, start = Date.now() }: { today: Day; wait?: number; start?: number }): World {
  const KEY = 'KET';
  const jira = new Map<TaskId, Issue>();
  const plans = new Map<string, Record_>();
  const written = new Map<TaskId, Option[]>();
  const rescues = new Map<string, Kept>();
  const active = new Map<string, string>();
  let finished: FinishedTask[] = [];
  let people: Person[] = [];
  let sample: { pieces: (() => void)[]; made: number; id: string } | null = null;
  let ids = 0;
  const began = Date.now();
  const now = () => new Date(start + (Date.now() - began)).toISOString();

  const isDone = (t: Issue) => t.status === 'done';
  const datesOf = (t: Issue) => { const a = t.start ?? t.end, b = t.end ?? t.start; return a && b ? { start: a < b ? a : b, end: a < b ? b : a } : null; };
  const record = (id: string) => { const r = plans.get(id); if (!r) throw stop('not-found', "Still On can't find that plan, or you don't have access to its project."); return r; };

  function read(r: Record_) {
    const tasks = [...jira.values()].filter((t) => !t.skipped && (r.own.includes(t.id) || t.project !== KEY));
    const has = new Set(tasks.map((t) => t.id));
    // What came after a skipped task waits for what came before it (ENGINE.md, rule 3).
    const through = (ids: TaskId[], seen: TaskId[] = []): TaskId[] => [...new Set(ids.flatMap((b) => (jira.get(b)?.skipped && !seen.includes(b) ? through(jira.get(b)!.blockedBy, [...seen, b]) : [b])))];
    const loose = tasks.map((t): LooseTask => {
      const at = datesOf(t), agreed = r.agreed[t.id];
      const pushed = at && agreed && !isDone(t) && at.end > agreed.end ? agreed : { start: t.start, end: t.end };
      return { id: t.id, title: t.title, project: t.project, owner: t.owner, status: t.status, ...(t.type ? { type: t.type } : {}), ...pushed, blockedBy: through(t.blockedBy).filter((b) => has.has(b)) };
    }).sort((a, b) => (a.start ?? a.end ?? '').localeCompare(b.start ?? b.end ?? ''));
    const needs = r.needs?.filter((k) => has.has(k)) ?? tasks.filter((t) => t.project === KEY && !isDone(t) && (datesOf(t)?.end ?? '9') <= r.date).map((t) => t.id);
    const { plan, notes } = tidyPlan({ id: r.id, title: r.title, today, ...(r.currency ? { currency: r.currency } : {}), tasks: loose, people: r.people, goal: { id: r.id, title: r.title, date: r.date, needs, project: KEY }, protectedGoals: r.protects, calendar: r.calendar });
    return { plan, notes };
  }
  function notice(r: Record_): Slip[] {
    const after = (from: Day, to: Day) => (to <= from ? 0 : workingDaysBetween(r.calendar, addWorkingDays(r.calendar, from, 1), to));
    return [...jira.values()].filter((t) => r.own.includes(t.id) && !t.skipped && !isDone(t)).flatMap((t): Slip[] => {
      const at = datesOf(t), agreed = r.agreed[t.id];
      if (!at) return [];
      if (agreed && at.end > agreed.end) return [{ task: t.id, days: after(agreed.end, at.end), reason: `Its end date in Jira moved from ${agreed.end} to ${at.end}.` }];
      if (at.end < today) return [{ task: t.id, days: after(at.end, today), reason: `It was due on ${at.end} and isn't done.` }];
      if (t.status === 'todo' && at.start < today) return [{ task: t.id, days: after(at.start, today), reason: `It should have started on ${at.start} and hasn't.` }];
      return [];
    }).filter((s) => s.days > 0).sort((a, b) => b.days - a.days);
  }
  const slipsWith = (r: Record_, slip: Slip) => [slip, ...notice(r).filter((s) => s.task !== slip.task)].filter((s) => s.days !== 0);
  function optionsFor(plan: Plan, slips: Slip[] = []): Option[] {
    const known = plan.tasks.filter((t) => t.status !== 'done').flatMap((t) => written.get(t.id) ?? []);
    return [...known, ...suggestOptions({ plan, slips: slips.filter((s) => s.days !== 0), finished, known })];
  }
  const solve = (plan: Plan, slips: Slip[], options: Option[], answers: Answer[]) => repair({ plan, slips, options, answers });

  const nameOf = (id: PersonId | null) => people.find((p) => p.id === id)?.name ?? (id ? 'someone' : 'nobody');
  const taskOf = (id: TaskId) => `${id} "${jira.get(id)?.title ?? ''}"`;
  const says = (o: Option) => {
    const c = o.change;
    switch (c.kind) {
      case 'shorten': return `${taskOf(c.task)} takes ${wd(c.days)} less`;
      case 'skip': return `${taskOf(c.task)} is skipped`;
      case 'handover': return `${nameOf(c.to)} takes over ${taskOf(c.task)}`;
      case 'overlap': return `${taskOf(c.task)} starts while ${taskOf(c.before)} is still running`;
      case 'later': return `${taskOf(c.task)} is done ${wd(c.days)} later`;
    }
  };
  const every = (r: { options: Option[]; answers: Answer[] }) => [...r.options, ...r.answers.flatMap((a) => (a.verdict === 'counter' ? [a.offer] : []))];
  const factOf = (t: Issue) => JSON.stringify([t.start, t.end, t.owner, t.status, !!t.skipped, [...t.blockedBy].sort()]);
  const facts = () => Object.fromEntries([...jira.values()].map((t) => [t.id, factOf(t)]));
  const shown = ({ id, plan, slip, stage, options, answers, chosen, log, version, startedBy, record: saved }: Kept): Rescue => copy({ id, plan, slip, stage, options, answers, chosen, log, version, startedBy, ...(saved ? { record: saved } : {}) });

  function recalculate(k: Kept, r: Record_): { kept: Kept; result: RepairResult } {
    const { plan } = read(r);
    const result = solve(plan, slipsWith(r, k.slip), k.options, k.answers);
    const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
    const was = k.chosen;
    const chosen: Repair | null = result.kind !== 'plans' ? null
      : result.repairs.find((x) => was && same(x.options, was.options)) ?? result.repairs.find((x) => was && x.styles.some((s) => was.styles.includes(s))) ?? result.repairs[0];
    const stage = !chosen ? 'choosing' : chosen.toAsk.length ? 'asking' : 'agreed';
    const log = [...k.log];
    const add = (text: string) => log.push({ at: now(), who: 'plan-b', text });
    if (result.kind === 'on-track') add('The date holds without any change now.');
    else if (result.kind === 'impossible') add(`No plan makes the date any more. The earliest date possible is ${result.earliest}.`);
    else if (chosen && (!was || !same(chosen.options, was.options))) add(`The best plan is now: ${every(k).filter((o) => chosen.options.includes(o.id)).map(says).join('; ')}.`);
    if (stage === 'agreed' && k.stage !== 'agreed') add('Everybody has agreed. Nothing in Jira changes until somebody saves.');
    return { kept: { ...k, chosen, stage, log }, result };
  }
  /** Only agreements about a task that changed lapse. Everybody else's answer stays. */
  function catchUp(k: Kept, r: Record_): Kept {
    const at = facts();
    const changed = new Set(Object.keys(k.facts).filter((id) => k.facts[id] !== at[id]));
    if (!changed.size) return k;
    const touches = (id: string) => { const o = every(k).find((x) => x.id === id); return !!o && changed.has(o.change.task); };
    const lapsed = k.answers.filter((a) => a.verdict !== 'no' && (touches(a.option) || (a.verdict === 'counter' && changed.has(a.offer.change.task))));
    const moved = notice(r).find((s) => s.task === k.slip.task);
    const log = [...k.log, ...[...changed].map((id) => ({ at: now(), who: 'plan-b' as const, text: `${taskOf(id)} changed in Jira.` })),
      ...lapsed.map((a) => ({ at: now(), who: 'plan-b' as const, text: `${nameOf(a.person)}'s yes no longer counts, because it was about a task that changed.` }))];
    return { ...k, facts: at, slip: moved ? { ...k.slip, days: moved.days } : k.slip, answers: k.answers.filter((a) => !lapsed.includes(a)), log };
  }
  function editsFor(k: Kept, r: Record_): JiraEdit[] {
    if (!k.chosen) return [];
    const { plan } = read(r);
    const late = new Set(slipsWith(r, k.slip).map((s) => s.task));
    const edits: JiraEdit[] = [];
    const add = (task: TaskId, field: JiraEdit['field'], from: string | null, to: string | null) => { if (from !== to) edits.push({ task, field, from, to }); };
    for (const t of plan.tasks) {
      const slot = k.chosen.schedule[t.id], seen = jira.get(t.id)!;
      if (!slot || seen.status === 'done') continue;
      if (slot.skipped) { add(t.id, 'skip', null, 'skipped'); continue; }
      add(t.id, 'owner', seen.owner, slot.owner);
      if (!late.has(t.id) && slot.start === t.start && slot.end === t.end) continue;
      if (seen.start) add(t.id, 'start', seen.start, slot.start);
      if (seen.end) add(t.id, 'end', seen.end, slot.end);
    }
    for (const o of every(k)) if (k.chosen.options.includes(o.id) && o.change.kind === 'overlap') add(o.change.task, 'link', o.change.before, null);
    return edits;
  }
  function conflictsOf(k: Kept): Conflict[] {
    return Object.keys(k.facts).flatMap((id): Conflict[] => {
      const a = k.before.get(id), b = jira.get(id);
      if (!a || !b || factOf(a) === factOf(b)) return [];
      return ([['start', a.start, b.start], ['end', a.end, b.end], ['owner', a.owner, b.owner], ['skip', a.skipped ? 'skipped' : null, b.skipped ? 'skipped' : null]] as const)
        .filter(([, x, y]) => (x ?? null) !== (y ?? null)).map(([field, x, y]) => ({ task: id, field, expected: x ?? null, now: y ?? null }));
    });
  }
  function put(e: JiraEdit) {
    const t = jira.get(e.task)!;
    if (e.field === 'start' || e.field === 'end') t[e.field] = e.to;
    if (e.field === 'owner') t.owner = e.to;
    if (e.field === 'skip') t.skipped = e.to !== null;
    if (e.field === 'link') t.blockedBy = e.to ? [...t.blockedBy, e.to] : t.blockedBy.filter((b) => b !== e.from);
  }
  const valueOf = (e: JiraEdit): string | null => {
    const t = jira.get(e.task)!;
    if (e.field === 'start' || e.field === 'end') return t[e.field] ?? null;
    if (e.field === 'owner') return t.owner;
    if (e.field === 'skip') return t.skipped ? 'skipped' : null;
    return t.blockedBy.includes((e.from ?? e.to)!) ? (e.from ?? e.to)! : null;
  };
  const flip = (e: JiraEdit): JiraEdit => ({ ...e, from: e.to, to: e.from });
  function agree(r: Record_, edits: JiraEdit[]) {
    for (const e of edits) if ((e.field === 'start' || e.field === 'end') && e.to && r.agreed[e.task]) r.agreed[e.task] = { ...r.agreed[e.task], [e.field]: e.to };
  }

  const open = (id: string, version?: number) => {
    const k = rescues.get(id);
    if (!k) throw stop('not-found', "Still On can't find that rescue.");
    if (version !== undefined && version !== k.version) throw new Stop({ code: 'stale', text: 'Something changed since you opened this. Here is how it stands now.', latest: shown(k) });
    return { k, r: record(k.plan) };
  };
  const keep = (k: Kept): Kept => { const next = { ...k, version: k.version + 1 }; rescues.set(k.id, next); return next; };
  const mustEdit = (what: string) => { if (!world.canEdit) throw stop('not-allowed', `You need permission to edit tasks in this project to ${what}.`); };
  const newRecord = (title: string, date: Day, own: TaskId[], more: Partial<Record_>): Record_ => ({
    id: `plan-${++ids}`, title, date, own, needs: null, protects: [], people, calendar: { weekend: [0, 6], holidays: [], away: {} }, demo: false,
    agreed: Object.fromEntries([...jira.values()].flatMap((t) => { const at = datesOf(t); return at ? [[t.id, at]] : []; })), ...more,
  });
  function whoToAsk(plan: Plan, c: Option['change']): PersonId[] {
    const owner = (id: TaskId) => plan.tasks.find((t) => t.id === id)?.owner;
    const all = [owner(c.task), c.kind === 'handover' ? c.to : null, c.kind === 'overlap' ? owner(c.before) : null].filter((p): p is string => !!p);
    return all.length ? [...new Set(all)] : [world.me];
  }

  type Handlers = { [C in Call]: (ask: Api[C]['ask']) => Api[C]['reply'] };
  const handlers: Handlers = {
    setup() {
      const openTasks = [...jira.values()].filter((t) => t.project === KEY && !isDone(t) && !t.skipped);
      const undated = openTasks.filter((t) => !datesOf(t)).length;
      const missing: Api['setup']['reply']['missing'] = [];
      if (!plans.size) {
        if (!openTasks.length) missing.push({ text: 'This project has no open tasks yet. Add the sample launch to try Still On, or create tasks with dates.' });
        else {
          if (undated) missing.push({ text: `${undated} of ${openTasks.length} open tasks have no due date. Still On leaves those out.`, action: 'add-dates' });
          missing.push({ text: 'Pick the date you have to make.', action: 'pick-date' });
        }
      }
      return { projectKey: KEY, me: world.me, canEdit: world.canEdit, missing, plans: [...plans.values()].map((r) => ({ id: r.id, title: r.title, date: r.date, tasks: r.own.length, demo: r.demo })) };
    },
    listTasks({ query = '' }) {
      const words = query.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
      const found = [...jira.values()].filter((t) => t.project === KEY && !isDone(t) && !t.skipped && words.every((w) => t.title.toLowerCase().includes(w) || t.id.toLowerCase() === w));
      return { tasks: found.slice(0, 50).map((t) => ({ id: t.id, title: t.title, owner: t.owner && nameOf(t.owner), start: t.start ?? null, end: t.end ?? null })), more: found.length > 50 };
    },
    createPlan({ title, date, jql, goalTask }) {
      mustEdit('make a plan');
      if (!title.trim()) throw stop('bad-input', 'Please fill in a name for the plan.');
      if (date < today) throw stop('bad-input', 'That date has already passed. Pick the date you still have to make.');
      const picked = jql?.match(/[A-Z][A-Z0-9_]*-\d+/g);
      const own = goalTask ? [goalTask] : picked ?? [...jira.values()].filter((t) => t.project === KEY).map((t) => t.id);
      for (const id of own) for (const b of jira.get(id)?.blockedBy ?? []) if (!own.includes(b)) own.push(b);
      const r = newRecord(title.trim(), date, own, goalTask ? { needs: [goalTask] } : {});
      const { plan } = read(r);
      if (!plan.goal.needs.length) throw stop('bad-input', 'None of the tasks found has a due date on or before that date, so there is nothing to watch over. Give the tasks due dates, or pick a later date.');
      plans.set(r.id, r);
      return copy(plan);
    },
    readPlan({ plan: id }) {
      const r = record(id);
      const { plan, notes } = read(r);
      const noticed = notice(r);
      const k = active.has(id) ? rescues.get(active.get(id)!) : undefined;
      return copy({ plan, options: optionsFor(plan, noticed), rescue: k ? shown(k) : null, noticed, ...(notes.length ? { notes: notes.map(({ task, text }) => ({ task, text })) } : {}) });
    },
    tryslip({ plan: id, slip }) {
      const r = record(id);
      const { plan } = read(r);
      const slips = slipsWith(r, slip);
      const options = optionsFor(plan, slips);
      const result = solve(plan, slips, options, []);
      return copy({ result, options });
    },
    startRescue({ plan: id, slip, repair: wanted }) {
      const r = record(id);
      mustEdit('ask people');
      const running = active.has(id) ? rescues.get(active.get(id)!) : undefined;
      if (running && ['asking', 'agreed', 'choosing'].includes(running.stage)) throw stop('bad-input', 'People are already being asked about this plan. Finish or drop that first.');
      const { plan } = read(r);
      const slips = slipsWith(r, slip);
      const options = optionsFor(plan, slips);
      const result = solve(plan, slips, options, []);
      const chosen = result.kind === 'plans' ? result.repairs.find((x) => x.id === wanted) : undefined;
      if (!chosen) throw stop('bad-input', 'That plan no longer works, because something changed in Jira. Look at the plans again and pick one.');
      const at = now();
      const k: Kept = {
        id: `rescue-${++ids}`, plan: id, slip, stage: chosen.toAsk.length ? 'asking' : 'agreed', options, answers: [], chosen, version: 1, startedBy: world.me, facts: facts(), edits: [], nudgedAt: Date.parse(at), before: new Map(copy([...jira])),
        log: [{ at, who: world.me, text: `${taskOf(slip.task)} is ${wd(slip.days)} late.` }, { at, who: world.me, text: `Asked for: ${options.filter((o) => chosen.options.includes(o.id)).map(says).join('; ')}.` }],
      };
      rescues.set(k.id, k);
      active.set(id, k.id);
      return copy({ rescue: shown(k), result });
    },
    answer({ rescue, version, answer: given }) {
      const { k, r } = open(rescue, version);
      if (!['asking', 'agreed', 'choosing'].includes(k.stage)) throw stop('bad-input', 'This rescue is finished, so there is nothing left to answer.');
      const option = every(k).find((o) => o.id === given.option);
      if (!option) throw stop('bad-input', 'That question is no longer being asked. Reload to see the current one.');
      if (!option.ask.includes(given.person)) throw stop('not-allowed', 'Only the people who are asked can answer this question.');
      if (given.person.startsWith('demo:') ? !world.canEdit : given.person !== world.me) throw stop('not-allowed', 'You can only answer for yourself.');
      if (given.verdict === 'no' && !given.reason.trim()) throw stop('bad-input', 'Please fill in a reason, so others know what stands in the way.');
      const a: Answer = given.verdict !== 'counter' ? { ...given, at: now() } : { ...given, at: now(), offer: { ...given.offer, id: `offer-${++ids}`, source: 'counter', ask: [...new Set([given.person, ...whoToAsk(read(r).plan, given.offer.change)])] } };
      const what = says(option);
      const text = a.verdict === 'yes' ? `Yes: ${what}.` : a.verdict === 'no' ? `No: ${what}. "${a.reason}"`
        : `Instead of "${what}", offered: ${says(a.offer)}${a.offer.onlyWith ? `, but only if ${a.offer.onlyWith.map((id) => says(every(k).find((o) => o.id === id)!)).join(' and ')}` : ''}.`;
      const current = catchUp(k, r);
      const next = recalculate({ ...current, answers: [...current.answers.filter((x) => !(x.option === a.option && x.person === a.person)), a], log: [...current.log, { at: a.at, who: a.person, text }] }, r);
      return copy({ rescue: shown(keep(next.kept)), result: next.result });
    },
    preview({ rescue }) {
      const { k, r } = open(rescue);
      if (k.stage === 'saved') return copy({ edits: k.edits, conflicts: [] });
      return copy({ edits: editsFor(k, r), conflicts: conflictsOf(k) });
    },
    remind({ rescue, version }) {
      const { k } = open(rescue, version);
      mustEdit('remind people');
      const left = Math.ceil((k.nudgedAt + 3_600_000 - Date.parse(now())) / 60_000);
      if (left > 0) throw stop('bad-input', `Everybody was asked less than an hour ago. You can remind them again in ${left} ${left === 1 ? 'minute' : 'minutes'}.`);
      return shown(keep({ ...k, nudgedAt: Date.parse(now()), log: [...k.log, { at: now(), who: world.me, text: `Reminded ${k.chosen!.toAsk.map(nameOf).join(', ')}.` }] }));
    },
    save({ rescue, version }) {
      const { k, r } = open(rescue, version);
      if (k.stage !== 'agreed') throw stop('bad-input', 'Not everybody has agreed yet.');
      const conflicts = conflictsOf(k);
      if (conflicts.length) {
        const next = keep({ ...recalculate(catchUp(k, r), r).kept, before: new Map(copy([...jira])) });
        const keys = [...new Set(conflicts.map((c) => c.task))].join(', ');
        throw new Stop({ code: 'conflict', text: `Nothing was saved, because ${keys} changed in Jira since people agreed. Look at the new plan first.`, conflicts, latest: shown(next) });
      }
      const edits = editsFor(k, r);
      if (!world.canEdit) throw stop('not-allowed', `Nothing was saved. In Jira you aren't allowed to edit ${[...new Set(edits.map((e) => e.task))].join(', ')}. Somebody who is can save this instead.`);
      if (world.nextSave !== 'none') {
        const left = world.nextSave === 'left-behind' ? edits.filter((e) => e.task === edits[0].task) : [];
        world.nextSave = 'none';
        left.forEach(put);
        const text = `Jira didn't answer, so Still On couldn't save all the changes. ${left.length ? `Still On could not put everything back. Please check ${left[0].task}.` : 'Everything Still On had already changed was put back.'}`;
        const next = keep({ ...k, facts: facts(), before: new Map(copy([...jira])), log: [...k.log, { at: now(), who: 'plan-b', text: `Saving stopped. ${text}` }] });
        throw new Stop({ code: 'jira-down', text, ...(left.length ? { left } : {}), latest: shown(next) });
      }
      edits.forEach(put);
      agree(r, edits);
      const next = keep({ ...k, stage: 'saved', edits, record: { undoUntil: new Date(Date.parse(now()) + 7 * 86_400_000).toISOString() }, log: [...k.log, { at: now(), who: world.me, text: `Saved ${edits.length} ${edits.length === 1 ? 'change' : 'changes'} to Jira.` }] });
      return copy({ rescue: shown(next), edits });
    },
    undo({ rescue, version }) {
      const { k, r } = open(rescue, version);
      if (k.stage !== 'saved') throw stop('bad-input', 'There is nothing to undo, because nothing was saved.');
      mustEdit('undo this');
      const conflicts: Conflict[] = [];
      const back = k.edits.map(flip).filter((e) => { const at = valueOf(e); if (at === e.from) return true; if (at !== e.to) conflicts.push({ task: e.task, field: e.field, expected: e.from, now: at }); return false; });
      back.forEach(put);
      agree(r, back);
      const next = keep({ ...k, stage: 'undone', log: [...k.log, { at: now(), who: world.me, text: conflicts.length ? `Undid the save. Left alone, because somebody changed it since: ${conflicts.map((c) => c.task).join(', ')}.` : 'Undid the save. Jira is as it was before.' }] });
      active.delete(k.plan);
      return copy({ rescue: shown(next), conflicts });
    },
    drop({ rescue, version }) {
      const { k } = open(rescue, version);
      mustEdit('drop this');
      const next = keep({ ...k, stage: 'dropped', log: [...k.log, { at: now(), who: world.me, text: 'Dropped. Nothing in Jira was changed.' }] });
      active.delete(k.plan);
      return shown(next);
    },
    readTask({ task }) {
      const t = jira.get(task);
      if (!t) throw stop('not-found', `Jira can't find ${task}, or you can't see it.`);
      const recorded = copy(written.get(task) ?? []);
      const r = [...plans.values()].find((x) => x.own.includes(task) || t.project !== KEY);
      if (!r) return { plan: null, recorded, suggested: [], question: null };
      const { plan } = read(r);
      const k = active.has(r.id) ? rescues.get(active.get(r.id)!) : undefined;
      const waiting = k?.stage === 'asking' && k.chosen ? agreement(k.chosen, k.options, k.answers).waiting : [];
      const option = k && every(k).find((o) => o.change.task === task && waiting.some((w) => w.option === o.id));
      const suggested = optionsFor(plan).filter((o) => o.source === 'evidence' && o.change.task === task);
      return copy({ plan, recorded, suggested, question: k && option ? { rescue: shown(k), option, repair: k.chosen! } : null });
    },
    recordOption({ task, change, hurt, loses, money, how }) {
      const r = [...plans.values()].find((x) => x.own.includes(task) || jira.get(task)?.project !== KEY);
      if (!r) throw stop('not-found', "This task isn't part of a plan yet. Open Still On in the project to make one.");
      if (jira.get(task)?.owner !== world.me) mustEdit('write this down');
      const option: Option = { id: `rec-${++ids}`, change, ask: whoToAsk(read(r).plan, change), hurt, loses, ...(money === undefined ? {} : { money }), ...(how ? { how } : {}), source: 'recorded', evidence: [] };
      written.set(task, [...(written.get(task) ?? []), option]);
      return copy(option);
    },
    forgetOption({ task, option }) { written.set(task, (written.get(task) ?? []).filter((o) => o.id !== option)); return { done: true }; },
    addSample({ launch }) {
      if (!world.canEdit) throw stop('not-allowed', 'To add the sample and remove it again, you need permission to create, edit, link, move, delete tasks in this project. Try a project where you are an admin.');
      sample ??= startSample(launch);
      for (let n = 0; n < 4 && sample.made < sample.pieces.length; n++) sample.pieces[sample.made++]();
      return { plan: sample.id, made: sample.made, total: sample.pieces.length };
    },
    removeSample() {
      const mine = [...jira.keys()];
      const some = mine.slice(0, 9);
      some.forEach((id) => { jira.delete(id); written.delete(id); });
      if (some.length === mine.length) { if (sample) { plans.delete(sample.id); active.delete(sample.id); } sample = null; }
      return { removed: some.length, left: mine.length - some.length };
    },
  };
  function startSample(launch?: Day) {
    const s = sampleLaunch(today, launch);
    const id = `sample-${++ids}`;
    people = [...s.plan.people, ...people.filter((p) => !p.demo)];
    const done = s.finished.map((f): Issue => ({ id: f.id, title: f.title, project: KEY, owner: f.owner, status: 'done', start: f.start, end: f.end, blockedBy: [], type: f.type }));
    const all: Issue[] = [...done, ...s.plan.tasks];
    const links = s.plan.tasks.flatMap((t) => t.blockedBy.map((b) => [t.id, b] as const));
    const pieces = [
      ...all.map((t) => () => { jira.set(t.id, { ...copy(t), blockedBy: [], status: 'todo' }); }),
      ...links.map(([id_, b]) => () => { jira.get(id_)!.blockedBy.push(b); }),
      ...all.filter((t) => t.status !== 'todo').map((t) => () => { jira.get(t.id)!.status = t.status; }),
      () => {
        finished = copy(s.finished);
        for (const o of s.options) written.set(o.change.task, [...(written.get(o.change.task) ?? []), copy(o)]);
        plans.set(id, { ...newRecord(s.plan.title, s.plan.goal.date, all.filter((t) => t.project === KEY).map((t) => t.id), { needs: s.plan.goal.needs, protects: copy(s.plan.protectedGoals), currency: s.plan.currency, demo: true }), id });
      },
    ];
    return { id, pieces, made: 0 };
  }

  const world: World = {
    me: 'me', canEdit: true, nextSave: 'none',
    async call(name, ask) {
      if (wait) await new Promise((r) => setTimeout(r, name === 'tryslip' ? wait / 2 : wait));
      try { return { ok: true, data: (handlers[name] as (a: unknown) => never)(copy(ask)) }; } catch (e) {
        if (e instanceof Stop) return { ok: false, problem: e.problem };
        if (e instanceof PlanError) return { ok: false, problem: { code: e.code === 'too-many-options' ? 'too-big' : 'bad-input', text: e.message } };
        throw e;
      }
    },
    editInJira() {
      const k = [...rescues.values()].find((x) => ['asking', 'agreed'].includes(x.stage));
      const agreed = k?.answers.find((a) => a.verdict === 'yes');
      const about = agreed && every(k!).find((o) => o.id === agreed.option)?.change.task;
      const t = jira.get(about ?? '') ?? [...jira.values()].find((x) => x.status === 'todo' && datesOf(x));
      if (!t) return 'There is no task to change yet.';
      const r = [...plans.values()][0];
      const cal = r?.calendar ?? { weekend: [0, 6], holidays: [], away: {} };
      t.end = addWorkingDays(cal, t.end!, 1);
      return `Somebody moved the end of “${t.title}” by a day in Jira.`;
    },
    addWorkElsewhere() {
      const cal: Calendar = { weekend: [0, 6], holidays: [], away: {} };
      const day = addWorkingDays(cal, today, 18);
      jira.set('FAIR-9', { id: 'FAIR-9', title: 'Collect the fair lights', project: 'FAIR', owner: 'demo:jonas', status: 'todo', start: day, end: day, blockedBy: [] });
      for (const r of plans.values()) r.agreed['FAIR-9'] = { start: day, end: day };
    },
    useOwnProject() {
      jira.clear(); plans.clear(); written.clear(); active.clear(); sample = null; finished = [];
      people = [{ id: 'me', name: 'Sam Okafor' }, { id: 'a1', name: 'Maximiliane Wolfeschlegelstein-Hausenberger' }, { id: 'a2', name: 'Ines' }];
      const cal: Calendar = { weekend: [0, 6], holidays: [], away: {} };
      const d = (n: number) => addWorkingDays(cal, today, n);
      const row = (id: number, title: string, owner: string | null, from: number | null, to: number | null, after: number[] = [], status: Task['status'] = 'todo') =>
        jira.set(`KET-${id}`, { id: `KET-${id}`, title, project: KEY, owner, status, start: from === null ? null : d(from), end: to === null ? null : d(to), blockedBy: after.map((n) => `KET-${n}`) });
      row(1, 'Choose the summer dishes', 'a2', -3, -1, [], 'done');
      row(2, 'Test the dishes with guests', 'me', 0, 4, [1], 'doing');
      row(3, 'Agree prices with the suppliers for every dish on the new menu', 'a1', 3, 7, [1]);
      row(4, 'Print the menus', 'a1', 8, 11, [2, 3]);
      row(5, 'Train the waiters', 'me', 8, 9, [2]);
      row(6, 'Open with the new menu', 'a2', 13, 13, [4, 5]);
      row(7, 'Take photos for the website', 'a2', null, 10);
      row(8, 'Update the opening hours', null, null, null);
    },
  };
  return world;
}
