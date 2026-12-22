import type { WorkDays } from './calendar';
import { dayOf, type Model } from './model';
import type { Schedule } from './types';

/** A change with task keys and names already looked up. `link` is the id of the link an overlap opens. */
export type Move =
  | { kind: 'shorten'; task: number; days: number }
  | { kind: 'skip'; task: number }
  | { kind: 'handover'; task: number; to: number }
  | { kind: 'overlap'; task: number; before: number; link: number }
  | { kind: 'later'; task: number; days: number };

const NEVER = -1;

/**
 * Why a goal is late, for one set of changes: the only things that could change it. A set of options that touches none of them
 * leaves the goal exactly as late, whatever else it does.
 */
export class Cause {
  /** Being shorter, dropped or done by somebody else would help. */
  readonly quicker: boolean[];
  /** Any change to this task could make a difference. */
  readonly any: boolean[];
  /** This task keeps somebody busy at the wrong time. Moving it out of the way would help. */
  readonly moved: boolean[];
  /** Dropping this task could move somebody else's work to a later day. */
  readonly dropped: boolean[];
  readonly link: boolean[];
  /** Somebody takes over work here, so other handovers to the same person matter. */
  readonly to: boolean[];
  everything = false;
  /** Tasks already followed by `blameFloor` and `blamePlace`. Both depend on the changes only, not on the dates. */
  readonly floors = new Set<number>();
  readonly places = new Set<number>();
  readonly placesWithout = new Set<number>();

  constructor(m: Model) {
    this.quicker = new Array<boolean>(m.tasks.length).fill(false);
    this.any = new Array<boolean>(m.tasks.length).fill(false);
    this.moved = new Array<boolean>(m.tasks.length).fill(false);
    this.dropped = new Array<boolean>(m.tasks.length).fill(false);
    this.link = new Array<boolean>(m.linkCount).fill(false);
    this.to = new Array<boolean>(m.people.length).fill(false);
  }

  touchedBy(v: Move): boolean {
    if (this.everything || this.any[v.task]) return true;
    switch (v.kind) {
      case 'shorten': return this.quicker[v.task];
      case 'skip': return this.quicker[v.task] || this.dropped[v.task];
      case 'handover': return this.quicker[v.task] || this.moved[v.task] || this.to[v.to];
      case 'overlap': return this.link[v.link];
      case 'later': return this.moved[v.task];
    }
  }
}

/** Tasks already followed in one round of looking for causes. */
interface Seen { ends: Set<number>; stays: Set<number> }

/** What a group of options could do if all were used at once. */
export interface Rest { cut: number[]; skip: boolean[]; to: number[][]; open: boolean[]; own: boolean[] }

/**
 * How much work a search may do. It counts tasks given a date, not seconds, so the same plan always gets the same
 * answer, also on a slower machine.
 */
export class Effort {
  used = 0;
  constructor(readonly most = Infinity) {}
  get spent(): boolean { return this.used > this.most; }
}

/** Following one task to a cause takes about as long as giving four tasks a date. */
const STEP_OF_BLAME = 4;

/** Works out dates for one set of changes at a time. Holds scratch space, so results are read before the next `load`. */
export class Scheduler {
  readonly begin: number[];
  readonly finish: number[];
  /** The task this one had to wait for because the same person was busy, or -1. */
  readonly waited: number[];
  readonly skipped: boolean[];
  readonly to: number[];
  /** Working days a task may start earlier than planned because of the changes. */
  readonly early: number[];
  /** The most days any task could really start early, so no larger pull makes a difference. */
  mostEarly = 0;

  private readonly cut: number[];
  private readonly later: number[];
  private readonly open: boolean[];
  private readonly changed: boolean[];
  private readonly from: number[];
  private readonly ready: number[];
  private readonly notBefore: number[];
  /** For handed-over tasks: the new owner's own tasks that they had to move behind. */
  private readonly makesRoomFor: number[][];
  /** The tasks of the same person that this one had to wait for. */
  private readonly jumped: number[][];
  /** Own tasks that this one has already pushed back once. */
  private readonly pushed: Set<number>[];
  /** A task pushed another one back and then met it again: their order goes round in a circle. */
  private circle = false;
  /** Who each task is handed to in the loaded changes, and everybody who takes something over. */
  private readonly given: number[];
  private receivers: number[] = [];
  /** The own task of a new owner that would end later because of the handover, or -1. */
  delayed = NEVER;
  private readonly passed: number[];
  private readonly passedBy: number[];
  private readonly roomEarly: number[];
  private readonly none: Rest;
  private readonly jobs: number[][];

  constructor(readonly m: Model, private readonly effort = new Effort()) {
    const n = m.tasks.length;
    const zeros = () => new Array<number>(n).fill(0);
    this.begin = zeros(); this.finish = zeros(); this.waited = zeros(); this.to = zeros().fill(NEVER);
    this.early = zeros(); this.cut = zeros(); this.later = zeros(); this.from = zeros(); this.ready = zeros();
    this.notBefore = zeros();
    this.skipped = new Array<boolean>(n).fill(false);
    this.changed = new Array<boolean>(n).fill(false);
    this.open = new Array<boolean>(m.linkCount).fill(false);
    this.none = this.allOf([]);
    this.jobs = m.people.map(() => []);
    this.makesRoomFor = m.tasks.map(() => []);
    this.jumped = m.tasks.map(() => []);
    this.pushed = m.tasks.map(() => new Set());
    this.given = zeros().fill(NEVER); this.passed = zeros(); this.passedBy = zeros().fill(NEVER);
    this.roomEarly = m.tasks.map((_, t) => (m.start[t] <= m.today ? 0 : m.everyone.count(m.today, m.start[t] - 1)));
  }

  load(moves: readonly Move[]): void {
    this.cut.fill(0); this.later.fill(0); this.to.fill(NEVER);
    this.skipped.fill(false); this.changed.fill(false); this.open.fill(false);
    for (const v of moves) {
      switch (v.kind) {
        case 'shorten': this.cut[v.task] = v.days; this.changed[v.task] = true; break;
        case 'skip': this.skipped[v.task] = true; this.changed[v.task] = true; break;
        case 'handover': this.to[v.task] = v.to; this.changed[v.task] = true; break;
        case 'overlap': this.open[v.link] = true; break;
        case 'later': this.later[v.task] = v.days; break;
      }
    }
    this.receivers = [];
    this.to.forEach((who, t) => {
      this.given[t] = who;
      if (who !== NEVER && !this.receivers.includes(who)) this.receivers.push(who);
    });
    this.free(this.none);
    this.mostEarly = 0;
    for (const t of this.m.order) {
      if (!this.skipped[t]) this.mostEarly = Math.max(this.mostEarly, Math.min(this.early[t], this.roomEarly[t]));
    }
  }

  /** What all these moves could do together. */
  allOf(moves: readonly Move[]): Rest {
    const n = this.m.tasks.length;
    const rest: Rest = {
      cut: new Array<number>(n).fill(0), skip: new Array<boolean>(n).fill(false), to: this.m.tasks.map(() => []),
      open: new Array<boolean>(this.m.linkCount).fill(false), own: new Array<boolean>(n).fill(false),
    };
    for (const v of moves) {
      switch (v.kind) {
        case 'shorten': rest.cut[v.task] = Math.max(rest.cut[v.task], v.days); break;
        case 'skip': rest.skip[v.task] = true; rest.own[v.task] = true; break;
        case 'handover': rest.to[v.task].push(v.to); rest.own[v.task] = true; break;
        case 'overlap': rest.open[v.link] = true; break;
        case 'later': rest.own[v.task] = true; break;
      }
    }
    return rest;
  }

  /** Working days still to do on a task that is shortened by `cut`. */
  private left(t: number, cut: number): number { return Math.max(1, this.m.length[t] - cut - this.m.worked[t]); }

  /** Fills `early`: how far each task may start before its planned day, given the loaded changes and possibly the rest. */
  private free(rest: Rest): void {
    const { m, early } = this;
    for (const t of m.freeing) {
      if (m.doing[t] || this.later[t] > 0) { early[t] = 0; continue; }
      let most = 0;
      for (const l of m.links[t]) {
        const p = l.from;
        let saved = this.saved(p, rest);
        const gone = this.skipped[p] || (!this.changed[p] && rest.skip[p]);
        if (gone || this.open[l.id] || rest.open[l.id]) saved = Math.max(saved, m.work[p] - l.keep);
        most = Math.max(most, early[p] + saved);
      }
      for (const p of m.behind[t]) {
        const away = this.skipped[p] || this.to[p] !== NEVER || this.later[p] > 0 || rest.own[p];
        most = Math.max(most, early[p] + (away ? m.work[p] : this.saved(p, rest)));
      }
      early[t] = most;
    }
  }

  private saved(p: number, rest: Rest): number {
    const cut = this.changed[p] ? this.cut[p] : rest.cut[p];
    return cut === 0 ? 0 : this.left(p, 0) - this.left(p, cut);
  }

  private floor(t: number, pull: number): number {
    const { m } = this;
    if (m.doing[t]) return Math.max(m.today, m.start[t]);
    const move = this.later[t] > 0 ? this.later[t] : -Math.min(this.early[t], pull);
    return Math.max(m.today, move === 0 ? m.start[t] : m.everyone.shift(m.start[t], move));
  }

  /** More people than this taking something over in one set can't be checked in time. */
  static readonly MOST_RECEIVERS = 10;
  get tooManyReceivers(): boolean { return this.receivers.length > Scheduler.MOST_RECEIVERS; }

  /**
   * Places every open task. `pull` is how many days freed tasks may start early.
   * False if a handover is not possible, because one of the new owner's own tasks would end later than without it.
   */
  place(pull: number): boolean {
    return this.receivers.length === 0 ? this.settle(pull, null) : this.placeFor(2 ** this.receivers.length - 1, pull, new Map());
  }

  /**
   * Places the tasks with only the handovers to some of the receivers, one bit for each. To know what a handover does to
   * its new owner, the same changes are first placed without it.
   */
  private placeFor(group: number, pull: number, known: Map<number, number[] | null>): boolean {
    const { m, given, receivers } = this;
    const ends = (part: number): number[] | null => {
      if (!known.has(part)) known.set(part, this.placeFor(part, pull, known) ? this.finish.slice() : null);
      return known.get(part)!;
    };
    let limit: number[] | null = null;
    receivers.forEach((who, r) => {
      if ((group & (1 << r)) === 0) return;
      const without = ends(group & ~(1 << r)) ?? ends(0)!;
      limit ??= new Array<number>(m.tasks.length).fill(Infinity);
      for (const t of m.order) if (m.owner[t] === who && given[t] === NEVER) limit[t] = without[t];
    });
    for (const t of m.order) this.to[t] = given[t] !== NEVER && (group & (1 << receivers.indexOf(given[t]))) !== 0 ? given[t] : NEVER;
    this.free(this.none);
    return this.settle(pull, limit);
  }

  /**
   * Repeats until nothing has to make room any more. This ends: a task handed over only moves behind own tasks of the
   * new owner, which have a limit, and one own task pushes another one back at most once.
   */
  private settle(pull: number, limit: number[] | null): boolean {
    this.notBefore.fill(0);
    for (const x of this.makesRoomFor) x.length = 0;
    for (const x of this.pushed) x.clear();
    this.circle = false;
    for (;;) {
      const result = this.tryPlace(pull, limit);
      if (result !== 'again') return result === 'placed';
    }
  }

  /** Both are own tasks of one person, and o was planned later but got its dates first, because t waits for something. */
  private comesBefore(t: number, o: number): boolean {
    return this.m.rank[t] < this.m.rank[o] && !this.m.waits[t][o];
  }

  private tryPlace(pull: number, limit: number[] | null): 'placed' | 'again' | 'no-gap' {
    const { m, begin, finish, waited, jobs, to } = this;
    this.effort.used += m.order.length;
    for (const j of jobs) j.length = 0;
    for (const t of m.order) {
      if (this.skipped[t]) continue;
      const ready = this.readyDay(t);
      this.ready[t] = ready;
      waited[t] = this.makesRoomFor[t].at(-1) ?? NEVER;
      this.jumped[t].length = 0;

      const handed = to[t] !== NEVER;
      const who = handed ? to[t] : m.owner[t];
      const cal: WorkDays = who < 0 ? m.everyone : m.calendar[who];
      const days = this.left(t, this.cut[t]);
      const earliest = Math.max(this.floor(t, pull), ready, this.notBefore[t]);

      if (m.fixed[t] && !handed && earliest <= m.start[t]) {
        begin[t] = m.start[t]; finish[t] = m.end[t];
        continue;
      }
      let s = cal.next(earliest);
      let e = cal.end(s, days);
      const running = m.doing[t] && !handed;
      if (who >= 0) {
        const busy = jobs[who];
        /** Does t have to work around o? If not, but they collide, o has to make room. */
        const yields = (o: number): boolean => {
          if (handed) return true;
          if (to[o] !== NEVER) return m.waits[t][o];
          return !this.comesBefore(t, o) || this.pushed[t].has(o);
        };
        const apart = (o: number) => !handed && to[o] === NEVER && m.together[t][o];
        // The list is short, so starting again after each jump is quicker than keeping it sorted.
        for (let i = 0; !running && i < busy.length; i++) {
          const o = busy[i];
          if (s <= finish[o] && this.from[o] <= e && !apart(o) && yields(o)) {
            if (this.pushed[t].has(o)) this.circle = true;
            s = cal.next(finish[o] + 1); e = cal.end(s, days);
            waited[t] = o;
            this.jumped[t].push(o);
            i = -1;
          }
        }
        if (limit && !handed && e > limit[t]) { this.delayed = t; return 'no-gap'; }
        if (running) s = m.start[t];
        for (const o of busy) {
          if (s <= finish[o] && this.from[o] <= e && !apart(o) && !yields(o)) {
            this.notBefore[o] = e + 1;
            this.makesRoomFor[o].push(t);
            if (to[o] === NEVER) this.pushed[t].add(o);
            return 'again';
          }
        }
        busy.push(t);
      }
      if (running) s = m.start[t];
      this.from[t] = s;
      begin[t] = m.doing[t] ? Math.min(m.start[t], s) : s;
      finish[t] = e;
    }
    return 'placed';
  }

  /** The first day all blockers of t allow. A dropped blocker passes on what it was waiting for itself. */
  private readyDay(t: number): number {
    let ready = NEVER;
    for (const l of this.m.links[t]) {
      if (!this.skipped[l.from]) ready = Math.max(ready, this.after(l.from, t, this.open[l.id]));
      else for (const p of this.beyond(l.from)) ready = Math.max(ready, this.afterDropped(p, t));
    }
    return ready;
  }

  /** The tasks that are not dropped and that a dropped task x was waiting for. */
  private beyond(x: number, found = new Set<number>(), seen = new Set<number>()): Set<number> {
    if (seen.has(x)) return found;
    seen.add(x);
    for (const l of this.m.links[x]) {
      if (this.skipped[l.from]) this.beyond(l.from, found, seen);
      else found.add(l.from);
    }
    return found;
  }

  /** p blocks t only because the tasks between them were dropped. If there is a direct link too, that one says how. */
  private afterDropped(p: number, t: number): number {
    const link = this.m.direct[t].get(p);
    return this.after(p, t, link !== undefined && this.open[link.id]);
  }

  /** The first day t may start as far as p is concerned. An overlap that was in the plan is kept. */
  private after(p: number, t: number, open: boolean): number {
    const { m } = this;
    const keep = m.start[t] > m.end[p] ? 0 : m.everyone.count(m.start[t], m.end[p]);
    let day = this.finish[p] + 1;
    if (keep > 0) {
      // Also when p has become shorter: t does not start before p, unless the plan already had it that way.
      const ahead = Math.max(0, keep - m.work[p]);
      day = Math.max(m.everyone.shift(day, -keep), ahead === 0 ? this.begin[p] : m.everyone.shift(this.begin[p], -ahead));
    }
    if (!open) return day;
    return m.doing[p] ? NEVER : Math.min(day, this.begin[p]);
  }

  /** When goal g is met by the dates placed last. */
  goalEnd(g: number): number {
    const { m } = this;
    let last = NEVER;
    for (const t of m.goals[g].tasks) {
      if (m.done[t]) last = Math.max(last, Math.min(m.end[t], m.today));
      else if (!this.skipped[t]) last = Math.max(last, this.finish[t]);
    }
    return last === NEVER ? m.today : last;
  }

  /**
   * No set made of the loaded changes plus any of `rest` can meet the main goal before this day.
   * It uses everything at once and lets people work on several things at a time. Overwrites the placed dates.
   */
  soonest(rest: Rest = this.none): number {
    const { m, begin, finish } = this;
    this.effort.used += m.order.length;
    if (rest !== this.none) this.free(rest);
    this.passedBy.fill(NEVER);
    for (const t of m.order) {
      let r = NEVER;
      for (const l of m.links[t]) r = Math.max(r, this.soonestAfter(l.from, t, rest));
      this.ready[t] = r;
      if (this.skipped[t]) continue;
      const earliest = Math.max(this.floor(t, Infinity), r);
      begin[t] = earliest;
      if (m.fixed[t] && this.to[t] === NEVER && earliest <= m.start[t]) { finish[t] = m.end[t]; begin[t] = Math.min(earliest, m.start[t]); }
      else finish[t] = this.quickest(t, this.to[t] !== NEVER ? this.to[t] : m.owner[t], earliest, this.cut[t]);
      if (!this.changed[t]) {
        if (rest.cut[t] > 0) finish[t] = Math.min(finish[t], this.quickest(t, m.owner[t], earliest, rest.cut[t]));
        for (const who of rest.to[t]) finish[t] = Math.min(finish[t], this.quickest(t, who, earliest, 0));
      }
    }
    let last = NEVER;
    for (const t of m.goals[0].tasks) {
      if (m.done[t]) last = Math.max(last, Math.min(m.end[t], m.today));
      else if (!this.skipped[t] && !(rest.skip[t] && !this.changed[t])) last = Math.max(last, finish[t]);
    }
    return last === NEVER ? m.today : last;
  }

  /** Adds to `cause` why goal g ends after `target`, by the dates of the last `place(pull)`. */
  blame(g: number, target: number, pull: number, cause: Cause): void {
    this.blameGoal(g, target, pull, cause, true);
  }

  /** The same for the dates of the last `soonest()`, in which nobody is ever busy. */
  blameSoonest(target: number, cause: Cause): void {
    this.blameGoal(0, target, Infinity, cause, false);
  }

  private blameGoal(g: number, target: number, pull: number, cause: Cause, busy: boolean): void {
    const { m } = this;
    let latest = NEVER;
    for (const t of m.goals[g].tasks) {
      if (m.done[t]) {
        // Finished after the date: nothing can change that.
        if (Math.min(m.end[t], m.today) > target) return;
      } else if (!this.skipped[t] && this.finish[t] > target && (latest === NEVER || this.finish[t] > this.finish[latest])) latest = t;
    }
    // Everything that was needed has been dropped, and today is already too late.
    if (latest !== NEVER) this.blameEnd(latest, pull, cause, busy, { ends: new Set(), stays: new Set() });
  }

  /**
   * What could make t end sooner. `seen` belongs to one round: the marks in `cause` may come from another round,
   * with other dates.
   */
  private blameEnd(t: number, pull: number, cause: Cause, busy: boolean, seen: Seen): void {
    const { m } = this;
    if (seen.ends.has(t)) return;
    seen.ends.add(t);
    cause.quicker[t] = true;
    if (m.doing[t] && this.to[t] === NEVER) return;
    if (busy) {
      const inTheWay = [...this.jumped[t], ...this.makesRoomFor[t]];
      if (this.to[t] === NEVER) {
        // o stays in the way as long as it neither ends sooner nor starts later.
        for (const o of inTheWay) { this.blameEnd(o, pull, cause, busy, seen); this.blameStay(o, pull, cause, seen); }
      } else {
        for (const o of inTheWay) this.blamePlace(o, cause);
      }
    }
    const floor = this.floor(t, pull);
    if (this.ready[t] >= floor) this.blameReady(t, pull, cause, busy, seen);
    else if (floor > m.today && !m.doing[t] && this.later[t] === 0 && this.early[t] < pull) this.blameFloor(t, cause);
  }

  /** Follows the one blocker that decides when t can start. */
  private blameReady(t: number, pull: number, cause: Cause, busy: boolean, seen: Seen): void {
    const { m } = this;
    const blockers = m.links[t].flatMap((l) => (this.skipped[l.from] ? [...this.beyond(l.from)] : [l.from]));
    const tight = blockers.find((p) => this.afterDropped(p, t) === this.ready[t]);
    if (tight === undefined) return;
    const link = m.direct[t].get(tight);
    if (link) cause.link[link.id] = true;
    this.blameEnd(tight, pull, cause, busy, seen);
  }

  /** t keeps its planned day. Saving days on anything directly before it could free it. */
  private blameFloor(t: number, cause: Cause): void {
    if (cause.floors.has(t)) return;
    cause.floors.add(t);
    for (const l of this.m.links[t]) { cause.link[l.id] = true; cause.any[l.from] = true; this.blameFloor(l.from, cause); }
    for (const p of this.m.behind[t]) { cause.any[p] = true; this.blameFloor(p, cause); }
  }

  /** What could make t start later. */
  private blameStay(t: number, pull: number, cause: Cause, seen: Seen): void {
    if (seen.stays.has(t)) return;
    seen.stays.add(t);
    const { m } = this;
    if (this.to[t] !== NEVER) { this.blamePlace(t, cause); return; }
    this.effort.used += STEP_OF_BLAME;
    cause.moved[t] = true;
    if (m.doing[t]) return;
    for (const l of m.links[t]) {
      // Without p, t waits for what p was waiting for. That can only be later if p ran alongside it, or t started before p.
      if (l.keep > m.work[l.from] || m.links[l.from].some((x) => x.keep > 0)) cause.dropped[l.from] = true;
      this.blameStay(l.from, pull, cause, seen);
    }
    if (m.owner[t] < 0) return;
    for (const o of m.order) {
      if (o === t || m.owner[o] !== m.owner[t] || m.together[t][o] || this.skipped[o] || this.to[o] !== NEVER) continue;
      if (this.comesBefore(t, o)) continue;
      // Work that comes first in the plan but happens after t would push t back if it could start sooner.
      if (!this.skipped[t] && this.from[o] > this.finish[t]) this.blameEnd(o, pull, cause, true, seen);
      else this.blameStay(o, pull, cause, seen);
    }
  }

  /** Why the last `place` found no room for a handover, or why its order went round in a circle. */
  blameGap(cause: Cause): void {
    if (this.receivers.length !== 1 || this.circle) { cause.everything = true; return; }
    // The own task ends later than without the handover. That stays so until something changes either of the two.
    this.blamePlace(this.delayed, cause);
    const { to } = this;
    const handed = to.slice();
    to.fill(NEVER);
    this.blamePlace(this.delayed, cause, cause.placesWithout);
    handed.forEach((who, t) => { to[t] = who; });
  }

  get wentInACircle(): boolean { return this.circle; }

  /** Everything that decides exactly when t takes place. */
  private blamePlace(t: number, cause: Cause, places = cause.places): void {
    if (places.has(t)) return;
    places.add(t);
    const { m } = this;
    this.effort.used += STEP_OF_BLAME;
    cause.any[t] = true;
    for (const l of m.links[t]) this.blamePlace(l.from, cause, places);
    for (const p of m.behind[t]) this.blamePlace(p, cause, places);
    const handed = this.to[t] !== NEVER;
    if (m.doing[t] && !handed) return;
    const who = handed ? this.to[t] : m.owner[t];
    if (who < 0) return;
    if (handed) cause.to[who] = true;
    for (const o of m.order) {
      if ((this.to[o] !== NEVER ? this.to[o] : m.owner[o]) !== who || o === t) continue;
      if (handed || (this.to[o] === NEVER && !this.comesBefore(t, o) && !m.together[t][o])) this.blamePlace(o, cause, places);
    }
  }

  /** The earliest day p could allow t to start, if every task in `rest` that may be dropped is dropped where that helps. */
  private soonestAfter(p: number, t: number, rest: Rest): number {
    if (this.passedBy[p] === t) return this.passed[p];
    const link = this.m.direct[t].get(p);
    const dropped = this.skipped[p];
    let day = dropped ? Infinity : this.after(p, t, link !== undefined && (this.open[link.id] || rest.open[link.id]));
    if (dropped || (rest.skip[p] && !this.changed[p])) {
      let beyond = NEVER;
      for (const l of this.m.links[p]) beyond = Math.max(beyond, this.soonestAfter(l.from, t, rest));
      day = Math.min(day, beyond);
    }
    this.passedBy[p] = t;
    this.passed[p] = day;
    return day;
  }

  private quickest(t: number, who: number, earliest: number, cut: number): number {
    const cal = who < 0 ? this.m.everyone : this.m.calendar[who];
    return cal.end(cal.next(earliest), this.left(t, cut));
  }

  /** The dates placed last, in the shared shape. */
  read(): Schedule {
    const { m } = this;
    const schedule: Schedule = {};
    m.tasks.forEach((t, i) => {
      if (m.done[i]) schedule[t.id] = { start: t.start, end: t.end, owner: t.owner };
      else if (this.skipped[i]) schedule[t.id] = { start: t.start, end: t.end, owner: t.owner, skipped: true };
      else {
        const owner = this.to[i] !== NEVER ? m.people[this.to[i]] : t.owner;
        schedule[t.id] = { start: dayOf(m, this.begin[i]), end: dayOf(m, this.finish[i]), owner };
      }
    });
    return schedule;
  }
}
