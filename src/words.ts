/** Every sentence Still On writes into Jira or a log, and the document format Jira wants them in. */
import type { Change, Option, Person, PersonId, Plan, TaskId } from '../core/types';
import type { TaskEdit } from './records';

/** Text people typed can hold line breaks or invisible characters. One line, bounded, nothing hidden. */
export function clean(text: unknown, most = 200): string {
  const line = String(text ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

export const daysText = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;

export interface Names { task(id: TaskId): string; person(id: PersonId | null): string }
export function namesFrom(plan: Pick<Plan, 'tasks' | 'people'>): Names {
  const tasks = new Map(plan.tasks.map((t) => [t.id, clean(t.title, 80)]));
  const people = new Map(plan.people.map((p: Person) => [p.id, clean(p.name, 60)]));
  return {
    task: (id) => (tasks.has(id) ? `${id} "${tasks.get(id)}"` : id),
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

/** The same change as a question to the people who would carry it. */
export function questionText(option: Option, names: Names): string {
  const { change } = option;
  const task = names.task(change.task);
  const question = {
    shorten: () => `Could ${task} be done in ${daysText((change as { days: number }).days)} less?`,
    skip: () => `Could we skip ${task} this time?`,
    handover: () => `Could ${names.person((change as { to: string }).to)} take over ${task}?`,
    overlap: () => `Could ${task} start while ${names.task((change as { before: string }).before)} is still running?`,
    later: () => `Could ${task} wait ${daysText((change as { days: number }).days)}?`,
  }[change.kind]();
  return [question, option.how && `How: ${clean(option.how)}.`, option.loses && `What it costs: ${clean(option.loses)}`].filter(Boolean).join(' ').replace(/([.!?])\./g, '$1');
}

const FIELD = { start: 'Start date', end: 'Due date', owner: 'Assignee', skip: 'Skipped', link: 'Waits for' } as const;
export function editText(edit: TaskEdit, names: Names): string {
  if (edit.field === 'skip') return edit.to ? 'Marked as skipped' : 'No longer skipped';
  if (edit.field === 'link') return edit.to ? `Waits for ${names.task(edit.to)} again` : `No longer waits for ${names.task(edit.from!)}`;
  const say = (v: string | null) => (v === null ? 'empty' : edit.field === 'owner' ? names.person(v) : v);
  return `${FIELD[edit.field]}: ${say(edit.from)} → ${say(edit.to)}`;
}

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
