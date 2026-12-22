/** Every sentence Still On writes into Jira or a log, and the document format Jira wants them in. */
import type { Change, Option, Person, PersonId, Plan, TaskId } from '../core/types';
import type { TaskEdit } from './records';

/** Text people typed can hold line breaks or invisible characters. One line, bounded, nothing hidden. */
export function clean(text: unknown, most = 200): string {
  const line = String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

export const daysText = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;

export interface Names { /** With its key. */ task(id: TaskId): string; title(id: TaskId): string; person(id: PersonId | null): string }
export function namesFrom(plan: Pick<Plan, 'tasks' | 'people'>): Names {
  const tasks = new Map(plan.tasks.map((t) => [t.id, clean(t.title, 80)]));
  const people = new Map(plan.people.map((p: Person) => [p.id, clean(p.name, 60)]));
  return {
    // An empty id stands for a task that was taken out because the person can't see it.
    task: (id) => (tasks.has(id) ? `${id} "${tasks.get(id)}"` : id || "a task this person can't see"),
    title: (id) => (tasks.has(id) ? `"${tasks.get(id)}"` : 'this task'),
    person: (id) => (id ? people.get(id) ?? 'someone' : 'nobody'),
  };
}

/** What a change does, as a statement: "KET-4 "Print brochures" takes 2 working days less". */
export function changeText(change: Change, names: Names): string {
  const task = names.task(change.task);
  switch (change.kind) {
    case 'shorten': return `${task} takes ${daysText(change.days)} less`;
    case 'skip': return `${task} is skipped`;
    case 'handover': return `${names.person(change.to)} takes over ${task}`;
    case 'overlap': return `${task} starts while ${names.task(change.before)} is still running`;
    case 'later': return `${task} is done ${daysText(change.days)} later`;
  }
}

/** The change with the owner's own words for how it would be done. */
export const optionText = (option: Option, names: Names) => (option.how ? `${changeText(option.change, names)} ("${clean(option.how)}")` : changeText(option.change, names));

/** "15 January 2027". Comments are read by people, so dates look the way people write them. */
export const longDay = (day: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
/** "Monday 22 March". The date at stake, with its year, is always in the same comment. */
const weekday = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
export const longDays = (text: string) => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, longDay);
export const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

const A_REQUEST = /^(add|ask|book|borrow|bring|buy|cancel|combine|cut|deliver|do|drop|finish|get|give|hand|hire|keep|leave|make|merge|move|order|outsource|pack|pay|postpone|prepare|print|reduce|rent|replace|reuse|run|send|share|ship|shorten|simplify|skip|split|start|swap|take|test|use|work|write) /i;
/**
 * The owner's own words, "Send the kettles by express van", if they can stand in a comment: a request, and nothing
 * about another task, a price or a reason. Whoever opens the task can read them in Still On already.
 */
function ownWords({ change, how, source }: Option, plan: Pick<Plan, 'tasks'>): string | null {
  const text = clean(how).replace(/\.$/, '');
  if (source !== 'recorded' || !['shorten', 'skip'].includes(change.kind) || !A_REQUEST.test(text)) return null;
  const others = plan.tasks.filter((t) => t.id !== change.task).map((t) => clean(t.title).toLowerCase());
  const more = /[.?!:;"\p{Sc}]|\b[A-Z][A-Z0-9_]+-\d+\b|\b(eur|usd|gbp|inr|euros?|dollars?|pounds?|rupees?|because|since|while|before|after|until|if|so)\b/iu;
  return more.test(text) || others.some((t) => t && text.toLowerCase().includes(t)) ? null : text.charAt(0).toLowerCase() + text.slice(1);
}
/** The change as a question to `who`, on its own task. Everybody who sees the task reads it, so it names no other task. `start` is the day it would begin. */
export function questionText(option: Option, plan: Plan, who: PersonId[], names: Names, start?: string): string {
  const { change } = option;
  const task = names.title(change.task);
  const own = ownWords(option, plan);
  if (own) return `could you ${own}?`;
  switch (change.kind) {
    case 'shorten': return `could you do ${task} in ${daysText(change.days)} less?`;
    case 'skip': return `could you skip ${task} this time?`;
    case 'handover': return who.every((p) => p === change.to) ? `could you take over ${task}?` : `could ${names.person(change.to)} take over ${task}?`;
    case 'overlap': return `could ${task} start before the work it waits for is finished?`;
    case 'later': return start ? `could you move ${task} to ${weekday(start)}?` : `could you do ${task} ${daysText(change.days)} later?`;
  }
}
/** Whether `task` waits for `other`, directly or through tasks in between. */
export function waitsFor(plan: Pick<Plan, 'tasks'>, task: TaskId, other: TaskId): boolean {
  const seen = new Set<TaskId>();
  const visit = (id: TaskId): boolean => !!plan.tasks.find((t) => t.id === id)?.blockedBy.some((b) => b === other || (!seen.has(b) && !!seen.add(b) && visit(b)));
  return visit(task);
}

const FIELD = { start: 'Start date', end: 'Due date', owner: 'Assignee', skip: 'Skipped', link: 'Waits for' } as const;
/** With `alone`, for a comment on the task itself: the other end of a link stays unnamed. */
export function editText(edit: TaskEdit, names: Names, alone = false): string {
  if (edit.field === 'skip') return edit.to ? 'Marked as skipped' : 'No longer skipped';
  if (edit.field === 'link' && alone) return edit.to ? 'Waits for the task before it again' : 'No longer waits for one of the tasks before it';
  if (edit.field === 'link') return edit.to ? `Waits for ${names.task(edit.to)} again` : `No longer waits for ${names.task(edit.from!)}`;
  const say = (v: string | null) => (v === null ? 'empty' : edit.field === 'owner' ? names.person(v) : longDay(v));
  return `${FIELD[edit.field]}: ${say(edit.from)} → ${say(edit.to)}`;
}

const PART = { start: 'the start date', end: 'the due date', owner: 'the assignee', skip: 'whether it is skipped', link: 'its links' } as const;
/** "the due date and the assignee" */
export const partsText = (fields: TaskEdit['field'][]) => list([...new Set(fields)].map((f) => PART[f]));

type Inline = { type: 'text'; text: string } | { type: 'mention'; attrs: { id: string; text: string } };
export const say = (text: string): Inline => ({ type: 'text', text });
export const mention = (id: PersonId, name: string): Inline => (id.startsWith('demo:') ? say(name) : { type: 'mention', attrs: { id, text: `@${name}` } });

/** Jira's document format. Names and reasons go in as plain text nodes, so nothing in them can become markup. */
export function doc(...blocks: (Inline[] | string[])[]) {
  const isList = (block: Inline[] | string[]): block is string[] => typeof block[0] === 'string';
  const paragraph = (content: Inline[]) => ({ type: 'paragraph', content });
  return {
    type: 'doc', version: 1,
    content: blocks.filter((b) => b.length).map((block) => (isList(block)
      ? { type: 'bulletList', content: block.map((line) => ({ type: 'listItem', content: [paragraph([say(line)])] })) }
      : paragraph(block))),
  };
}

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
