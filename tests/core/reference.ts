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
  /** The order people planned their work in. `order` differs only where a task waits for one that is planned later. */
  private readonly planned: Task[];
  private readonly directly = new Map<Task, Task[]>();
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
    const running = (t: Task) => (t.status === 'doing' ? 0 : 1);
    this.planned = plan.tasks.filter((t) => t.status !== 'done').sort((a, b) =>
      running(a) - running(b) || num(a.start) - num(b.start) || num(a.end) - num(b.end) || (a.id < b.id ? -1 : 1));
    this.order = [];
    while (this.order.length < this.planned.length) {
      this.order.push(this.planned.find((t) => !this.order.includes(t) && this.blockers(t).every((b) => this.order.includes(b)))!);
    }
    // Who had what planned directly before a task. Not if that earlier task has to come after it anyway.
    this.planned.forEach((t) => this.directly.set(t, []));
    const after = (t: Task, u: Task): boolean => t === u || [...this.blockers(t), ...this.directly.get(t)!].some((x) => after(x, u));
    for (const u of this.planned) {
      for (const t of this.planned) {
        const next = t !== u && u.status === 'todo' && t.owner !== null && t.owner === u.owner && num(t.end) < num(u.start)
          && this.length(t) > 0 && this.onOrAfter(num(t.end) + 1) === this.onOrAfter(num(u.start));
        if (next && !after(t, u)) this.directly.get(u)!.push(t);
      }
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
  private length(t: Task): number { return this.count(num(t.start), num(t.end)); }

  /** Working days still to do. */
  private left(t: Task, cut: number): number {
    let late = this.slip.get(t.id) ?? 0;
    if (t.status === 'todo' && late > 0) late = Math.max(0, late - this.count(num(t.start), this.today - 1, t.owner));
    const all = Math.max(1, this.length(t) + late) - cut;
    return Math.max(1, t.status === 'doing' ? all - this.count(num(t.start), this.today - 1, t.owner) : all);
  }

  /** Can this task really become this many days shorter? */
  canLose(id: string, days: number): boolean {
    const t = this.byId.get(id)!;
    return this.left(t, 0) - days >= 1;
  }

  private waitsFor(t: Task, b: Task): boolean { return this.blockers(t).some((x) => x === b || this.waitsFor(x, b)); }

  /**
   * Dates for one set of options, or null if a handover makes one of the new owner's own tasks end later than the same
   * options without the handovers to that person would.
   */
  dates(chosen: Option[], pull: number): Dates | null {
    const receiver = (o: Option) => (o.change.kind === 'handover' ? o.change.to : null);
    const latest = new Map<string, number>();
    for (const who of new Set(chosen.map(receiver))) {
      if (who === null) continue;
      const without = this.dates(chosen.filter((o) => receiver(o) !== who), pull) ?? this.dates(chosen.filter((o) => receiver(o) === null), pull)!;
      for (const t of this.order) {
        const e = without.get(t.id)?.e;
        if (t.owner === who && e !== undefined && !chosen.some((o) => receiver(o) !== null && o.change.task === t.id)) latest.set(t.id, e);
      }
    }
    const own = (t: Task, kind: string) => chosen.find((o) => o.change.task === t.id && o.change.kind === kind)?.change;
    const skip = (t: Task) => own(t, 'skip') !== undefined;
    const cut = (t: Task) => { const c = own(t, 'shorten'); return c?.kind === 'shorten' ? c.days : 0; };
    const later = (t: Task) => { const c = own(t, 'later'); return c?.kind === 'later' ? c.days : 0; };
    const handed = (t: Task) => own(t, 'handover') !== undefined;
    const who = (t: Task) => { const c = own(t, 'handover'); return c?.kind === 'handover' ? c.to : t.owner; };
    const overlaps = (t: Task, b: Task) => chosen.some((o) => o.change.kind === 'overlap' && o.change.task === t.id && o.change.before === b.id);
    const kept = (t: Task, b: Task) => this.count(num(t.start), num(b.end));
    /** What t really waits for once dropped tasks are gone. */
    const waitsOn = (t: Task): Task[] => this.blockers(t).flatMap((b) => (skip(b) ? waitsOn(b) : [b]));

    const early = (t: Task): number => {
      if (t.status === 'doing' || later(t) > 0) return 0;
      const quicker = (b: Task) => this.left(b, 0) - this.left(b, cut(b));
      return Math.max(0,
        ...this.blockers(t).map((b) => early(b) + Math.max(quicker(b), skip(b) || overlaps(t, b) ? this.length(b) - kept(t, b) : 0)),
        ...this.directly.get(t)!.map((b) => early(b) + (skip(b) || handed(b) || later(b) > 0 ? this.length(b) : quicker(b))));
    };

    const notBefore = new Map<Task, number>();
    const pushed = new Set<string>();
    for (;;) {
      const placed = new Map<Task, { from: number; e: number }>();
      const out: Dates = new Map();
      let again = false;
      for (const t of this.order) {
        if (skip(t)) continue;
        let first = this.today;
        for (const b of waitsOn(t)) {
          const { s, e } = out.get(b.id)!;
          let day = e + 1;
          if (kept(t, b) > 0) {
            const ahead = kept(t, b) - this.length(b);
            day = Math.max(this.before(day, kept(t, b)), ahead > 0 ? this.before(s, ahead) : s);
          }
          if (overlaps(t, b)) day = b.status === 'doing' ? -Infinity : Math.min(day, s);
          first = Math.max(first, day);
        }
        let floor = num(t.start);
        if (t.status === 'todo') {
          if (later(t) > 0) floor = this.later(floor, later(t));
          else if (Math.min(pull, early(t)) > 0) floor = this.before(floor, Math.min(pull, early(t)));
        }
        first = Math.max(first, floor, notBefore.get(t) ?? -Infinity);
        const p = who(t);
        const awayThen = () => { for (let d = num(t.start); d <= num(t.end); d++) if (p !== null && this.away.get(p)?.has(d)) return true; return false; };
        if (this.length(t) === 0 && (this.slip.get(t.id) ?? 0) <= 0 && !handed(t) && num(t.start) >= this.today && !awayThen() && first <= num(t.start)) {
          out.set(t.id, { s: num(t.start), e: num(t.end) });
          continue;
        }
        const need = this.left(t, cut(t));
        const endFrom = (s: number) => { let d = s; for (let n = need - 1; n > 0;) { d++; if (this.works(d, p)) n--; } return d; };
        let s = this.onOrAfter(first, p);
        const running = t.status === 'doing' && !handed(t);
        const others = p === null ? [] : [...placed.keys()].filter((o) => who(o) === p);
        const plannedTogether = (o: Task) => !handed(t) && !handed(o) && num(t.start) <= num(o.end) && num(o.start) <= num(t.end);
        /** o keeps its dates and t works around them. Otherwise it is o that has to make room. */
        const goesFirst = (o: Task) => {
          if (handed(t) || pushed.has(`${t.id} ${o.id}`)) return true;
          return this.waitsFor(t, o) || (!handed(o) && this.planned.indexOf(o) < this.planned.indexOf(t));
        };
        const collides = (o: Task, from: number) => from <= placed.get(o)!.e && placed.get(o)!.from <= endFrom(s) && !plannedTogether(o);
        while (!running && others.some((o) => goesFirst(o) && collides(o, s))) s = this.onOrAfter(s + 1, p);
        const e = endFrom(s);
        if (!handed(t) && e > (latest.get(t.id) ?? Infinity)) return null;
        const from = running ? num(t.start) : s;
        const inTheWay = others.find((o) => !goesFirst(o) && collides(o, from));
        if (inTheWay) {
          notBefore.set(inTheWay, e + 1);
          if (!handed(inTheWay)) pushed.add(`${t.id} ${inTheWay.id}`);
          again = true;
          break;
        }
        placed.set(t, { from, e });
        out.set(t.id, { s: t.status === 'doing' ? Math.min(num(t.start), s) : s, e });
      }
      if (!again) return out;
    }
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
      n + Math.max(this.length(this.byId.get(c.kind === 'overlap' ? c.before : c.task)!), 'days' in c ? c.days : 0), 0);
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
      if (set.some((o) => o.change.kind === 'overlap' && set.some((x) => x.change.kind === 'skip' && o.change.kind === 'overlap' && x.change.task === o.change.before))) continue;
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
