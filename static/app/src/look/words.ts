/** Every number, date and phrase on screen is put into words here. Pure functions: data in, plain English out. */
import type { Day, Option, Person, PersonId, Plan, Schedule, TaskId } from './core';

const SMALL = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export const count = (n: number) => SMALL[n] ?? n.toLocaleString('en-GB');
export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const days = (n: number) => plural(n, 'day');
export const sooner = (n: number) => (n === 1 ? 'a day sooner' : `${count(n)} days sooner`);

/** "Jonas, Priya and Leo". Past `most` names it says how many others there are. */
export function list(words: string[], most = 4): string {
  if (words.length > most) return `${words.slice(0, most - 1).join(', ')} and ${count(words.length - most + 1)} others`;
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function parts(day: Day) {
  const d = new Date(`${day}T00:00:00Z`);
  return { week: WEEK[d.getUTCDay()], date: d.getUTCDate(), month: MONTH[d.getUTCMonth()], year: d.getUTCFullYear(), at: d.getTime() };
}
/** The year is said only when the day is far enough away to be mistaken for another one. */
const year = (day: Day, today?: Day) => (today && Math.abs(parts(day).at - parts(today).at) > 300 * 86_400_000 ? ` ${parts(day).year}` : '');
export const longDay = (day: Day, today?: Day) => { const p = parts(day); return `${p.week} ${p.date} ${p.month}${year(day, today)}`; };
export const shortDay = (day: Day, today?: Day) => { const p = parts(day); return `${p.week.slice(0, 3)} ${p.date} ${p.month}${year(day, today)}`; };
export function fromTo(a: Day, b: Day, today?: Day): string {
  const [x, y] = [parts(a), parts(b)];
  return x.month === y.month && x.year === y.year ? `from ${x.week.slice(0, 3)} ${x.date} to ${shortDay(b, today)}` : `from ${shortDay(a, today)} to ${shortDay(b, today)}`;
}
export const span = (start: Day, end: Day, today?: Day) => (start === end ? shortDay(start, today) : capital(fromTo(start, end, today)).replace(/^From /, ''));

/** Names for ids. `log` helps with tasks that have left the plan since, for example because they were skipped. */
export interface Names { task(id: TaskId): string; person(id: PersonId | null | undefined): string; today: Day; currency?: string; /** The reader, and their name in full. Sentences say "you" to them, and tables keep the name. */ me?: PersonId; myName?: string }
type Id = PersonId | null | undefined;
/** Somebody in a sentence: "you" for the reader. */
export const called = (id: Id, names: Names) => (id && id === names.me ? 'you' : names.person(id));
export const whose = (id: Id, names: Names) => (id && id === names.me ? 'your' : `${names.person(id)}’s`);
/** `asker` is whoever reported the delay and asked. They may have no task in the plan, so its people may not include them. */
export function namesOf(plan: Plan, log: { text: string }[] = [], asker?: Person): Names {
  const titles = new Map<string, string>();
  for (const { text } of log) for (const m of text.matchAll(/([A-Z][A-Z0-9_]+-\d+) "([^"]+)"/g)) titles.set(m[1], m[2]);
  for (const t of plan.tasks) titles.set(t.id, t.title);
  const people = new Map(plan.people.map((p: Person) => [p.id, p.name]));
  // The plan says "Someone" for a person whose name it didn't get.
  if (asker && (people.get(asker.id) ?? 'Someone') === 'Someone') people.set(asker.id, asker.name);
  return {
    today: plan.today, currency: plan.currency,
    task: (id) => (titles.has(id) ? `“${titles.get(id)}”` : id || 'a task you can’t see'),
    person: (id) => (id ? people.get(id) ?? 'someone' : 'nobody'),
  };
}
/** Sentences from the engine name tasks by key. Readers know them by title. */
export const inTitles = (text: string, names: Names) => text
  .replace(/([A-Z][A-Z0-9_]+-\d+) "[^"]+"/g, (_, id) => names.task(id))
  .replace(/\b[A-Z][A-Z0-9_]+-\d+\b/g, (id) => names.task(id))
  .replace(/(?<!and )\b(\d+) working days?\b/g, (_, n) => days(Number(n))).replace(/ working days?\b/g, ' days')
  .replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (d) => shortDay(d, names.today))
  .replace(/"([^"]+)"/g, '“$1”').replace(/(\w)'(\w)/g, '$1’$2');

/** What is asked for, as an instruction: "Finish “Box artwork” a day sooner". */
export function request(o: Option, names: Names, schedule?: Schedule): string {
  const how = o.how?.trim();
  if (how) return capital(how.replace(/\.$/, ''));
  const c = o.change, task = names.task(c.task);
  switch (c.kind) {
    case 'shorten': return `Finish ${task} ${sooner(c.days)}`;
    case 'skip': return `Skip ${task}`;
    case 'handover': return `Hand ${task} over to ${called(c.to, names)}`;
    case 'overlap': return `Start ${task} while ${names.task(c.before)} is still running`;
    case 'later': { const slot = schedule?.[c.task]; return slot ? `Move ${task} to ${shortDay(slot.start, names.today)}` : `Do ${task} ${days(c.days)} later`; }
  }
}
/** The owner's own words, unless they only repeat what the question already says. */
export function howElse(o: Option, names: Names): string | null {
  const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\b(the|a|an|one)\b/g, '').replace(/\s+/g, ' ').trim();
  const how = o.how?.trim();
  return how && bare(how) !== bare(request({ ...o, how: undefined }, names)) ? capital(how.replace(/\.$/, '')) : null;
}
/** The same thing as a condition: "if “Colour training” moves". `full` adds the day. */
export function clause(o: Option, names: Names, schedule?: Schedule, full = false): string {
  const c = o.change, task = names.task(c.task);
  switch (c.kind) {
    case 'shorten': return `${task} is done ${sooner(c.days)}`;
    case 'skip': return `${task} is skipped`;
    case 'handover': return `${called(c.to, names)} ${c.to === names.me ? 'take' : 'takes'} over ${task}`;
    case 'overlap': return `${task} starts while ${names.task(c.before)} is still running`;
    case 'later': { const slot = schedule?.[c.task]; return !full ? `${task} moves` : slot ? `${task} moves to ${shortDay(slot.start, names.today)}` : `${task} moves ${days(c.days)} later`; }
  }
}

export function price(money: number, currency?: string): string {
  if (!currency) return money.toLocaleString('en-GB');
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: Number.isInteger(money) ? 0 : 2 }).format(money); } catch { return `${money.toLocaleString('en-GB')} ${currency}`; }
}
const lost = (o: Option, names: Names) => {
  if (o.source === 'evidence' && o.change.kind === 'skip') return names.task(o.change.task);
  return inTitles(o.loses.trim().replace(/\.$/, '').replace(/^(The|A|An|One|Some|No|Two|Three) /, (w) => w.toLowerCase()), names);
};
/** "Costs €640. You give up the shop rehearsal and one round of proofs." */
export function costs(options: Option[], names: Names): string {
  const money = options.reduce((n, o) => n + (o.money ?? 0), 0);
  const gone = [...new Set(options.map((o) => lost(o, names)).filter(Boolean))];
  const mixed = gone.some((g) => /, | and |;/.test(g));
  return [
    money ? `It costs ${price(money, names.currency)}${names.currency ? '' : ' extra'}.` : '',
    gone.length ? `You give up ${mixed && gone.length > 1 ? gone.join('; ') : list(gone, 9)}.` : '',
  ].filter(Boolean).join(' ') || 'It costs nothing extra.';
}
