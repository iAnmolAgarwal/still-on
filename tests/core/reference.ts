/**
 * docs/ENGINE.md again, written to be obviously right instead of fast: it walks day by day and tries every combination.
 * It shares nothing with core/ except the types, so a mistake in one shows up as a difference.
 */
import type { Option, PersonId, Plan, Slip, Task } from '../../core/types';

const num = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8)) / 864e5;
export const text = (n: number) => new Date(n * 864e5).toISOString().slice(0, 10);

type Dates = Map<string, { s: number; e: number }>;

export class Reference {
  private readonly today: number;
  private readonly byId: Map<string, Task>;
  private readonly slip = new Map<string, number>();
  private readonly order: Task[];
  readonly goals: { date: number; needs: Set<string> }[];
  private readonly off: Set<number>;
  private readonly holidays: Set<number>;
  private readonly away: Map<string, Set<number>>;

  constructor(plan: Plan, slips: Slip[]) {
    this.today = num(plan.today);
    this.byId = new Map(plan.tasks.map((t) => [t.id, t]));
    for (const s of slips) this.slip.set(s.task, s.days);
    this.off = new Set(plan.calendar.weekend);
    this.holidays = new Set(plan.calendar.holidays.map(num));
    this.away = new Map(Object.entries(plan.calendar.away).map(([p, d]) => [p, new Set(d.map(num))]));
    this.goals = [plan.goal, ...plan.protectedGoals].map((g) => {
      const needs = new Set<string>();
      const add = (id: string) => {
        if (needs.has(id)) return;
        needs.add(id);
        const t = this.byId.get(id)!;
        if (t.status !== 'done') t.blockedBy.forEach(add);
      };
      g.needs.forEach(add);
      return { date: num(g.date), needs };
    });
    this.order = [];
    const open = plan.tasks.filter((t) => t.status !== 'done');
    while (this.order.length < open.length) {
      const can = open.filter((t) => !this.order.includes(t) && this.blockers(t).every((b) => this.order.includes(b)));
      can.sort((a, b) => (a.status === 'doing' ? 0 : 1) - (b.status === 'doing' ? 0 : 1)
        || num(a.start) - num(b.start) || num(a.end) - num(b.end) || (a.id < b.id ? -1 : 1));
      this.order.push(can[0]);
    }
  }

  private blockers(t: Task): Task[] {
    return t.status === 'todo' ? [...new Set(t.blockedBy)].map((id) => this.byId.get(id)!).filter((b) => b.status !== 'done') : [];
  }
  private works(d: number, who: PersonId | null): boolean {
    return !this.off.has(new Date(d * 864e5).getUTCDay()) && !this.holidays.has(d) && !(who !== null && this.away.get(who)?.has(d));
  }
  private count(from: number, to: number, who: PersonId | null = null): number {
    let c = 0;
    for (let d = from; d <= to; d++) if (this.works(d, who)) c++;
    return c;
  }
  private onOrAfter(d: number, who: PersonId | null = null): number { while (!this.works(d, who)) d++; return d; }
  private before(d: number, n: number): number {
    d = this.onOrAfter(d);
    while (n > 0) { d--; if (this.works(d, null)) n--; }
    return d;
  }
  private later(d: number, n: number): number {
    d = this.onOrAfter(d);
    while (n > 0) { d++; if (this.works(d, null)) n--; }
    return d;
  }
  private planned(t: Task): number { return this.count(num(t.start), num(t.end)); }

  /** Working days still to do. */
  private left(t: Task, cut: number): number {
    let late = this.slip.get(t.id) ?? 0;
    if (t.status === 'todo' && late > 0) late = Math.max(0, late - this.count(num(t.start), this.today - 1, t.owner));
    const all = Math.max(1, this.planned(t) + late) - cut;
    return Math.max(1, t.status === 'doing' ? all - this.count(num(t.start), this.today - 1, t.owner) : all);
  }

  /** Can this task really become this many days shorter? */
  canLose(id: string, days: number): boolean {
    const t = this.byId.get(id)!;
    return this.left(t, 0) - days >= 1;
  }

  /** Dates for one set of options, or null if somebody has no gap for a task they take over. */
  dates(chosen: Option[], pull: number): Dates | null {
    const own = (t: Task, kind: string) => chosen.find((o) => o.change.task === t.id && o.change.kind === kind)?.change;
    const skip = (t: Task) => own(t, 'skip') !== undefined;
    const cut = (t: Task) => { const c = own(t, 'shorten'); return c?.kind === 'shorten' ? c.days : 0; };
    const later = (t: Task) => { const c = own(t, 'later'); return c?.kind === 'later' ? c.days : 0; };
    const handed = (t: Task) => own(t, 'handover') !== undefined;
    const who = (t: Task) => { const c = own(t, 'handover'); return c?.kind === 'handover' ? c.to : t.owner; };
    const overlaps = (t: Task, b: Task) => chosen.some((o) => o.change.kind === 'overlap' && o.change.task === t.id && o.change.before === b.id);
    const kept = (t: Task, b: Task) => this.count(num(t.start), num(b.end));

    const early = (t: Task): number => {
      if (t.status === 'doing' || later(t) > 0) return 0;
      let most = 0;
      for (const b of this.blockers(t)) {
        const saved = this.left(b, 0) - this.left(b, cut(b));
        const gone = skip(b) || overlaps(t, b) ? this.planned(b) - kept(t, b) : 0;
        most = Math.max(most, early(b) + Math.max(saved, gone));
      }
      for (const b of this.order) {
        const directly = b !== t && b.owner !== null && b.owner === t.owner && num(b.end) < num(t.start) && this.planned(b) > 0
          && this.onOrAfter(num(b.end) + 1) === this.onOrAfter(num(t.start)) && this.order.indexOf(b) < this.order.indexOf(t);
        if (!directly) continue;
        const saved = skip(b) || handed(b) || later(b) > 0 ? this.planned(b) : this.left(b, 0) - this.left(b, cut(b));
        most = Math.max(most, early(b) + saved);
      }
      return most;
    };
    const waitsFor = (t: Task, b: Task): boolean => this.blockers(t).some((x) => x === b || waitsFor(x, b));

    const notBefore = new Map<string, number>();
    for (let guard = 0; guard < 5000; guard++) {
      const placed = new Map<Task, { from: number; e: number }>();
      const ready = new Map<Task, number>();
      const out: Dates = new Map();
      let clash: Task | null = null;
      for (const t of this.order) {
        let r = -Infinity;
        for (const b of this.blockers(t)) {
          if (skip(b)) {
            const passed = ready.get(b)!;
            if (passed > -Infinity) r = Math.max(r, this.before(passed, Math.max(0, kept(t, b) - this.planned(b))));
            continue;
          }
          let day = out.get(b.id)!.e + 1;
          if (kept(t, b) > 0) day = this.before(day, kept(t, b));
          if (overlaps(t, b)) day = b.status === 'doing' ? -Infinity : Math.min(day, out.get(b.id)!.s);
          r = Math.max(r, day);
        }
        ready.set(t, r);
        if (skip(t)) continue;
        let floor = num(t.start);
        if (t.status === 'todo') {
          if (later(t) > 0) floor = this.later(floor, later(t));
          else if (Math.min(pull, early(t)) > 0) floor = this.before(floor, Math.min(pull, early(t)));
        }
        const first = Math.max(this.today, floor, r, notBefore.get(t.id) ?? -Infinity);
        const p = who(t);
        const awayThen = () => { for (let d = num(t.start); d <= num(t.end); d++) if (p !== null && this.away.get(p)?.has(d)) return true; return false; };
        if (this.planned(t) === 0 && (this.slip.get(t.id) ?? 0) <= 0 && !handed(t) && num(t.start) >= this.today && !awayThen() && first <= num(t.start)) {
          out.set(t.id, { s: num(t.start), e: num(t.end) });
          continue;
        }
        const need = this.left(t, cut(t));
        const endFrom = (s: number) => { let d = s; for (let n = need - 1; n > 0;) { d++; if (this.works(d, p)) n--; } return d; };
        let s = this.onOrAfter(first, p);
        if (t.status === 'doing' && !handed(t)) {
          placed.set(t, { from: num(t.start), e: endFrom(s) });
          out.set(t.id, { s: num(t.start), e: endFrom(s) });
          continue;
        }
        const plannedTogether = (o: Task) => num(t.start) <= num(o.end) && num(o.start) <= num(t.end);
        const collides = (o: Task) => { const x = placed.get(o)!; return who(o) === p && p !== null && s <= x.e && x.from <= endFrom(s); };
        const mustAvoid = (o: Task) => handed(t) || (!handed(o) && !plannedTogether(o));
        while ([...placed.keys()].some((o) => mustAvoid(o) && collides(o))) s = this.onOrAfter(s + 1, p);
        if (!handed(t)) {
          const inTheWay = [...placed.keys()].find((o) => handed(o) && collides(o));
          if (inTheWay) {
            if (waitsFor(t, inTheWay)) return null;
            clash = inTheWay;
            notBefore.set(inTheWay.id, endFrom(s) + 1);
            break;
          }
        }
        placed.set(t, { from: s, e: endFrom(s) });
        out.set(t.id, { s: t.status === 'doing' ? Math.min(num(t.start), s) : s, e: endFrom(s) });
      }
      if (!clash) return out;
    }
    return null;
  }

  goalEnd(dates: Dates, chosen: Option[], g = 0): number {
    const ends: number[] = [];
    for (const id of this.goals[g].needs) {
      const t = this.byId.get(id)!;
      if (t.status === 'done') ends.push(Math.min(num(t.end), this.today));
      else if (!chosen.some((o) => o.change.kind === 'skip' && o.change.task === id)) ends.push(dates.get(id)!.e);
    }
    return ends.length ? Math.max(...ends) : this.today;
  }

  /** Tries every pull. The earliest finish that hurts no protected goal, and the first pull that saves the date. */
  outcome(chosen: Option[]): { works: boolean; finish: number; dates: Dates | null } {
    const base = this.dates([], 0)!;
    let finish = Infinity;
    let at: Dates | null = null;
    // Nobody can be freed for longer than all the tasks that change, or are no longer waited for, take together.
    const most = chosen.reduce((n, { change: c }) =>
      n + Math.max(this.planned(this.byId.get(c.kind === 'overlap' ? c.before : c.task)!), 'days' in c ? c.days : 0), 0);
    for (let pull = 0; pull <= most; pull++) {
      const d = this.dates(chosen, pull);
      if (!d) continue;
      if (this.goals.some((g, i) => i > 0 && this.goalEnd(d, chosen, i) > Math.max(g.date, this.goalEnd(base, [], i)))) continue;
      const f = this.goalEnd(d, chosen);
      if (f <= this.goals[0].date) return { works: true, finish: f, dates: d };
      if (f < finish) { finish = f; at = d; }
    }
    return { works: false, finish, dates: at };
  }

  /** Every set of options in which conditions hold and nothing excludes anything else. */
  static combos(options: Option[]): Option[][] {
    const all: Option[][] = [];
    for (let bits = 0; bits < 2 ** options.length; bits++) {
      const set = options.filter((_, i) => bits & (1 << i));
      const ids = new Set(set.map((o) => o.id));
      if (!set.every((o) => (o.onlyWith ?? []).every((id) => ids.has(id)))) continue;
      const per = new Map<string, string[]>();
      for (const o of set) per.set(o.change.task, [...(per.get(o.change.task) ?? []), o.change.kind]);
      const fine = [...per.values()].every((kinds) => {
        const work = kinds.filter((k) => k === 'shorten' || k === 'handover' || k === 'skip').length;
        return work <= 1 && kinds.filter((k) => k === 'later').length <= 1 && !(kinds.includes('skip') && kinds.length > 1);
      });
      if (fine) all.push(set);
    }
    return all;
  }
}

/** The options that make sense for this plan, one by one. Conditions are handled by `combos`. */
export function sensible(plan: Plan, options: Option[]): Option[] {
  const seen = new Set<string>();
  return options.filter((o) => {
    if (seen.has(o.id)) return false;
    seen.add(o.id);
    const c = o.change;
    const t = plan.tasks.find((x) => x.id === c.task);
    if (!t || t.status === 'done' || o.ask.length === 0) return false;
    if (c.kind === 'handover') return c.to !== t.owner && (plan.people.some((p) => p.id === c.to) || plan.tasks.some((x) => x.owner === c.to));
    if (c.kind === 'later') return t.status === 'todo' && c.days >= 1;
    if (c.kind === 'shorten') return c.days >= 1;
    if (c.kind === 'overlap') return t.status === 'todo' && t.blockedBy.includes(c.before) && plan.tasks.find((x) => x.id === c.before)!.status !== 'done';
    return true;
  });
}
