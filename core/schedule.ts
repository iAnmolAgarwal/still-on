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
  private readonly position: number[];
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
    this.position = zeros();
    m.order.forEach((t, p) => { this.position[t] = p; });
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
    for (const t of m.order) {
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

  /**
   * Places every open task. `pull` is how many days freed tasks may start early.
   * False if a handover has no gap at all, because the new owner's own work depends on it.
   */
  place(pull: number): boolean {
    this.notBefore.fill(0);
    for (const x of this.makesRoomFor) x.length = 0;
    // Each round moves one handed-over task behind one more of the new owner's tasks, so this ends.
    for (let round = this.m.order.length * 4 + 8; round > 0; round--) {
      const result = this.tryPlace(pull);
      if (result !== 'again') return result === 'placed';
    }
    return false;
  }

  private tryPlace(pull: number): 'placed' | 'again' | 'no-gap' {
    const { m, begin, finish, waited, jobs } = this;
    this.effort.used += m.order.length;
    for (const j of jobs) j.length = 0;
    for (const t of m.order) {
      let ready = NEVER;
      for (const l of m.links[t]) ready = Math.max(ready, this.after(l.from, l.keep, this.open[l.id]));
      this.ready[t] = ready;
      waited[t] = this.makesRoomFor[t].at(-1) ?? NEVER;
      this.jumped[t].length = 0;
      if (this.skipped[t]) continue;

      const handed = this.to[t] !== NEVER;
      const who = handed ? this.to[t] : m.owner[t];
      const cal: WorkDays = who < 0 ? m.everyone : m.calendar[who];
      const days = this.left(t, this.cut[t]);
      const earliest = Math.max(this.floor(t, pull), ready, this.notBefore[t]);

      if (m.fixed[t] && !handed && earliest <= m.start[t]) {
        begin[t] = m.start[t]; finish[t] = m.end[t];
        continue;
      }
      let s = cal.next(earliest);
      let e = cal.end(s, days);
      if (m.doing[t] && !handed) {
        begin[t] = m.start[t]; finish[t] = e;
        if (who >= 0) jobs[who].push(t);
        this.from[t] = m.start[t];
        continue;
      }
      if (who >= 0) {
        const busy = jobs[who];
        for (let i = 0; i < busy.length; i++) {
          const o = busy[i];
          const taken = this.to[o] !== NEVER;
          if (!handed && (taken || m.together[t][o])) continue;
          if (s <= finish[o] && this.from[o] <= e) {
            s = cal.next(finish[o] + 1); e = cal.end(s, days);
            waited[t] = o;
            this.jumped[t].push(o);
            i = -1;
          }
        }
        if (!handed) {
          for (const o of busy) {
            if (this.to[o] !== NEVER && s <= finish[o] && this.from[o] <= e) {
              if (this.waitsFor(t, o)) return 'no-gap';
              this.notBefore[o] = e + 1;
              this.makesRoomFor[o].push(t);
              return 'again';
            }
          }
        }
        busy.push(t);
      }
      this.from[t] = s;
      begin[t] = m.doing[t] ? Math.min(m.start[t], s) : s;
      finish[t] = e;
    }
    return 'placed';
  }

  /** The first day a task may start as far as blocker p is concerned. */
  private after(p: number, keep: number, open: boolean): number {
    const { m } = this;
    if (this.skipped[p]) return this.ready[p] === NEVER ? NEVER : m.everyone.shift(this.ready[p], -Math.max(0, keep - m.work[p]));
    const end = this.finish[p] + 1;
    const normal = keep === 0 ? end : m.everyone.shift(end, -keep);
    if (!open) return normal;
    return m.doing[p] ? NEVER : Math.min(normal, this.begin[p]);
  }

  private waitsFor(t: number, o: number, seen = new Set<number>()): boolean {
    if (seen.has(t)) return false;
    seen.add(t);
    return this.m.links[t].some((l) => l.from === o || this.waitsFor(l.from, o, seen));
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
    const { m, begin, finish, ready } = this;
    this.effort.used += m.order.length;
    if (rest !== this.none) this.free(rest);
    for (const t of m.order) {
      let r = NEVER;
      for (const l of m.links[t]) {
        const p = l.from;
        const maybeSkipped = !this.changed[p] && rest.skip[p];
        let day = this.after(p, l.keep, this.open[l.id] || rest.open[l.id]);
        if (maybeSkipped) {
          day = Math.min(day, ready[p] === NEVER ? NEVER : m.everyone.shift(ready[p], -Math.max(0, l.keep - m.work[p])));
        }
        r = Math.max(r, day);
      }
      ready[t] = r;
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
      if (this.to[t] === NEVER) {
        // o stays in the way as long as it neither ends sooner nor starts later.
        for (const o of this.jumped[t]) { this.blameEnd(o, pull, cause, busy, seen); this.blameStay(o, pull, cause, seen); }
      } else {
        for (const o of this.jumped[t]) this.blamePlace(o, cause);
        for (const o of this.makesRoomFor[t]) this.blamePlace(o, cause);
      }
    }
    const floor = this.floor(t, pull);
    if (this.ready[t] >= floor) this.blameReady(t, pull, cause, busy, seen);
    else if (floor > m.today && !m.doing[t] && this.later[t] === 0 && this.early[t] < pull) this.blameFloor(t, cause);
  }

  /** Follows the one blocker that decides when t can start. */
  private blameReady(t: number, pull: number, cause: Cause, busy: boolean, seen: Seen): void {
    const tight = this.m.links[t].find((l) => this.after(l.from, l.keep, this.open[l.id]) === this.ready[t]);
    if (!tight) return;
    cause.link[tight.id] = true;
    if (this.skipped[tight.from]) this.blameReady(tight.from, pull, cause, busy, seen);
    else this.blameEnd(tight.from, pull, cause, busy, seen);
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
      if (l.keep > 0) cause.dropped[l.from] = true;
      this.blameStay(l.from, pull, cause, seen);
    }
    if (m.owner[t] < 0) return;
    for (const o of m.order) {
      if (o === t) break;
      if (m.owner[o] !== m.owner[t] || m.together[t][o] || this.skipped[o] || this.to[o] !== NEVER) continue;
      // Work that comes first in the plan but happens after t would push t back if it could start sooner.
      if (!this.skipped[t] && this.from[o] > this.finish[t]) this.blameEnd(o, pull, cause, true, seen);
      else this.blameStay(o, pull, cause, seen);
    }
  }

  /** Everything that decides exactly when t takes place. */
  private blamePlace(t: number, cause: Cause): void {
    if (cause.places.has(t)) return;
    cause.places.add(t);
    const { m } = this;
    this.effort.used += STEP_OF_BLAME;
    cause.any[t] = true;
    for (const l of m.links[t]) this.blamePlace(l.from, cause);
    for (const p of m.behind[t]) this.blamePlace(p, cause);
    const handed = this.to[t] !== NEVER;
    if (m.doing[t] && !handed) return;
    const who = handed ? this.to[t] : m.owner[t];
    if (who < 0) return;
    if (handed) cause.to[who] = true;
    for (const o of m.order) {
      if ((this.to[o] !== NEVER ? this.to[o] : m.owner[o]) !== who || o === t) continue;
      if (handed || (this.to[o] === NEVER && this.position[o] < this.position[t] && !m.together[t][o])) this.blamePlace(o, cause);
    }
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
