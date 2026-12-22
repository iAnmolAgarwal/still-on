/** What the dashboard shows, worked out from the plan and the answers. No typed-in numbers: every date and day comes from the engine. */
import {
  addWorkingDays, applyAnswers, repair as solve, scheduleFor, workingDaysBetween,
  type Answer, type Dates, type Day, type Option, type PersonId, type Plan, type Repair, type RepairResult, type Rescue, type Slip, type TaskId,
} from '../core';
import { chain } from '../story';

/** One meaning each, used everywhere: colour, icon and word always go together. */
export type Status = 'idle' | 'waiting' | 'if' | 'yes';

/** One change somebody is asked for, how it stands, and the other changes a "yes, if" hangs on. */
export interface Ask { option: Option; people: { id: PersonId; yes: boolean }[]; status: Status; needs: Ask[] }
/** Lost working days one or more people can win back. An empty `asks` means nobody can. */
export interface Stretch { days: number; status: Status; asks: Ask[] }

export interface Gain { task: TaskId; people: PersonId[]; days: number }
export interface Facts {
  /** The delay with no changes at all, and with only the changes everybody involved has agreed to. */
  without: Dates; now: Dates;
  /** The promised date, and every working day after it up to where the delay would push it. */
  stops: Day[];
  stretches: Stretch[];
  asks: Ask[];
  /** Working days that are certain, that hang on somebody else, and that nobody has answered for. */
  won: number; conditional: number; open: number;
  /** Who won back which days, and on which task, counting only what is agreed. Together they are exactly `won`. */
  gains: Gain[];
  /** The date once everybody asked has agreed. */
  whole: Day;
}

const ORDER: Record<Status, number> = { yes: 0, if: 1, waiting: 2, idle: 3 };

/** The delay on screen, and every other one Still On noticed. */
export const withOthers = (slip: Slip, noticed: Slip[]): Slip[] => [slip, ...noticed.filter((n) => n.task !== slip.task)];
export function factsOf(plan: Plan, slips: Slip[], repair: Repair | null, options: Option[], answers: Answer[], asking: boolean): Facts {
  const standing = applyAnswers(options, answers);
  const known = new Map([...options, ...standing.options].map((o) => [o.id, o]));
  const chosen = (repair?.options ?? []).map((id) => known.get(id)).filter((o): o is Option => !!o);
  const conditions = new Set(chosen.flatMap((o) => o.onlyWith ?? []));

  const askOf = (option: Option, trail: string[] = []): Ask => {
    const yes = standing.yes.get(option.id) ?? new Set<PersonId>();
    const people = option.ask.map((id) => ({ id, yes: yes.has(id) }));
    const needs = (option.onlyWith ?? []).filter((id) => !trail.includes(id)).flatMap((id) => known.get(id) ?? []).map((o) => askOf(o, [...trail, option.id]));
    const own = people.every((p) => p.yes);
    return { option, people, needs, status: !asking ? 'idle' : !own ? 'waiting' : needs.every((n) => n.status === 'yes') ? 'yes' : 'if' };
  };
  const asks = chosen.filter((o) => !conditions.has(o.id)).map((o) => askOf(o));
  const withNeeds = (a: Ask): Option[] => [a.option, ...a.needs.flatMap(withNeeds)];
  const datesWith = (some: Ask[]) => scheduleFor(plan, slips, [...new Map(some.flatMap(withNeeds).map((o) => [o.id, o])).values()]);

  const without = datesWith([]), agreed = asks.filter((a) => a.status === 'yes'), now = datesWith(agreed);
  const later = datesWith(asks.filter((a) => a.status === 'yes' || a.status === 'if')).daysLate;

  // Always in the order the tasks are done, whatever people answer, so everybody keeps their place on screen.
  const stretches: Stretch[] = [];
  let left = without.daysLate, on: Ask[] = [], together: Ask[] = [];
  for (const a of asks) {
    together.push(a);
    let after = left;
    try { after = datesWith([...on, ...together]).daysLate; } catch { /* These only work together with a later one. */ }
    if (after >= left) continue;
    stretches.push({ days: left - after, status: together.reduce<Status>((s, x) => (ORDER[x.status] > ORDER[s] ? x.status : s), 'yes'), asks: together });
    on = [...on, ...together]; together = []; left = after;
  }
  const gains: Gain[] = [];
  let late = without.daysLate, sure: Ask[] = [], waits: Ask[] = [];
  for (const a of agreed) {
    waits.push(a);
    let after = late;
    try { after = datesWith([...sure, ...waits]).daysLate; } catch { /* As above. */ }
    if (after >= late) continue;
    gains.push({ task: a.option.change.task, people: [...new Set(waits.flatMap((x) => x.option.ask))], days: late - after });
    sure = [...sure, ...waits]; waits = []; late = after;
  }
  if (left > 0) stretches.push({ days: left, status: 'idle', asks: [] });
  return {
    without, now, stretches, asks, gains, whole: datesWith(asks).finish, won: without.daysLate - now.daysLate, conditional: now.daysLate - later, open: later - left,
    stops: Array.from({ length: without.daysLate + 1 }, (_, i) => (i ? addWorkingDays(plan.calendar, plan.goal.date, i) : plan.goal.date)),
  };
}

/** Everybody who was asked, one row each. A condition sits directly under the answer that hangs on it. */
export interface Row { ask: Ask; person: PersonId; status: Status; days: number; under: Ask | null }
export function peopleOf(facts: Facts): Row[] {
  const daysOf = (a: Ask) => facts.stretches.find((s) => s.asks.includes(a))?.days ?? 0;
  const rows = (a: Ask, under: Ask | null, days: number): Row[] => [
    ...a.people.map((p): Row => ({ ask: a, person: p.id, days, under, status: p.yes ? (a.status === 'waiting' ? 'yes' : a.status) : a.status === 'idle' ? 'idle' : 'waiting' })),
    ...a.needs.flatMap((n) => rows(n, a, days)),
  ];
  return facts.asks.flatMap((a) => rows(a, null, daysOf(a)));
}
export const openRows = (rows: Row[]) => rows.filter((r) => r.status === 'waiting');

/** The plan Still On would turn to if this person said no. It picks the same way as the app does after a real no. */
export interface IfNo { next: Repair | null; earliest: Day | null }
export function ifNo(plan: Plan, rescue: Rescue, row: Row, noticed: Slip[] = []): IfNo {
  const no: Answer = { option: row.ask.option.id, person: row.person, verdict: 'no', reason: 'no', at: '9999-01-01T00:00:00.000Z' };
  const result = solve({ plan, slips: withOthers(rescue.slip, noticed), options: rescue.options, answers: [...rescue.answers, no] });
  if (result.kind === 'plans') return { next: result.repairs.find((r) => r.styles.some((s) => rescue.chosen?.styles.includes(s))) ?? result.repairs[0], earliest: null };
  return { next: null, earliest: result.kind === 'impossible' ? result.earliest : null };
}

/** Tasks in the order they are done, as positions on a line of working days. */
export interface Bar { task: TaskId; title: string; owner: PersonId | null; from: number; to: number; start: Day; end: Day; plannedFrom: number; plannedTo: number; plannedStart: Day; plannedEnd: Day; late: number; skipped: boolean; last: boolean; waits: boolean }
export interface Chart { bars: Bar[]; weeks: { at: number; day: Day }[]; size: number; goal: number; inLine: boolean; still: number }
/** The late task, what waits for it, and every task a change is about. */
export function chartOf(plan: Plan, slip: Slip, facts: Facts): Chart {
  const { schedule } = facts.now, lead = chain(plan), flat = (a: Ask): TaskId[] => [a.option.change.task, ...a.needs.flatMap(flat)], asked = new Set(facts.asks.flatMap(flat));
  const moved = (id: TaskId) => { const t = plan.tasks.find((x) => x.id === id)!, s = facts.without.schedule[id]; return s.start !== t.start || s.end !== t.end; };
  const shown = plan.tasks.filter((t) => t.id === slip.task || asked.has(t.id) || (lead.includes(t) && moved(t.id)))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const slots = shown.flatMap((t) => [t, facts.without.schedule[t.id], schedule[t.id]]), days = [...slots.flatMap((s) => [s.start, s.end]), plan.goal.date, facts.without.finish].sort();
  const all: Day[] = [];
  for (let d = addWorkingDays(plan.calendar, days[0], 0); d <= days[days.length - 1] && all.length < 400; d = addWorkingDays(plan.calendar, d, 1)) all.push(d);
  const at = (d: Day) => { const i = all.findIndex((x) => x >= d); return i < 0 ? all.length - 1 : i; };
  const weekOf = (d: Day) => Math.floor((Date.parse(`${d}T00:00:00Z`) / 86_400_000 + 3) / 7), path = shown.filter((t) => lead.includes(t));
  return {
    size: all.length, goal: at(plan.goal.date), weeks: all.map((day, i) => ({ at: i, day })).filter(({ day, at: i }) => (i === 0 ? weekOf(all[Math.min(2, all.length - 1)]) === weekOf(day) : weekOf(day) !== weekOf(all[i - 1]))),
    inLine: path.every((t, i) => i === 0 || t.blockedBy.includes(path[i - 1].id)), still: lead.filter((t) => !shown.includes(t)).length,
    bars: shown.map((t) => {
      const s = schedule[t.id], long = workingDaysBetween(plan.calendar, s.start, s.end), planned = workingDaysBetween(plan.calendar, t.start, t.end);
      return {
        task: t.id, title: t.title, owner: s.owner ?? t.owner, from: at(s.start), to: at(s.end), start: s.start, end: s.end, plannedFrom: at(t.start), plannedTo: at(t.end), plannedStart: t.start, plannedEnd: t.end,
        late: t.id === slip.task ? Math.max(0, long - planned) : 0, skipped: !!s.skipped, last: plan.goal.needs.includes(t.id), waits: lead.includes(t),
      };
    }),
  };
}

/** One link of the chain: when a task was meant to finish, and when it finishes now. `left` is how much of the delay it passes on. */
export interface Step { task: TaskId | null; title: string; was: Day; now: Day; skipped: boolean; gains: Gain[]; left: number }
/** The late task first, then each task it pushes, then the date itself. A long chain keeps the tasks where something happens. */
export function chainOf(plan: Plan, slip: Slip, facts: Facts, goal: string, most = 4): { steps: Step[]; hidden: number; inLine: boolean } {
  const lead = chain(plan), only = plan.goal.needs.length === 1 ? plan.goal.needs[0] : null;
  const pushed = lead.filter((t) => t.id !== only && (t.id === slip.task || facts.without.schedule[t.id].end !== t.end))
    .sort((a, b) => Number(b.id === slip.task) - Number(a.id === slip.task) || a.end.localeCompare(b.end));
  const own = (id: TaskId) => facts.gains.filter((g) => g.task === id), placed = new Set(pushed.map((t) => t.id));
  let left = facts.without.daysLate;
  const all = pushed.map((t, i): Step => {
    const s = facts.now.schedule[t.id];
    // Days won before the late task even starts help from there on, so they are told on the first line.
    const gains = [...(i === 0 ? facts.gains.filter((g) => !placed.has(g.task) && g.task !== only) : []), ...own(t.id)];
    left -= gains.reduce((n, g) => n + g.days, 0);
    return { task: t.id, title: t.title, was: t.end, now: s.end, skipped: !!s.skipped, gains, left };
  });
  const path = pushed.concat(lead.filter((t) => t.id === only && t.id !== slip.task)), rest = all.slice(1), extra = rest.length - most;
  const drop = new Set(extra > 0 ? rest.filter((s) => !s.gains.length && !s.skipped).slice(-extra) : []);
  return {
    steps: [...all.filter((s) => !drop.has(s)), { task: null, title: goal, was: plan.goal.date, now: facts.now.daysLate ? facts.now.finish : plan.goal.date, skipped: false, gains: only ? own(only) : [], left: facts.now.daysLate }],
    hidden: drop.size, inLine: path.every((t, i) => i === 0 || t.blockedBy.includes(path[i - 1].id)),
  };
}
/** One question to one person. */
export const keyOf = (r: Row) => `${r.ask.option.id} ${r.person}`;

/** One question that would save the date on its own, and what a yes does to that task. */
export interface Idea { task: TaskId; person: PersonId | null; days: number; from: Day; to: Day; late: boolean }
/** The engine's questions, those about other tasks first: whoever is late already knows. */
export function ideasOf(plan: Plan, slip: Slip, result: RepairResult | null, options: Option[], /** Tasks whose owner has already said no. */ refused: TaskId[], most = 3, noticed: Slip[] = []): Idea[] {
  if (result?.kind !== 'impossible') return [];
  const offered = (result.best?.options ?? []).flatMap((id) => options.find((o) => o.id === id && o.change.task) ?? []);
  return [...result.wouldHelp].filter((w) => !refused.includes(w.task)).sort((a, b) => Number(a.task === slip.task) - Number(b.task === slip.task)).flatMap((w): Idea[] => {
    const yes: Option = { id: 'idea', change: { kind: 'shorten', task: w.task, days: w.needDays }, ask: [w.person ?? 'somebody'], hurt: 3, loses: '', source: 'recorded', evidence: [] };
    // An offer about the same task is replaced by the bigger one.
    const others = offered.filter((o) => !(o.change.kind === 'shorten' && o.change.task === w.task));
    try { return [{ task: w.task, person: w.person, days: w.needDays, late: w.task === slip.task, from: scheduleFor(plan, withOthers(slip, noticed), others).schedule[w.task].end, to: scheduleFor(plan, withOthers(slip, noticed), [...others, yes]).schedule[w.task].end }]; } catch { return []; }
  }).slice(0, most);
}
