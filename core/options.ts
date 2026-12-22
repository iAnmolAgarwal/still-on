import { nameOf, type Model } from './model';
import type { Move } from './schedule';
import type { Change, Contradiction, Option } from './types';

/** An option the search may use. `with` holds the positions of everything its conditions bring in, itself included. */
export interface Usable { option: Option; move: Move; with: number[] }

export interface Checked {
  usable: Usable[];
  /** Options that can't be used on this plan, and why, in words. */
  unusable: { option: string; why: string }[];
  contradictions: Contradiction[];
}

/** Why an option a condition may name is no longer there. */
export type Gone = Map<string, { option: Option; because: 'refused' | 'replaced' }>;

/** Can both changes be in one repair? ENGINE.md rule 16. */
export function excludeEachOther(a: Change, b: Change): boolean {
  // Nothing can start while a dropped task is running.
  if ((a.kind === 'skip' && b.kind === 'overlap' && b.before === a.task) || (b.kind === 'skip' && a.kind === 'overlap' && a.before === b.task)) return true;
  if (a.task !== b.task) return false;
  if (a.kind === 'skip' || b.kind === 'skip') return true;
  const own = (c: Change) => c.kind === 'shorten' || c.kind === 'handover';
  return (own(a) && own(b)) || (a.kind === 'later' && b.kind === 'later');
}

const days = (n: number) => `${n} working day${n === 1 ? '' : 's'}`;

/** The change in words, for sentences: "KET-8 takes 2 working days less". */
export function sayChange(change: Change, name: (person: string) => string = (p) => p): string {
  switch (change.kind) {
    case 'shorten': return `${change.task} takes ${days(change.days)} less`;
    case 'skip': return `${change.task} is dropped`;
    case 'handover': return `${change.task} goes to ${name(change.to)}`;
    case 'overlap': return `${change.task} starts while ${change.before} is still running`;
    case 'later': return `${change.task} moves ${days(change.days)} later`;
  }
}

const wholeDays = (n: number) => Number.isInteger(n) && n >= 1;

function toMove(m: Model, o: Option): Move | string {
  const c = o.change;
  const task = m.index.get(c.task);
  if (task === undefined) return `${c.task} is not in the plan.`;
  if (m.done[task]) return `${c.task} is already done.`;
  if (o.ask.length === 0) return 'Nobody is named who could say yes.';
  if (!(o.hurt >= 1 && o.hurt <= 5)) return 'It does not say how much it hurts, from 1 to 5.';
  if (o.money !== undefined && !Number.isFinite(o.money)) return 'The amount of money is not a number.';
  switch (c.kind) {
    case 'skip': return { kind: 'skip', task };
    case 'shorten': return wholeDays(c.days) ? { kind: 'shorten', task, days: c.days } : 'The number of days has to be 1 or more.';
    case 'later':
      if (m.doing[task]) return `${c.task} has already started.`;
      return wholeDays(c.days) ? { kind: 'later', task, days: c.days } : 'The number of days has to be 1 or more.';
    case 'handover': {
      const to = m.person.get(c.to);
      if (to === undefined) return `${c.to} is not in the plan.`;
      return to === m.owner[task] ? `${nameOf(m, c.to)} already does ${c.task}.` : { kind: 'handover', task, to };
    }
    case 'overlap': {
      const before = m.index.get(c.before);
      const link = m.links[task].find((l) => l.from === before);
      if (before === undefined || !link) return `${c.task} is not waiting for ${c.before}.`;
      return { kind: 'overlap', task, before, link: link.id };
    }
  }
}

/** Sorts out which options can be used, follows their conditions, and names conditions that can't hold. */
export function checkOptions(m: Model, options: readonly Option[], agreed: ReadonlySet<string> = new Set(), gone: Gone = new Map()): Checked {
  const name = (p: string) => nameOf(m, p);
  const say = (o: Option) => `"${o.how || sayChange(o.change, name)}"`;
  const byId = new Map<string, Option>();
  const moves = new Map<string, Move>();
  const why = new Map<string, string>();
  const unusable: Checked['unusable'] = [];
  for (const o of options) {
    if (byId.has(o.id)) { unusable.push({ option: o.id, why: 'Another option has the same id.' }); continue; }
    byId.set(o.id, o);
    const move = toMove(m, o);
    if (typeof move === 'string') why.set(o.id, move);
    else moves.set(o.id, move);
  }

  const contradictions: Contradiction[] = [];
  // A missing condition takes everything that relies on it out, one step at a time.
  const queue = [...byId.values()];
  for (let changed = true; changed;) {
    changed = false;
    for (const o of queue) {
      if (why.has(o.id)) continue;
      const missing = (o.onlyWith ?? []).find((id) => !byId.has(id) || why.has(id));
      if (missing === undefined) continue;
      changed = true;
      const target = byId.get(missing);
      const lost = gone.get(missing);
      const reason = target ? `${say(target)}, which is not possible: ${why.get(missing)}`
        : !lost ? `"${missing}", which is not among the options.`
        : lost.because === 'refused' ? `${say(lost.option)}, which was refused.`
        : `${say(lost.option)}, and something else was offered instead.`;
      const text = `${say(o)} only holds together with ${reason}`;
      why.set(o.id, text);
      contradictions.push({ options: target || lost ? [o.id, missing] : [o.id], because: 'gone', detail: text });
    }
  }

  const alive = queue.filter((o) => !why.has(o.id));
  const chains = new Map(alive.map((o) => [o.id, chain(o, byId)]));
  const clashes: Contradiction[] = [];
  const clashOf = (x: Option, y: Option) => {
    let best: string[] | null = null;
    let pair: [Option, Option] | null = null;
    for (const [p, pathP] of chains.get(x.id)!) {
      for (const [q, pathQ] of chains.get(y.id)!) {
        const a = byId.get(p)!;
        const b = byId.get(q)!;
        if (p === q || !excludeEachOther(a.change, b.change)) continue;
        const set = [...new Set([...pathP, ...pathQ])];
        if (!best || set.length < best.length) { best = set; pair = [a, b]; }
      }
    }
    return best && pair ? { set: best, pair } : null;
  };
  const report = (x: Option, y: Option) => {
    const found = clashOf(x, y);
    if (!found) return false;
    const [a, b] = found.pair;
    const only = (o: Option, needs: Option) => (o === needs ? say(o) : `${say(o)}, which only holds if ${say(needs)},`);
    const detail = x === y
      ? `${say(x)} can't hold, because it would need both ${say(a)} and ${say(b)}.`
      : `${only(x, a)} and ${only(y, b)} can't both hold.`.replace(/,, /g, ', ');
    clashes.push({ options: found.set, because: 'clash', detail });
    return true;
  };
  for (const x of alive) if (report(x, x)) why.set(x.id, 'Its own conditions contradict each other.');
  // Two promises that are fine alone but not together. Plain alternatives nobody has promised are not a contradiction.
  const promises = alive.filter((o) => !why.has(o.id) && ((o.onlyWith?.length ?? 0) > 0 || agreed.has(o.id)));
  promises.forEach((x, i) => {
    for (const y of promises.slice(i + 1)) if (!excludeEachOther(x.change, y.change)) report(x, y);
  });
  clashes.sort((a, b) => a.options.length - b.options.length);
  for (const c of clashes) {
    const smaller = contradictions.some((d) => d.because === 'clash' && d.options.every((id) => c.options.includes(id)));
    if (!smaller) contradictions.push(c);
  }
  contradictions.sort((a, b) => a.options.length - b.options.length);

  const kept = alive.filter((o) => !why.has(o.id));
  const position = new Map(kept.map((o, i) => [o.id, i]));
  for (const [option, reason] of why) unusable.push({ option, why: reason });
  return {
    usable: kept.map((o) => ({
      option: o, move: moves.get(o.id)!,
      with: [...chains.get(o.id)!.keys()].map((id) => position.get(id)!).sort((a, b) => a - b),
    })),
    unusable, contradictions,
  };
}

/** Everything an option's conditions bring in, each with the shortest path that leads there. */
function chain(o: Option, byId: Map<string, Option>): Map<string, string[]> {
  const found = new Map<string, string[]>([[o.id, [o.id]]]);
  for (const [id, path] of found) {
    for (const next of byId.get(id)!.onlyWith ?? []) if (!found.has(next)) found.set(next, [...path, next]);
  }
  return found;
}

/** The usable options that pass `keep`, without those whose conditions need one that does not. */
export function narrow(usable: readonly Usable[], keep: (u: Usable) => boolean): Usable[] {
  const stays = usable.map((u) => u.with.every((i) => keep(usable[i])));
  const position: number[] = [];
  let next = 0;
  for (const s of stays) position.push(s ? next++ : -1);
  return usable.filter((_, i) => stays[i]).map((u) => ({ ...u, with: u.with.map((i) => position[i]) }));
}
