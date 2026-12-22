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

/** What the options from a given position on could still do, if all were used at once. */
export interface Rest { cut: number[]; skip: boolean[]; to: number[][]; open: boolean[]; own: boolean[] }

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
  private readonly makesRoomFor: number[];
  private readonly roomEarly: number[];
  private readonly none: Rest;
  private readonly jobs: number[][];

  constructor(readonly m: Model) {
    const n = m.tasks.length;
    const zeros = () => new Array<number>(n).fill(0);
    this.begin = zeros(); this.finish = zeros(); this.waited = zeros(); this.to = zeros().fill(NEVER);
    this.early = zeros(); this.cut = zeros(); this.later = zeros(); this.from = zeros(); this.ready = zeros();
    this.notBefore = zeros(); this.makesRoomFor = zeros();
    this.skipped = new Array<boolean>(n).fill(false);
    this.changed = new Array<boolean>(n).fill(false);
    this.open = new Array<boolean>(m.linkCount).fill(false);
    this.none = this.rests([])[0];
    this.jobs = m.people.map(() => []);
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

  /** For every position i, what moves[i..] could do together. */
  rests(moves: readonly (Move | null)[]): Rest[] {
    const n = this.m.tasks.length;
    let rest: Rest = {
      cut: new Array<number>(n).fill(0), skip: new Array<boolean>(n).fill(false), to: this.m.tasks.map(() => []),
      open: new Array<boolean>(this.m.linkCount).fill(false), own: new Array<boolean>(n).fill(false),
    };
    const all = [rest];
    for (let i = moves.length - 1; i >= 0; i--) {
      const v = moves[i];
      rest = { cut: rest.cut.slice(), skip: rest.skip.slice(), to: rest.to.map((x) => x.slice()), open: rest.open.slice(), own: rest.own.slice() };
      switch (v?.kind) {
        case 'shorten': rest.cut[v.task] = Math.max(rest.cut[v.task], v.days); break;
        case 'skip': rest.skip[v.task] = true; rest.own[v.task] = true; break;
        case 'handover': rest.to[v.task].push(v.to); rest.own[v.task] = true; break;
        case 'overlap': rest.open[v.link] = true; break;
        case 'later': rest.own[v.task] = true; break;
      }
      all.push(rest);
    }
    return all.reverse();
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
    this.notBefore.fill(0); this.makesRoomFor.fill(NEVER);
    // Each round moves one handed-over task behind one more of the new owner's tasks, so this ends.
    for (let round = this.m.order.length * 4 + 8; round > 0; round--) {
      const result = this.tryPlace(pull);
      if (result !== 'again') return result === 'placed';
    }
    return false;
  }

  private tryPlace(pull: number): 'placed' | 'again' | 'no-gap' {
    const { m, begin, finish, waited, jobs } = this;
    for (const j of jobs) j.length = 0;
    for (const t of m.order) {
      let ready = NEVER;
      for (const l of m.links[t]) ready = Math.max(ready, this.after(l.from, l.keep, this.open[l.id]));
      this.ready[t] = ready;
      waited[t] = this.makesRoomFor[t];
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
            i = -1;
          }
        }
        if (!handed) {
          for (const o of busy) {
            if (this.to[o] !== NEVER && s <= finish[o] && this.from[o] <= e) {
              if (this.waitsFor(t, o)) return 'no-gap';
              this.notBefore[o] = e + 1;
              this.makesRoomFor[o] = t;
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
