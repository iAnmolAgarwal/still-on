/** Turns a plan into the row of day blocks: who wins back how many days, and how they feel about it. */
import { applyAnswers, scheduleFor, type Answer, type Option, type PersonId, type Plan, type Slip } from './core';

export type Mood = 'asleep' | 'asked' | 'if' | 'yes' | 'no';
export interface Asked { option: Option; people: { id: PersonId; yes: boolean }[]; mood: Mood; needs: Asked[] }
/** `asks` has more than one entry when only all of them together win these days back. */
export interface Block { days: number; asks: Asked[]; /** The plan has moved on, so nobody can say any more how many days this won. */ unsure?: boolean }

export interface Wanted { plan: Plan; slips: Slip[]; chosen: string[]; options: Option[]; answers: Answer[]; asking: boolean }

/** The options as they stand after all answers: refused ones are out, offers are in. */
export const standing = (options: Option[], answers: Answer[]) => applyAnswers(options, answers);

export function blocksFor({ plan, slips, chosen, options, answers, asking }: Wanted): Block[] {
  const now = standing(options, answers);
  const known = new Map([...options, ...now.options].map((o) => [o.id, o]));
  const inPlan = chosen.map((id) => known.get(id)).filter((o): o is Option => !!o);
  const named = new Set(inPlan.flatMap((o) => o.onlyWith ?? []));

  const ask = (option: Option, trail: string[] = []): Asked => {
    const yes = now.yes.get(option.id) ?? new Set<PersonId>();
    const people = option.ask.map((id) => ({ id, yes: yes.has(id) }));
    const needs = (option.onlyWith ?? []).filter((id) => !trail.includes(id)).map((id) => known.get(id)).filter((o): o is Option => !!o).map((o) => ask(o, [...trail, option.id]));
    const agreed = people.every((p) => p.yes);
    const mood: Mood = agreed ? (needs.every((n) => n.mood === 'yes') ? 'yes' : 'if') : asking ? 'asked' : 'asleep';
    return { option, people, mood, needs };
  };
  const late = (some: Option[]) => scheduleFor(plan, slips, some).daysLate;

  try {
    if (inPlan.some((o) => !plan.tasks.some((t) => t.id === o.change.task))) throw new Error('A task has left the plan.');
    const blocks: Block[] = [];
    const total = late([]);
    let left = total;
    const on: Option[] = [];
    let together: Option[] = [];
    for (const option of conditionsFirst(inPlan)) {
      let after: number;
      try { after = late([...on, ...together, option]); } catch { together.push(option); continue; }
      if (after < left) {
        blocks.push({ days: left - after, asks: [...together, option].map((o) => ask(o)) });
        on.push(...together, option);
        together = [];
        left = after;
      } else if (named.has(option.id)) on.push(option);
      else together.push(option);
    }
    if (together.length) {
      const last = blocks[blocks.length - 1];
      if (last) last.asks.push(...together.map((o) => ask(o)));
      else blocks.push({ days: Math.max(1, total - left), asks: together.map((o) => ask(o)) });
    }
    return blocks;
  } catch {
    // The plan has moved on since (for example after saving), so the days can't be worked out again. The answers still can.
    return inPlan.filter((o) => !named.has(o.id)).map((o) => ({ days: 1, asks: [ask(o)], unsure: true }));
  }
}

function conditionsFirst(options: Option[]): Option[] {
  const out: Option[] = [];
  const visit = (o: Option, trail: string[]) => {
    if (out.includes(o) || trail.includes(o.id)) return;
    for (const id of o.onlyWith ?? []) { const need = options.find((x) => x.id === id); if (need) visit(need, [...trail, o.id]); }
    out.push(o);
  };
  options.forEach((o) => visit(o, []));
  return out;
}

export const total = (blocks: Block[]) => blocks.reduce((n, b) => n + b.days, 0);
export const won = (blocks: Block[]) => total(blocks.filter((b) => b.asks.every((a) => a.mood === 'yes')));
