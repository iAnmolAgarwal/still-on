import { PlanError } from './errors';
import type { Model } from './model';
import type { Usable } from './options';
import { excludeEachOther } from './options';
import { Cause, Effort, Scheduler, type Move, type Rest } from './schedule';
import type { PersonId } from './types';

/** A set of options, as positions in the space, lowest first. */
export type Combo = readonly number[];

interface Node { set: Combo; hurt: number; people: number; money: number }

export interface Found { set: Combo; pull: number; finish: number }

interface Limits {
  /** Leave out options that drop a task. */
  keepAll?: boolean;
  /** Only sets that hurt less than this. */
  below?: number;
}

/** Combos are counted by adding powers of two, which stays exact up to here. */
const MOST_OPTIONS = 50;

/** Keeping track of one more combo takes about as long as giving 40 tasks a date. */
const STEP_OF_SEARCH = 40;

/** Money is added up in whole ten-thousandths, because 0.1 + 0.7 is not 0.8 for a computer. */
export const MONEY = 10_000;

export type Order = 'cheapest' | 'fewest-people';

/**
 * Searches the combinations of usable options in which all conditions hold, in order of cost.
 *
 * It starts with no change. When a combo fails, `Cause` says which options could make a difference to that failure,
 * and only those are added next, each with everything its conditions bring in. Every combo that works can be reached
 * this way, and a step only ever adds hurt, so the first combo that works is the cheapest there is.
 */
export class Space {
  readonly items: Usable[];
  readonly schedule: Scheduler;
  private readonly all: Rest;
  private readonly allButSkips: Rest;
  private readonly rank: number[];
  private readonly clash: boolean[][];
  private readonly seen = new Set<number>();

  constructor(
    readonly m: Model,
    usable: readonly Usable[],
    /** Finish of each protected goal that a repair may not go beyond. */
    private readonly allowed: readonly number[],
    private readonly yes: ReadonlyMap<string, ReadonlySet<PersonId>>,
    /** One more change that is always made, to ask "what if". */
    private readonly extra: readonly Move[] = [],
    readonly effort = new Effort(),
  ) {
    if (usable.length > MOST_OPTIONS) {
      throw new PlanError('too-many-options', `There are ${usable.length} options for this plan. More than ${MOST_OPTIONS} can't be checked completely. Remove some first.`);
    }
    this.items = [...usable];
    this.schedule = new Scheduler(m, effort);
    effort.used += usable.length * m.tasks.length;
    const moves = this.items.map((u) => u.move);
    this.all = this.schedule.allOf(moves);
    this.allButSkips = this.schedule.allOf(moves.filter((v) => v.kind !== 'skip'));
    const ids = this.items.map((u) => u.option.id).sort();
    this.rank = this.items.map((u) => ids.indexOf(u.option.id));
    this.clash = this.items.map((a) => this.items.map((b) => a !== b && excludeEachOther(a.option.change, b.option.change)));
  }

  /** How many different combos were looked at one by one. */
  get checked(): number { return this.seen.size; }

  load(set: Combo): void {
    const moves = set.map((i) => this.items[i].move);
    this.schedule.load(this.extra.length > 0 ? [...moves, ...this.extra] : moves);
  }

  private key(set: Combo): number {
    let k = 0;
    for (const i of set) k += 2 ** i;
    return k;
  }

  /** False if the date is missed even when every option is used at once and nobody is ever busy. */
  hopeful(): boolean {
    this.load([]);
    return this.schedule.soonest(this.all) <= this.m.goals[0].date;
  }

  /**
   * Does this combo end the main goal by `target` without hurting another goal? If so, with the fewest days that
   * anybody has to start early for it. If not, `cause` collects what stands in the way.
   */
  judge(set: Combo, target = this.m.goals[0].date, cause?: Cause): Found | null {
    this.seen.add(this.key(set));
    const { schedule } = this;
    this.load(set);
    if (schedule.soonest() > target) {
      if (cause) schedule.blameSoonest(target, cause);
      return null;
    }
    for (let pull = 0; pull <= schedule.mostEarly; pull++) {
      if (!schedule.place(pull)) {
        if (cause) schedule.blameGap(cause);
        continue;
      }
      if (cause && schedule.wentInACircle) cause.everything = true;
      const finish = schedule.goalEnd(0);
      const hurt = this.hurtGoal();
      if (finish <= target && hurt === 0) return { set, pull, finish };
      if (!cause) continue;
      // The last round stands for every larger pull too, so it also looks at what could free more days.
      const reach = pull === schedule.mostEarly ? Infinity : pull;
      if (finish > target) schedule.blame(0, target, reach, cause);
      else schedule.blame(hurt, this.allowed[hurt], reach, cause);
    }
    return null;
  }

  /** The first protected goal that the dates placed last would hurt, or 0. */
  hurtGoal(): number {
    for (let g = 1; g < this.m.goals.length; g++) if (this.schedule.goalEnd(g) > this.allowed[g]) return g;
    return 0;
  }

  /** The earliest finish of this combo that hurts no protected goal. Infinity if there is none. */
  earliest(set: Combo): { finish: number; pull: number } {
    this.load(set);
    let best = { finish: Infinity, pull: 0 };
    for (let pull = 0; pull <= this.schedule.mostEarly; pull++) {
      if (!this.schedule.place(pull) || this.hurtGoal() > 0) continue;
      const finish = this.schedule.goalEnd(0);
      if (finish < best.finish) best = { finish, pull };
    }
    return best;
  }

  node(set: Combo): Node {
    let hurt = 0;
    let money = 0;
    for (const i of set) { hurt += this.items[i].option.hurt; money += Math.round((this.items[i].option.money ?? 0) * MONEY); }
    return { set, hurt, people: this.toAsk(set).length, money };
  }

  /** People who still have to answer, in the order of the set. */
  toAsk(set: Combo): PersonId[] {
    const people: PersonId[] = [];
    for (const i of set) {
      const { id, ask } = this.items[i].option;
      const yes = this.yes.get(id);
      for (const p of ask) if (!yes?.has(p) && !people.includes(p)) people.push(p);
    }
    return people;
  }

  /** ENGINE.md rule 9, with people first for the "fewest people" repair. */
  compare(a: Node, b: Node, order: Order): number {
    const first = order === 'cheapest' ? a.hurt - b.hurt || a.people - b.people : a.people - b.people || a.hurt - b.hurt;
    return first || a.money - b.money || a.set.length - b.set.length || this.compareIds(a.set, b.set);
  }

  private compareIds(a: Combo, b: Combo): number {
    const x = a.map((i) => this.rank[i]).sort((p, q) => p - q);
    const y = b.map((i) => this.rank[i]).sort((p, q) => p - q);
    for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return x.length - y.length;
  }

  /** `base` plus option j and everything its conditions bring in, or null if something there excludes something else. */
  private add(base: Combo, j: number): Combo | null {
    const added = this.items[j].with.filter((k) => !base.includes(k));
    if (added.some((k) => base.some((i) => this.clash[i][k]))) return null;
    return [...base, ...added].sort((a, b) => a - b);
  }

  /** The first combo in this order that works within the limits, or null if none does. */
  find(order: Order, limits: Limits = {}): Found | null {
    for (const found of this.search(order, { target: this.m.goals[0].date, ...limits })) return found;
    return null;
  }

  /** The combo with the earliest finish, the cheapest one among equals. */
  findEarliest(): Found {
    let best: Found = { set: [], ...this.earliest([]) };
    const limits = { target: best.finish - 1 };
    for (const { set } of this.search('cheapest', limits)) {
      best = { set, ...this.earliest(set) };
      // A cause for missing a later day is also a cause for missing an earlier one, so the search can just go on.
      limits.target = best.finish - 1;
    }
    return best;
  }

  /** Yields combos that work, in order. If the caller then lowers `target`, it goes on from there. */
  private *search(order: Order, limits: Limits & { target: number }): Generator<Found> {
    const { keepAll = false, below = Infinity } = limits;
    const rest = keepAll ? this.allButSkips : this.all;
    const allowed = this.items.map((u) => !keepAll || u.with.every((k) => this.items[k].move.kind !== 'skip'));
    const heap = new Heap<Node>((a, b) => this.compare(a, b, order));
    const met = new Set<number>([0]);
    heap.push(this.node([]));
    for (let node = heap.pop(); node; node = heap.pop()) {
      if (this.effort.spent) {
        throw tooMany();
      }
      let cause = new Cause(this.m);
      for (let found = this.judge(node.set, limits.target, cause); found; found = this.judge(node.set, limits.target, cause)) {
        yield found;
        cause = new Cause(this.m);
      }
      for (let j = 0; j < this.items.length; j++) {
        if (!allowed[j] || node.set.includes(j) || !this.items[j].with.some((k) => cause.touchedBy(this.items[k].move))) continue;
        const set = this.add(node.set, j);
        if (!set || met.has(this.key(set))) continue;
        met.add(this.key(set));
        this.effort.used += STEP_OF_SEARCH;
        const next = this.node(set);
        if (next.hurt >= below) continue;
        this.load(set);
        if (this.schedule.tooManyReceivers) throw tooMany();
        if (this.schedule.soonest(rest) <= limits.target) heap.push(next);
      }
    }
  }

  /** The set without option i and without everything that was only agreed on condition of it. */
  without(set: Combo, i: number): Combo { return set.filter((k) => !this.items[k].with.includes(i)); }

  /** The combo made of these options and their conditions, or null if they exclude each other. */
  close(options: readonly number[]): Combo | null {
    const set = [...new Set(options.flatMap((i) => this.items[i].with))].sort((a, b) => a - b);
    for (const a of set) for (const b of set) if (a < b && this.clash[a][b]) return null;
    return set;
  }

  /** How many combos exist: conditions hold, nothing excludes each other, "change nothing" included. */
  countAll(): number {
    const all = this.items.map((_, i) => i);
    const near = all.map((i) => all.filter((j) =>
      j !== i && (this.clash[i][j] || this.items[i].with.includes(j) || this.items[j].with.includes(i))));
    /** Options that don't touch each other multiply, so count each connected group on its own. */
    const count = (left: readonly number[]): number => {
      const open = new Set(left);
      let total = 1;
      for (const s of left) {
        if (!open.delete(s)) continue;
        const group = [s];
        for (const i of group) for (const j of near[i]) if (open.delete(j)) group.push(j);
        total *= countGroup(group);
      }
      return total;
    };
    /** Either leave the busiest option out, with all that need it, or take it, with all it needs. */
    const countGroup = (group: readonly number[]): number => {
      if (group.length === 1) return 2;
      const inside = new Set(group);
      const degree = (i: number) => near[i].filter((j) => inside.has(j)).length;
      const pick = group.reduce((a, b) => (degree(b) > degree(a) ? b : a));
      const taken = this.items[pick].with;
      const banned = group.filter((k) => taken.some((p) => this.clash[p][k]));
      const leftOut = group.filter((k) => !this.items[k].with.includes(pick));
      const takenIn = group.filter((k) => !taken.includes(k) && !this.items[k].with.some((w) => banned.includes(w)));
      return count(leftOut) + count(takenIn);
    };
    return count(all);
  }
}

const tooMany = () => new PlanError('too-many-options',
  'These options can be combined in too many ways to prove the best answer. Remove the options that matter least and try again.');

class Heap<T> {
  private readonly a: T[] = [];
  constructor(private readonly compare: (x: T, y: T) => number) {}
  push(x: T): void {
    const { a, compare } = this;
    let i = a.push(x) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (compare(a[i], a[up]) >= 0) break;
      [a[i], a[up]] = [a[up], a[i]];
      i = up;
    }
  }
  pop(): T | undefined {
    const { a, compare } = this;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0 && last !== undefined) {
      a[0] = last;
      for (let i = 0; ;) {
        let least = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < a.length && compare(a[c], a[least]) < 0) least = c;
        if (least === i) break;
        [a[i], a[least]] = [a[least], a[i]];
        i = least;
      }
    }
    return top;
  }
}
