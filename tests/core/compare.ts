import { expect } from 'vitest';
import { repair, type Answer, type Option, type Repair } from '../../core/index';
import { Reference, sensible, text } from './reference';
import type { Case } from './random';

type Judged = { set: Option[]; ids: string; hurt: number; people: number; money: number; count: number; works: boolean; finish: number };
const CHEAPEST = ['hurt', 'people', 'money', 'count', 'ids'] as const;
const FEWEST = ['people', 'hurt', 'money', 'count', 'ids'] as const;

function first<K extends keyof Judged>(list: Judged[], keys: readonly K[]): Judged | undefined {
  return [...list].sort((a, b) => { for (const k of keys) { if (a[k] < b[k]) return -1; if (a[k] > b[k]) return 1; } return 0; })[0];
}
const idOf = (set: Option[]) => set.map((o) => o.id).sort().join('+');

/** Solves one random plan twice, once with the engine and once by trying everything, and expects the same result. */
export function compare(c: Case): string {
  const answers = c.options.filter((o) => c.yes.includes(o.id)).map((o): Answer => ({ option: o.id, person: o.ask[0], verdict: 'yes', at: '2027-01-01T00:00:00Z' }));
  const got = repair({ ...c, answers });
  const ref = new Reference(c.plan, c.slips);
  const date = ref.goals[0].date;
  const before = ref.goalEnd(ref.dates([], 0)!, []);
  if (before <= date) {
    expect(got).toMatchObject({ kind: 'on-track', finish: text(before) });
    return got.kind;
  }
  if (got.kind === 'on-track') throw new Error('The engine says on track, but the date is missed.');
  expect(got.without.finish).toBe(text(before));

  const options = sensible(c.plan, c.options);
  const all = Reference.combos(options).map((set): Judged => ({
    set, ids: idOf(set), count: set.length,
    hurt: set.reduce((n, o) => n + o.hurt, 0), money: set.reduce((n, o) => n + (o.money ?? 0), 0),
    people: new Set(set.flatMap((o) => o.ask.filter((p) => !(c.yes.includes(o.id) && p === o.ask[0])))).size,
    ...ref.outcome(set),
  }));
  const byId = new Map(all.map((j) => [j.ids, j]));
  expect(got.proof.possible).toBe(all.length);
  expect(got.proof.checked).toBeLessThanOrEqual(all.length);

  const working = all.filter((j) => j.works);
  const best = working.length > 0 ? first(working, CHEAPEST)! : first(all, ['finish', ...CHEAPEST])!;
  if (working.length > 0) {
    if (got.kind !== 'plans') throw new Error(`The engine says impossible, but ${best.ids} works.`);
    const style = (s: Repair['styles'][number]) => got.repairs.find((r) => r.styles.includes(s))?.id;
    expect(style('cheapest')).toBe(best.ids);
    expect(style('fewest-people')).toBe(first(working, FEWEST)!.ids);
    expect(style('nothing-dropped')).toBe(first(working.filter((j) => j.set.every((o) => o.change.kind !== 'skip')), CHEAPEST)?.ids);
    for (const r of got.repairs) {
      const set = byId.get(r.id)!.set;
      expect(r).toMatchObject({ hurt: byId.get(r.id)!.hurt, money: byId.get(r.id)!.money });
      for (const o of set) expect(ref.outcome(withoutOne(set, o)).works, `${r.id} without ${o.id}`).toBe(false);
      sameDates(r, ref, set);
      keepsTheRules(c, r, set);
    }
  } else {
    if (got.kind !== 'impossible') throw new Error(`The engine offers ${got.repairs[0].id}, but nothing works.`);
    expect(got.earliest).toBe(text(best.finish));
    expect(got.best?.id ?? '').toBe(best.ids);
    if (got.best) { sameDates(got.best, ref, best.set); keepsTheRules(c, got.best, best.set); }
  }
  for (const n of got.proof.needed) expect(n.daysLateWithout > 0 || n.hurtsGoal !== undefined).toBe(true);
  for (const n of got.proof.nearMisses) {
    const miss = byId.get([...n.options].sort().join('+'))!;
    expect(miss.works).toBe(false);
    if (got.kind === 'plans') expect(first([miss, best], CHEAPEST)).toBe(miss);
  }
  return got.kind;
}

/** Taking an option out also takes out what was only agreed on condition of it. */
function withoutOne(set: Option[], out: Option): Option[] {
  let left = set.filter((o) => o !== out);
  for (let n = -1; n !== left.length;) {
    n = left.length;
    left = left.filter((o) => (o.onlyWith ?? []).every((id) => left.some((x) => x.id === id)));
  }
  return left;
}

/** Read off the finished dates, without knowing how either side got to them. */
function keepsTheRules({ plan }: Case, r: Repair, set: Option[]): void {
  const at = r.schedule;
  const open = plan.tasks.filter((t) => t.status !== 'done' && !at[t.id].skipped);
  const works = (d: string) => !plan.calendar.weekend.includes(new Date(d).getUTCDay()) && !plan.calendar.holidays.includes(d);
  // Running work keeps its start when it is handed over, so of the new owner's days only the last one is sure.
  const takenOver = new Set(open.filter((t) => t.status === 'doing' && at[t.id].owner !== t.owner).map((t) => t.id));
  const from = (id: string) => (takenOver.has(id) ? at[id].end : at[id].start < plan.today ? plan.today : at[id].start);
  for (const a of open) {
    expect(at[a.id].end >= plan.today, `${a.id} ends in the past`).toBe(true);
    if (a.status === 'doing') expect(at[a.id].start).toBe(a.start);
    else expect(at[a.id].start >= plan.today, `${a.id} starts in the past`).toBe(true);
    for (const b of open) {
      const sameHands = a !== b && at[a.id].owner !== null && at[a.id].owner === at[b.id].owner;
      const plannedTogether = a.owner === b.owner && a.start <= b.end && b.start <= a.end;
      const bothRunning = a.status === 'doing' && b.status === 'doing' && a.owner === b.owner;
      const onDaysOff = [a, b].some((t) => at[t.id].start === t.start && !works(t.start) && !works(t.end));
      if (sameHands && !plannedTogether && !bothRunning && !onDaysOff) {
        expect(from(a.id) > at[b.id].end || from(b.id) > at[a.id].end, `${a.id} and ${b.id} at once in ${r.id}`).toBe(true);
      }
      const opened = set.some(({ change: x }) => x.kind === 'overlap' && x.task === a.id && x.before === b.id);
      if (a.status === 'todo' && a.blockedBy.includes(b.id) && a.start > b.end) {
        expect(opened ? at[a.id].start >= at[b.id].start : at[a.id].start > at[b.id].end, `${a.id} too early after ${b.id} in ${r.id}`).toBe(true);
      }
    }
  }
}

function sameDates(r: Repair, ref: Reference, set: Option[]): void {
  const { dates } = ref.outcome(set);
  for (const [id, slot] of Object.entries(r.schedule)) {
    const d = dates!.get(id);
    if (d) expect([id, slot.start, slot.end]).toEqual([id, text(d.s), text(d.e)]);
  }
}

/** The questions that come with an answer, checked by trying every task and every number of days. */
export function compareQuestions(c: Case): number {
  const got = repair(c);
  if (got.kind === 'on-track' || got.questionsCut) return 0;
  const ref = new Reference(c.plan, c.slips);
  const options = sensible(c.plan, c.options);
  const cheapestWith = (task: string, days: number): number => {
    const extra: Option = { id: '?', change: { kind: 'shorten', task, days }, ask: ['?'], hurt: 1, loses: '', source: 'evidence', evidence: [] };
    const sets = Reference.combos([...options, extra]).filter((s) => s.includes(extra)).filter((s) => ref.outcome(s).works);
    return Math.min(...sets.map((s) => s.reduce((n, o) => n + (o === extra ? 0 : o.hurt), 0)));
  };
  const open = c.plan.tasks.filter((t) => t.status !== 'done');
  if (got.kind === 'impossible') {
    const fewest = got.wouldHelp[0]?.needDays ?? 5;
    for (const h of got.wouldHelp) expect(cheapestWith(h.task, h.needDays)).toBeLessThan(Infinity);
    for (const t of open) for (let n = 1; n < fewest; n++) if (ref.canLose(t.id, n)) expect(cheapestWith(t.id, n), `${t.id} ${n} days shorter`).toBe(Infinity);
    return got.wouldHelp.length;
  }
  const hurt = got.repairs[0].hurt;
  for (const h of got.worthAsking ?? []) {
    expect(cheapestWith(h.task, h.needDays)).toBe(h.hurtThen);
    expect(h.hurtThen).toBeLessThan(hurt);
    for (let n = 1; n < h.needDays; n++) expect(cheapestWith(h.task, n)).toBeGreaterThanOrEqual(hurt);
  }
  return got.worthAsking?.length ?? 0;
}
