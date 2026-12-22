import { PlanError } from './errors';
import type { Model } from './model';
import type { Usable } from './options';
import { excludeEachOther } from './options';
import { Scheduler, type Move, type Rest } from './schedule';
import type { PersonId } from './types';

/** A set of options, as positions in the space, lowest first. */
export type Combo = readonly number[];

interface Node { set: Combo; last: number; hurt: number; people: number; money: number; soonest: number }

export interface Verdict { works: boolean; pull: number }
export interface Earliest { set: Combo; finish: number; pull: number }

/** Beyond this many looks the answer would take too long, and a half-finished search proves nothing. */
const MOST_LOOKS = 1_500_000;
/** Combos are counted by adding powers of two, which stays exact up to here. */
const MOST_OPTIONS = 50;

export type Order = 'cheapest' | 'fewest-people';

/**
 * Every combination of the usable options in which all conditions hold, searched in order of cost.
 *
 * Each combo is reached along exactly one path: a step adds one option at a later position together with
 * everything its conditions bring in, and is dropped if that would bring in an earlier position.
 * A step only ever adds hurt, so the first combo that works is the cheapest there is.
 */
export class Space {
  readonly items: Usable[];
  readonly schedule: Scheduler;
  private readonly rests: Rest[];
  private restsKeepingAll: Rest[] | null = null;
  private readonly rank: number[];
  private readonly clash: boolean[][];
  private readonly verdicts = new Map<number, Verdict>();
  private looks = 0;

  constructor(
    readonly m: Model,
    usable: readonly Usable[],
    /** Finish of each protected goal that a repair may not go beyond. */
    private readonly allowed: readonly number[],
    private readonly yes: ReadonlyMap<string, ReadonlySet<PersonId>>,
    /** One more change that is always made, to ask "what if". */
    private readonly extra: readonly Move[] = [],
  ) {
    if (usable.length > MOST_OPTIONS) {
      throw new PlanError('too-many-options', `There are ${usable.length} options for this plan. More than ${MOST_OPTIONS} can't be checked completely. Remove some first.`);
    }
    this.items = [...usable];
    this.schedule = new Scheduler(m);
    this.rests = this.schedule.rests(this.items.map((u) => u.move));
    const ids = this.items.map((u) => u.option.id).sort();
    this.rank = this.items.map((u) => ids.indexOf(u.option.id));
    this.clash = this.items.map((a) => this.items.map((b) => a !== b && excludeEachOther(a.option.change, b.option.change)));
  }

  /** How many different combos were looked at one by one. */
  get checked(): number { return this.verdicts.size; }

  load(set: Combo): void {
    const moves = set.map((i) => this.items[i].move);
    this.schedule.load(this.extra.length > 0 ? [...moves, ...this.extra] : moves);
  }

  private look(): void {
    if (++this.looks > MOST_LOOKS) {
      throw new PlanError('too-many-options', 'There are too many combinations of options to check them all. Remove the options that matter least and try again.');
    }
  }

  private key(set: Combo): number {
    let k = 0;
    for (const i of set) k += 2 ** i;
    return k;
  }

  /** Protected goals the dates placed last would hurt, as goal numbers. */
  hurtGoals(): number[] {
    const hurt: number[] = [];
    for (let g = 1; g < this.m.goals.length; g++) if (this.schedule.goalEnd(g) > this.allowed[g]) hurt.push(g);
    return hurt;
  }

  private harmless(): boolean {
    for (let g = 1; g < this.m.goals.length; g++) if (this.schedule.goalEnd(g) > this.allowed[g]) return false;
    return true;
  }

  /** False if the date is missed even when every option is used at once. */
  hopeful(): boolean {
    this.load([]);
    return this.schedule.soonest(this.rests[0]) <= this.m.goals[0].date;
  }

  /** Does this combo save the date? `pull` is the fewest days anybody has to start early for it. */
  judge(set: Combo): Verdict {
    const key = this.key(set);
    const known = this.verdicts.get(key);
    if (known) return known;
    this.look();
    const { schedule, m } = this;
    let verdict: Verdict = { works: false, pull: 0 };
    this.load(set);
    if (schedule.soonest() <= m.goals[0].date) {
      for (let pull = 0; pull <= schedule.mostEarly; pull++) {
        if (schedule.place(pull) && schedule.goalEnd(0) <= m.goals[0].date && this.harmless()) { verdict = { works: true, pull }; break; }
      }
    }
    this.verdicts.set(key, verdict);
    return verdict;
  }

  /** The earliest finish of this combo that hurts no protected goal. Infinity if there is none. */
  earliest(set: Combo): { finish: number; pull: number } {
    this.look();
    this.load(set);
    let best = { finish: Infinity, pull: 0 };
    for (let pull = 0; pull <= this.schedule.mostEarly; pull++) {
      if (!this.schedule.place(pull) || !this.harmless()) continue;
      const finish = this.schedule.goalEnd(0);
      if (finish < best.finish) best = { finish, pull };
    }
    return best;
  }

  node(set: Combo, last: number): Node {
    let hurt = 0;
    let money = 0;
    for (const i of set) { hurt += this.items[i].option.hurt; money += this.items[i].option.money ?? 0; }
    return { set, last, hurt, people: this.toAsk(set).length, money, soonest: 0 };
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

  /** `base` plus option j and its conditions, or null if that is not a valid step. */
  private step(base: Combo, j: number): number[] | null {
    if (base.includes(j)) return null;
    const added: number[] = [];
    for (const k of this.items[j].with) {
      if (base.includes(k)) continue;
      if (k < j) return null;
      for (const i of base) if (this.clash[i][k]) return null;
      added.push(k);
    }
    return [...base, ...added].sort((a, b) => a - b);
  }

  private *steps(from: Node, keepAll = false): Generator<Node> {
    for (let j = from.last + 1; j < this.items.length; j++) {
      if (keepAll && this.items[j].with.some((k) => this.items[k].move.kind === 'skip')) continue;
      const set = this.step(from.set, j);
      if (set) yield this.node(set, j);
    }
  }

  /** The first combo in this order that works. `keepAll` leaves out skips. `below` stops at that much hurt. */
  find(order: Order, { keepAll = false, below = Infinity } = {}): Combo | null {
    if (keepAll) this.restsKeepingAll ??= this.schedule.rests(this.items.map((u) => (u.move.kind === 'skip' ? null : u.move)));
    const rests = keepAll ? this.restsKeepingAll! : this.rests;
    const heap = new Heap<Node>((a, b) => this.compare(a, b, order));
    heap.push(this.node([], -1));
    for (let node = heap.pop(); node; node = heap.pop()) {
      if (this.judge(node.set).works) return node.set;
      for (const next of this.steps(node, keepAll)) {
        if (next.hurt >= below) continue;
        this.look();
        this.load(next.set);
        if (this.schedule.soonest(rests[next.last + 1]) <= this.m.goals[0].date) heap.push(next);
      }
    }
    return null;
  }

  /** The combo with the earliest finish, cheapest first among equals. */
  findEarliest(): Earliest {
    const heap = new Heap<Node>((a, b) => a.soonest - b.soonest || this.compare(a, b, 'cheapest'));
    const root = this.node([], -1);
    heap.push(root);
    let best: Earliest = { set: [], ...this.earliest([]) };
    let bestNode = root;
    for (let node = heap.pop(); node; node = heap.pop()) {
      if (node.soonest > best.finish || (node.soonest === best.finish && this.compare(node, bestNode, 'cheapest') > 0)) break;
      if (node.set.length > 0) {
        this.judge(node.set);
        const own = this.earliest(node.set);
        if (own.finish < best.finish || (own.finish === best.finish && this.compare(node, bestNode, 'cheapest') < 0)) {
          best = { set: node.set, ...own };
          bestNode = node;
        }
      }
      for (const next of this.steps(node)) {
        this.look();
        this.load(next.set);
        next.soonest = this.schedule.soonest(this.rests[next.last + 1]);
        if (next.soonest <= best.finish) heap.push(next);
      }
    }
    return best;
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
