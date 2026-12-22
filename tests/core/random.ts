import type { Change, Option, Plan, Slip, Task } from '../../core/types';
import { text } from './reference';

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Case { plan: Plan; slips: Slip[]; options: Option[]; yes: string[] }
export interface Size { tasks: [number, number]; people: [number, number]; options: [number, number]; span: number; tidy?: boolean; kinds?: readonly Change['kind'][]; disorder?: number }
export const SMALL: Size = { tasks: [3, 8], people: [1, 4], options: [2, 7], span: 14 };
/** Few people who take over a lot from each other, and many tasks that are planned before what they wait for. */
export const TAKEOVERS: Size = {
  tasks: [3, 7], people: [2, 3], options: [2, 6], span: 9, disorder: 0.45,
  kinds: ['handover', 'handover', 'handover', 'handover', 'skip', 'overlap', 'later', 'shorten'],
};

const TODAY = Date.UTC(2027, 0, 4) / 864e5;

/** A plausible plan with rough edges: overlapping links, weekend work, people away, tasks without an owner. */
export function randomCase(seed: number, size: Size = SMALL): Case {
  const r = seeded(seed);
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)];
  const today = TODAY + int(0, 6);
  const people = Array.from({ length: int(...size.people) }, (_, i) => `p${i}`);
  const tasks: Task[] = [];
  const count = int(...size.tasks);
  const endOf = (t: Task) => Date.parse(t.end) / 864e5;
  const weekday = (d: number) => { while ([0, 6].includes(new Date(d * 864e5).getUTCDay())) d++; return d; };
  for (let i = 0; i < count; i++) {
    const blockedBy = tasks.filter(() => r() < (size.tidy ? 2 / count : 0.35)).map((t) => t.id);
    const after = Math.max(today - 6, ...blockedBy.map((id) => endOf(tasks.find((t) => t.id === id)!) + 1));
    let s = blockedBy.length > 0 && r() < 1 - (size.disorder ?? 0.2) ? after + (r() < 0.7 ? 0 : int(1, 3)) : today - 6 + int(0, size.span);
    if (size.tidy || r() < 0.85) s = weekday(s);
    let e = s + int(0, 5);
    if (size.tidy || r() < 0.85) e = weekday(e);
    const status = e < today ? (r() < 0.8 ? 'done' : 'todo') : s <= today && r() < 0.6 ? 'doing' : 'todo';
    tasks.push({ id: `T${i}`, title: `Task ${i}`, project: 'T', owner: r() < 0.08 ? null : pick(people), status, start: text(s), end: text(e), blockedBy });
  }
  const leaves = tasks.filter((t) => !tasks.some((x) => x.blockedBy.includes(t.id)));
  const needs = [pick(leaves).id, ...(r() < 0.4 ? [pick(tasks).id] : [])];
  const reach = new Set<string>();
  const add = (id: string) => { if (!reach.has(id)) { reach.add(id); tasks.find((t) => t.id === id)!.blockedBy.forEach(add); } };
  needs.forEach(add);
  const last = Math.max(...tasks.filter((t) => reach.has(t.id)).map(endOf));
  const other = pick(tasks);
  const open = tasks.filter((t) => t.status !== 'done');
  const target = open.filter((t) => reach.has(t.id));
  const slips: Slip[] = target.length > 0 ? [{ task: pick(target).id, days: r() < 0.08 ? int(-3, 0) : int(1, 6) }] : [];
  if (open.length > 0 && r() < 0.15) slips.push({ task: pick(open).id, days: int(1, 3) });

  const options: Option[] = [];
  const n = open.length === 0 ? 0 : int(...size.options);
  for (let i = 0; i < n; i++) {
    const t = r() < 0.05 ? pick(tasks) : pick(open);
    const kind = pick(size.kinds ?? (['shorten', 'shorten', 'skip', 'handover', 'overlap', 'later'] as const));
    let change: Change;
    if (kind === 'shorten' || kind === 'later') change = { kind, task: t.id, days: int(1, 3) };
    else if (kind === 'skip') change = { kind, task: t.id };
    else if (kind === 'handover') change = { kind, task: t.id, to: pick(people) };
    else if (t.blockedBy.length > 0) change = { kind, task: t.id, before: pick(t.blockedBy) };
    else change = { kind: 'shorten', task: t.id, days: int(1, 4) };
    options.push({
      id: `o${i}`, change, ask: [...new Set([t.owner ?? pick(people), ...(r() < 0.25 ? [pick(people)] : [])])],
      hurt: int(1, 5) as Option['hurt'], loses: '', source: 'recorded', evidence: [], ...(r() < 0.3 && { money: int(0, 4) * 100 }),
    });
  }
  for (const o of options) if (r() < 0.3) o.onlyWith = [...new Set([pick(options).id, ...(r() < 0.2 ? [pick(options).id] : [])])].filter((id) => id !== o.id);
  return {
    plan: {
      id: 'plan', title: 'Plan', today: text(today), tasks, people: people.map((id) => ({ id, name: id.toUpperCase() })),
      goal: { id: 'main', title: 'Main', date: text(last + pick([0, 0, 0, 1, 2, -1])), needs, project: 'T' },
      protectedGoals: r() < 0.45 ? [{ id: 'side', title: 'Side', date: text(endOf(other) + int(0, 3)), needs: [other.id], project: 'T' }] : [],
      calendar: {
        weekend: pick([[0, 6], [0, 6], [0, 6], [5, 6], []]), holidays: r() < 0.2 ? [text(today + int(0, 14))] : [],
        away: Object.fromEntries(people.filter(() => r() < 0.3).map((p) => {
          const from = today + int(-3, 14);
          return [p, Array.from({ length: int(1, 5) }, (_, k) => text(from + k))];
        })),
      },
    },
    slips, options, yes: options.filter(() => r() < 0.2).map((o) => o.id),
  };
}
