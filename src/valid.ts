/** Checks everything that comes in through a call. Behind this, types are trusted. */
import { dayNumber } from '../core/calendar';
import type { Answer, Change, Day, Option, Plan, Slip } from '../core/types';
import type { Caller } from './ports';
import { stop } from './trouble';
import { clean } from './words';

const bad = (text: string) => stop('bad-input', text);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function textIn(value: unknown, what: string, most = 200): string {
  const text = clean(value, most);
  if (typeof value !== 'string' || !text) throw bad(`Please fill in ${what}.`);
  return text;
}
export function dayFrom(value: unknown, what: string): Day {
  if (dayNumber(value) === null) throw bad(`${what} has to be a real date like 2027-01-14.`);
  return value as Day;
}
const wholeDays = (value: unknown, what: string) => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 250) throw bad(`${what} has to be a whole number of working days, from 1 to 250.`);
  return value;
};
export function slipIn(value: unknown, plan: Plan): Slip {
  if (!isObject(value)) throw bad('Say which task is late and by how many working days.');
  const task = plan.tasks.find((t) => t.id === value.task);
  if (!task) throw bad('That task isn\'t in your plan, or it has no dates.');
  if (task.status === 'done') throw bad(`${task.id} is already done, so it can't be late.`);
  if (value.days === 0) return { task: task.id, days: 0 };
  return { task: task.id, days: wholeDays(value.days, 'The delay'), ...(value.reason ? { reason: clean(value.reason) } : {}) };
}
export function changeIn(value: unknown, plan: Plan): Change {
  if (!isObject(value)) throw bad('Say what could change.');
  const find = (id: unknown) => plan.tasks.find((t) => t.id === id);
  const task = find(value.task);
  if (!task) throw bad('That task isn\'t in your plan, or it has no dates.');
  switch (value.kind) {
    case 'shorten': case 'later': return { kind: value.kind, task: task.id, days: wholeDays(value.days, 'The number of days') };
    case 'skip': return { kind: 'skip', task: task.id };
    case 'handover': {
      const to = plan.people.find((p) => p.id === value.to);
      if (!to) throw bad('Choose somebody who already has a task in your plan.');
      if (to.id === task.owner) throw bad(`${to.name} already has this task.`);
      return { kind: 'handover', task: task.id, to: to.id };
    }
    case 'overlap': {
      if (!task.blockedBy.includes(String(value.before))) throw bad(`${task.id} isn't waiting for that task.`);
      return { kind: 'overlap', task: task.id, before: String(value.before) };
    }
    default: throw bad("Still On doesn't know that kind of change.");
  }
}
/** Everybody who carries the change has to be asked, whoever wrote it down. `otherwise` is for a task nobody owns. */
export function whoToAsk(change: Change, plan: Plan, otherwise: string[]): string[] {
  const owner = (id: string) => plan.tasks.find((t) => t.id === id)?.owner;
  const people = [owner(change.task), change.kind === 'handover' ? change.to : null, change.kind === 'overlap' ? owner(change.before) : null].filter((p): p is string => !!p);
  return people.length ? [...new Set(people)] : otherwise;
}
export function optionIn(value: unknown, plan: Plan, writer: string): Omit<Option, 'id' | 'source'> {
  if (!isObject(value)) throw bad('Say what could change.');
  const change = changeIn(value.change, plan);
  if (![1, 2, 3, 4, 5].includes(value.hurt as number)) throw bad('Say how much it hurts, from 1 (barely) to 5 (badly).');
  if (value.money !== undefined && (typeof value.money !== 'number' || !Number.isFinite(value.money) || value.money < 0)) throw bad('The cost has to be a number.');
  return { change, ask: whoToAsk(change, plan, [writer]), hurt: value.hurt as Option['hurt'], loses: clean(value.loses), ...(value.money === undefined ? {} : { money: value.money as number }), ...(clean(value.how) ? { how: clean(value.how) } : {}), evidence: [] };
}

/**
 * Who may answer: the person who is asked, signed in themselves. In the sample, whoever may edit the project
 * can play the made-up people, and only those. `options` are the ones people were asked about, `conditions` and
 * `plan` what this person can see.
 */
export function answerIn(value: unknown, options: Option[], conditions: Option[], plan: Plan, caller: Caller, plays: boolean): Answer {
  if (!isObject(value)) throw bad('Say yes, no, or what you can offer instead.');
  const option = options.find((o) => o.id === value.option);
  if (!option) throw bad('Nobody is asking you that any more. Reload to see the current question.');
  const person = String(value.person ?? '');
  if (!option.ask.includes(person)) throw stop('not-allowed', "Only the people who are asked can answer this question.");
  if (person.startsWith('demo:') ? !plays : person !== caller.person) throw stop('not-allowed', 'You can only answer for yourself.');
  const base = { option: option.id, person, at: caller.world.now().toISOString() };
  if (value.verdict === 'yes') return { ...base, verdict: 'yes' };
  if (value.verdict === 'no') return { ...base, verdict: 'no', reason: textIn(value.reason, 'a reason, so others know what stands in the way') };
  if (value.verdict !== 'counter') throw bad('Say yes, no, or what you can offer instead.');
  const offer = isObject(value.offer) ? value.offer : {};
  const onlyWith = Array.isArray(offer.onlyWith) ? offer.onlyWith.map(String) : [];
  if (onlyWith.some((id) => !conditions.some((o) => o.id === id) || id === option.id)) throw bad('Your condition has to be one of the other changes in this plan.');
  const wanted = optionIn(offer, plan, person);
  return {
    ...base, verdict: 'counter', ...(value.reason ? { reason: clean(value.reason) } : {}),
    offer: { ...wanted, ask: [...new Set([person, ...wanted.ask])], id: `offer-${caller.world.id()}`, source: 'counter', ...(onlyWith.length ? { onlyWith } : {}) },
  };
}
