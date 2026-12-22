import { applyAnswers } from './answers';
import { PlanError } from './errors';
import { buildModel, dayOf, nameOf, type Model } from './model';
import { checkOptions, excludeEachOther, narrow, type Usable } from './options';
import { Scheduler, type Move } from './schedule';
import { Space, type Combo } from './search';
import type {
  Answer, Change, Day, LateGoal, Option, PersonId, Plan, Proof, Repair, RepairResult, RepairStyle, Schedule, Slip, TaskId, WouldHelp,
} from './types';

export interface Question {
  plan: Plan;
  slips: Slip[];
  /** All options as recorded or suggested, including those that have been answered. */
  options?: Option[];
  answers?: Answer[];
}

/** Finds the cheapest ways to still make the date, or proves there is none. ENGINE.md has the rules. */
export function repair({ plan, slips, options = [], answers = [] }: Question): RepairResult {
  const m = buildModel(plan, slips);
  const { finish, schedule, allowed, alsoLate } = unrepaired(m);
  const { date } = m.goals[0];
  if (finish <= date) {
    return {
      kind: 'on-track', finish: dayOf(m, finish), spareDays: m.everyone.count(finish + 1, date), schedule,
      ...(alsoLate.length > 0 && { alsoLate }),
    };
  }

  const standing = applyAnswers(options, answers);
  const agreed = new Set([...standing.yes].filter(([, people]) => people.size > 0).map(([id]) => id));
  const checked = checkOptions(m, standing.options, agreed, standing.gone);
  const usable = strongestFirst(m, checked.usable);
  const space = new Space(m, usable, allowed, standing.yes);
  const without = { finish: dayOf(m, finish), daysLate: daysLate(m, finish), schedule };
  const refused = refusals(options, answers);

  const cheapest = space.find('cheapest');
  const contradictions = checked.contradictions.length > 0 ? { contradictions: checked.contradictions } : {};
  if (cheapest) {
    const found: [RepairStyle, Combo | null][] = [
      ['cheapest', cheapest],
      ['fewest-people', space.find('fewest-people')],
      ['nothing-dropped', space.find('cheapest', { keepAll: true })],
    ];
    const repairs: Repair[] = [];
    for (const [style, set] of found) {
      if (!set) continue;
      const next = describe(space, set, space.judge(set).pull, style);
      const same = repairs.find((r) => r.id === next.id);
      if (same) same.styles.push(style);
      else repairs.push(next);
    }
    const worthAsking = findWorthAsking(space, usable, allowed, standing.yes, cheapest, [...options, ...standing.options]);
    const proof = { ...prove(space, cheapest, cheapest), ...contradictions };
    return { kind: 'plans', repairs, without, proof, ...(worthAsking.length > 0 && { worthAsking }) };
  }

  const best = space.findEarliest();
  const proof = { ...prove(space, best.set, null), ...contradictions };
  return {
    kind: 'impossible',
    earliest: dayOf(m, best.finish),
    best: best.set.length > 0 ? describe(space, best.set, best.pull, 'cheapest') : null,
    without,
    wouldHelp: findWouldHelp(m, usable, allowed, standing.yes, refused),
    proof,
  };
}

/** What the slip does if nothing is changed. `allowed` is how late each goal may end after a repair. */
function unrepaired(m: Model) {
  const s = new Scheduler(m);
  s.load([]);
  s.place(0);
  return {
    finish: s.goalEnd(0), schedule: s.read(), alsoLate: lateGoals(m, s),
    allowed: m.goals.map(({ date }, g) => Math.max(date, s.goalEnd(g))),
  };
}

export interface Dates { schedule: Schedule; finish: Day; daysLate: number; alsoLate: LateGoal[] }

/** The dates that follow from a delay and a chosen set of options, whether or not that saves the date. */
export function scheduleFor(plan: Plan, slips: Slip[], chosen: Option[] = []): Dates {
  const m = buildModel(plan, slips);
  const { usable, unusable } = checkOptions(m, chosen);
  if (unusable.length > 0) throw new PlanError('bad-options', unusable[0].why);
  const space = new Space(m, usable, unrepaired(m).allowed, new Map());
  const set = space.close(usable.map((_, i) => i));
  if (!set) throw new PlanError('bad-options', 'Two of these changes exclude each other.');
  const verdict = space.judge(set);
  const pull = verdict.works ? verdict.pull : space.earliest(set).pull;
  space.load(set);
  space.schedule.place(pull);
  const finish = space.schedule.goalEnd(0);
  return { schedule: space.schedule.read(), finish: dayOf(m, finish), daysLate: daysLate(m, finish), alsoLate: lateGoals(m, space.schedule) };
}

function daysLate(m: Model, finish: number, goal = 0): number {
  const { date } = m.goals[goal];
  return finish <= date ? 0 : Math.max(1, m.everyone.count(date + 1, finish));
}

function lateGoals(m: Model, s: Scheduler): LateGoal[] {
  return m.goals.map(({ goal }, g) => ({ goal: goal.id, daysLate: daysLate(m, s.goalEnd(g), g) }))
    .filter((g, i) => i > 0 && g.daysLate > 0);
}

/** Puts options that save the most days by themselves first. It changes how much has to be checked, never the answer. */
function strongestFirst(m: Model, usable: Usable[]): Usable[] {
  const s = new Scheduler(m);
  const alone = usable.map((u) => { s.load(u.with.map((i) => usable[i].move)); return s.soonest(); });
  const order = usable.map((_, i) => i)
    .sort((a, b) => alone[a] - alone[b] || (usable[a].option.id < usable[b].option.id ? -1 : 1));
  const position: number[] = [];
  order.forEach((old, now) => { position[old] = now; });
  return order.map((i) => ({ ...usable[i], with: usable[i].with.map((k) => position[k]).sort((a, b) => a - b) }));
}

function describe(space: Space, set: Combo, pull: number, style: RepairStyle): Repair {
  const { m, items, schedule } = space;
  const inOrder = [...set].sort((a, b) =>
    m.start[items[a].move.task] - m.start[items[b].move.task] || (items[a].option.id < items[b].option.id ? -1 : 1));
  const options = inOrder.map((i) => items[i].option.id);
  space.load(set);
  schedule.place(pull);
  const { hurt, money } = space.node(set, -1);
  const alsoLate = lateGoals(m, schedule);
  return {
    id: [...options].sort().join('+'), options, styles: [style], schedule: schedule.read(), finish: dayOf(m, schedule.goalEnd(0)),
    hurt, money, toAsk: space.toAsk(inOrder), ...(alsoLate.length > 0 && { alsoLate }),
  };
}

type Reason = Proof['nearMisses'][number]['because'];
interface Outcome { because: Reason; late: number; goal: number; detail: string }

/** Why a set that does not work does not work. */
function explain(space: Space, set: Combo): Outcome {
  const { m, schedule } = space;
  const date = m.goals[0].date;
  space.load(set);
  const couldMakeIt = schedule.soonest() <= date;
  space.load(set);
  let finish = Infinity;
  let pull = 0;
  for (let p = 0; p <= schedule.mostEarly; p++) {
    if (schedule.place(p) && schedule.goalEnd(0) < finish) { finish = schedule.goalEnd(0); pull = p; }
  }
  if (finish === Infinity) {
    const task = set.map((i) => space.items[i].move).find((v): v is Extract<Move, { kind: 'handover' }> => v.kind === 'handover')!;
    return {
      because: 'double-booked', late: daysLate(m, schedule.soonest()) || 1, goal: 0,
      detail: `${nameOf(m, m.people[task.to])} has no gap for ${m.ids[task.task]}.`,
    };
  }
  schedule.place(pull);
  const late = daysLate(m, finish);
  if (late === 0) {
    const goal = space.hurtGoals()[0];
    const by = daysLate(m, schedule.goalEnd(goal), goal);
    return { because: 'hurts-other-goal', late: 0, goal, detail: `The date would hold, but "${m.goals[goal].goal.title}" would be ${days(by)} late.` };
  }
  const waits = couldMakeIt ? m.order.find((t) => schedule.waited[t] >= 0 && m.goals[0].tasks.includes(t) && !schedule.skipped[t]) : undefined;
  if (waits === undefined) return { because: 'too-late', late, goal: 0, detail: `Still ${days(late)} late.` };
  const other = schedule.waited[waits];
  const who = schedule.to[waits] >= 0 ? m.people[schedule.to[waits]] : m.tasks[waits].owner!;
  return {
    because: 'double-booked', late, goal: 0,
    detail: `${nameOf(m, who)} is busy with ${m.ids[other]} until ${sayDay(dayOf(m, schedule.finish[other]))}, so ${m.ids[waits]} has to wait. Still ${days(late)} late.`,
  };
}

const days = (n: number) => `${n} working day${n === 1 ? '' : 's'}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sayDay = (d: Day) => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;

/** `cheapest` limits the near misses to cheaper sets. Without it, any set near the best one counts. */
function prove(space: Space, shown: Combo, cheapest: Combo | null): Omit<Proof, 'contradictions'> {
  const { items, m } = space;
  const known = new Map<string, Outcome>();
  const outcome = (set: Combo) => {
    const key = set.join();
    if (!known.has(key)) known.set(key, explain(space, set));
    return known.get(key)!;
  };
  const inOrder = (set: Combo) => [...set].sort((a, b) => m.start[items[a].move.task] - m.start[items[b].move.task] || a - b);
  const needed = inOrder(shown).map((i) => {
    const o = outcome(space.without(shown, i));
    return { option: items[i].option.id, daysLateWithout: o.late, ...(o.because === 'hurts-other-goal' && { hurtsGoal: m.goals[o.goal].goal.id }) };
  });

  // Single options, pairs, and the shown set with one option swapped: the things a person would think of.
  const tries: number[][] = [];
  items.forEach((_, a) => {
    tries.push([a]);
    for (let b = a + 1; b < items.length; b++) tries.push([a, b]);
    for (const out of shown) tries.push([...space.without(shown, out), a]);
  });
  const limit = cheapest && space.node(cheapest, -1);
  const seen = new Set<string>();
  const near: { set: Combo; soonest: number }[] = [];
  for (const t of tries) {
    const set = space.close(t);
    if (!set || seen.has(set.join())) continue;
    seen.add(set.join());
    if (set.every((i) => shown.includes(i))) continue;
    if (limit && space.compare(space.node(set, -1), limit, 'cheapest') >= 0) continue;
    if (space.judge(set).works) continue;
    space.load(set);
    near.push({ set, soonest: space.schedule.soonest() });
  }
  const cost = (a: Combo, b: Combo) => space.compare(space.node(a, -1), space.node(b, -1), 'cheapest');
  near.sort((a, b) => a.soonest - b.soonest || cost(a.set, b.set));
  const useful = near.slice(0, 80).map(({ set }) => ({ set, ...outcome(set) }))
    // An option that makes no difference to a set only blurs the explanation.
    .filter(({ set, late, because }) => set.every((i) => {
      const less = outcome(space.without(set, i));
      return less.late > late || (less.late === late && less.because !== because);
    }))
    .sort((a, b) => a.late - b.late || cost(a.set, b.set));
  const kinds = new Set<Reason>();
  const first = useful.filter((u) => !kinds.has(u.because) && kinds.add(u.because));
  const picked = new Set([...first, ...useful].slice(0, Math.max(3, first.length)));
  const nearMisses = useful.filter((u) => picked.has(u)).slice(0, 3)
    .map(({ set, because, detail }) => ({ options: inOrder(set).map((i) => items[i].option.id), because, detail }));
  return { checked: space.checked, possible: space.countAll(), needed, nearMisses };
}

/** For each task, the fewest days its owner has already said no to. */
function refusals(options: readonly Option[], answers: readonly Answer[]): Map<TaskId, number> {
  const said = new Map<TaskId, number>();
  for (const { option } of applyAnswers(options, answers).gone.values()) {
    if (option.change.kind === 'shorten') said.set(option.change.task, Math.min(said.get(option.change.task) ?? Infinity, option.change.days));
  }
  return said;
}

/** The same search with one task also being shorter by some days. */
function whatIf(m: Model, usable: Usable[], allowed: number[], yes: Map<string, Set<PersonId>>, t: number): (days: number) => Space {
  const shorter: Change = { kind: 'shorten', task: m.ids[t], days: 1 };
  const others = narrow(usable, (u) => !excludeEachOther(u.option.change, shorter));
  return (n) => new Space(m, others, allowed, yes, [{ kind: 'shorten', task: t, days: n }]);
}

function openTasks(m: Model): { t: number; left: number }[] {
  return m.order.map((t) => ({ t, left: Math.max(1, m.length[t] - m.worked[t]) })).filter(({ left }) => left > 1);
}

function findWouldHelp(m: Model, usable: Usable[], allowed: number[], yes: Map<string, Set<PersonId>>, refused: Map<TaskId, number>): WouldHelp[] {
  const tasks = openTasks(m)
    .map(({ t, left }) => ({ t, most: Math.min(left - 1, (refused.get(m.ids[t]) ?? Infinity) - 1), ask: whatIf(m, usable, allowed, yes, t) }))
    .filter(({ most, ask }) => most > 0 && ask(most).hopeful());
  const longest = Math.max(0, ...tasks.map((x) => x.most));
  for (let n = 1; n <= longest; n++) {
    const hits = tasks.filter(({ most, ask }) => {
      if (n > most) return false;
      const space = ask(n);
      return space.hopeful() && space.find('cheapest') !== null;
    });
    if (hits.length > 0) return hits.slice(0, 3).map(({ t }) => ({ task: m.ids[t], person: m.tasks[t].owner, needDays: n }));
  }
  return [];
}

function findWorthAsking(
  space: Space, usable: Usable[], allowed: number[], yes: Map<string, Set<PersonId>>, cheapest: Combo, options: Option[],
): WouldHelp[] {
  const { m } = space;
  const { hurt } = space.node(cheapest, -1);
  const known = new Set(options.filter((o) => o.change.kind === 'shorten').map((o) => o.change.task));
  const found: WouldHelp[] = [];
  for (const { t, left } of openTasks(m)) {
    const { owner, id } = m.tasks[t];
    if (owner === null || known.has(id)) continue;
    const ask = whatIf(m, usable, allowed, yes, t);
    for (let n = 1; n <= Math.floor(left / 2); n++) {
      const better = ask(n);
      if (!better.hopeful()) continue;
      const set = better.find('cheapest', { below: hurt });
      if (!set) continue;
      found.push({ task: id, person: owner, needDays: n, hurtThen: better.node(set, -1).hurt });
      break;
    }
  }
  return found.sort((a, b) => a.hurtThen! - b.hurtThen! || a.needDays - b.needDays).slice(0, 3);
}
