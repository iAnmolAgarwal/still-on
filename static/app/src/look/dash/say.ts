/**
 * The dashboard's sentences. The dashboard talks to the reader: "you" for their goal, task and decision, never "we" or "I", because the app has no
 * mind and doesn't pretend to. What Still On did is said by name. Numbers are digits. The headline says where you stand, the next step what to do.
 * A message is always a whole sentence; only tiles, columns and badges use short labels. Nothing may claim more than was checked.
 */
import { workingDaysBetween, type JiraEdit, type Option, type Plan, type Repair, type RepairStyle, type Rescue } from '../core';
import { called, capital, clause, count, inTitles, list, price, request, shortDay, parts, whose, type Names } from '../words';
import { openRows, type Ask, type Facts, type Idea, type IfNo, type Row, type Status } from './model';

export const curly = (s: string) => s.replace(/(\w)'(\w)/g, '$1’$2');
export const capitalise = capital;
export const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
export const dayMonth = (d: string) => `${parts(d).date} ${parts(d).month}`;
export const workingDays = (n: number) => `${n} working ${n === 1 ? 'day' : 'days'}`;
export const daysOf = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
/** The shared texts write small numbers as words. Here they are digits that stay with their word, except inside a title. */
export const together = (s: string) => s.replace(/(\d) (?=(?:working )?days?\b)/g, '$1\u00a0');
export const digits = (s: string) => s.split(/(“[^”]*”)/).map((part, i) => (i % 2 ? part : part.replace(/\b([a-z]+) (?=(?:working )?days?\b)/gi, (all, w: string) => (DIGIT.has(w.toLowerCase()) ? `${DIGIT.get(w.toLowerCase())}\u00a0` : w === 'a' ? 'a\u00a0' : all)))).join('');
const DIGIT = new Map(Array.from({ length: 12 }, (_, i) => [count(i + 1), String(i + 1)]));
export const bare = (task: string) => curly(task.replace(/^“|”$/g, ''));
export const requestOf = (o: Option, names: Names, repair: Repair | null) => curly(o.how?.trim() ? request(o, names, repair?.schedule) : digits(request(o, names, repair?.schedule)));
/** "Jonas, Leo and you". The reader comes last. */
export const everyone = (ids: string[], names: Names) => { const all = [...new Set(ids)]; return list([...all.filter((p) => p !== names.me), ...all.filter((p) => p === names.me)].map((p) => called(p, names))); };
/** Names in a table, the reader's own included. */
export const labels = (ids: string[], names: Names) => list([...new Set(ids)].map((p) => names.person(p)));
/** The verb after these people: "Mei says", but "you say" and "Mei and Leo say". */
export const does = (ids: string[], names: Names, one: string, many: string) => (new Set(ids).size === 1 && ids[0] !== names.me ? one : many);

/** After a no, only the people in the new plan have to agree, so "everyone" alone would not be true. */
export const everybody = (rescue: Rescue | null) => (rescue?.answers.some((a) => a.verdict === 'no') ? 'everyone in this plan' : 'everyone');

/** What the date is called: the task it hangs on, or the plan's own name when there are several. */
export const goalName = (plan: Plan) => curly((plan.goal.needs.length === 1 && plan.tasks.find((t) => t.id === plan.goal.needs[0])?.title) || plan.title);

export interface Moment { ideas: Idea[]; earliestShort: number; /** "Priya says": who the plan on screen hangs on, right after their offer was written down. */ offer: string | null; no: string | null }
export function headline(plan: Plan, facts: Facts, late: string, rescue: Rescue | null, possible: boolean, { ideas, earliestShort, offer, no }: Moment): string {
  const date = dayMonth(plan.goal.date);
  if (rescue?.stage === 'saved') return `You’re still on for ${date}.`;
  if (rescue?.stage === 'agreed') return `${capital(everybody(rescue))} said yes. You’re still on for ${date}.`;
  if (facts.now.daysLate === 0) return facts.without.daysLate === 0 ? `You still make ${date}, even with this delay.` : `You make ${date} with these changes.`;
  if (!rescue && !possible && ideas.length) { const more = earliestShort < facts.without.daysLate; return `You’re ${more ? daysOf(earliestShort) : workingDays(earliestShort)} short of ${date}. One ${more ? 'more ' : ''}yes could save it.`; }
  if (rescue && !possible && ideas.length && no) return `${no} said no, but another yes could still save ${date}.`;
  if (!possible) return `You can’t make ${date} with what people have offered so far.`;
  if (!rescue && offer) return `You can still make ${date}, if ${offer} yes.`;
  if (no) return `${no} said no, but you can still make ${date}.`;
  if (!rescue) return `${capital(late)} is late, but you can still make ${date}.`;
  const left = facts.now.daysLate;
  return facts.won > 0 ? `You still need ${left} more ${left === 1 ? 'day' : 'days'} to make ${date}.` : `You need to win back ${daysOf(left)} to make ${date}.`;
}
/** "Working days" is said once, where the number first appears: in the headline, or else here. */
export const dateNote = (n: number, said: string) => (n ? `That’s ${/working day/.test(said) ? daysOf(n) : workingDays(n)} late.` : 'That’s the date you promised.');
/** What the reader does on the date. Most plans end in a launch, and any other plan is finished. */
export const launches = (plan: Plan) => (/launch/i.test(goalName(plan)) ? 'launch' : 'finish');

export function wonNote(facts: Facts, rows: Row[], names: Names): string {
  const on = rows.filter((r) => r.under && r.status === 'waiting').map((r) => r.person);
  if (facts.conditional && on.length) return `${facts.conditional} more ${facts.conditional === 1 ? 'needs' : 'need'} ${everyone(on, names)}.`;
  return facts.won === facts.without.daysLate ? '' : facts.won ? `You still need ${facts.open} more.` : 'No day is certain yet.';
}
export function answersNote(rows: Row[], nos: string[] = []): string {
  const said = rows.filter((r) => r.status !== 'waiting'), on = said.filter((r) => r.status === 'if').length;
  if (nos.length) return nos.length === 1 ? `${nos[0]} said no.` : `${nos.length} people said no.`;
  if (!said.length) return 'Nobody has answered yet.';
  return on ? `${on} yes ${on === 1 ? 'has' : 'have'} a condition.` : said.length === rows.length ? '' : 'Everyone so far said yes.';
}
/** Which of the changes cost the money, so nobody reads the price of the plan as already agreed. */
export function moneyNote(repair: Repair | null, options: Option[], names: Names): string {
  const paid = repair ? optionsOf(repair, options).filter((o) => o.money) : [];
  if (!paid.length) return repair && unpriced(repair, options) ? 'Nobody has named a cost yet.' : 'You pay nothing extra.';
  return paid.length > 1 ? `It pays for ${paid.length} changes.` : paid[0].ask.length > 1 ? 'It pays for 1 change.' : `It pays for ${whose(paid[0].ask[0], names)} part.`;
}

export const STATUS: Record<Status, string> = { idle: 'Not asked yet', waiting: 'No answer yet', if: 'Yes, if…', yes: 'Agreed' };
/** Whose yes this one still waits for, and the verb after them. */
export const needsOf = (a: Ask, names: Names): [who: string, agree: string] => { const ids = a.needs.filter((n) => n.status !== 'yes').flatMap((n) => n.people.filter((p) => !p.yes).map((p) => p.id)); return [everyone(ids, names), does(ids, names, 'agrees', 'agree')]; };
export const statusWord = (s: Status, a: Ask | undefined, names: Names) => (s === 'if' && a ? `Yes, if ${needsOf(a, names).join(' ')}` : STATUS[s]);

/** "Your next plan costs €900 more and also needs Tomas." */
export function ifNoText({ next, earliest }: IfNo, rescue: Rescue, options: Option[], names: Names): string {
  if (!next) return earliest ? `You have no other plan yet. Your earliest date would be ${shortDay(earliest, names.today)}.` : 'You’d still make your date.';
  const now = rescue.chosen!, of = (r: Repair) => r.options.flatMap((id) => options.find((o) => o.id === id) ?? []);
  const more = next.money - now.money, had = new Set(of(now).flatMap((o) => o.ask)), extra = [...new Set(of(next).flatMap((o) => o.ask))].filter((p) => !had.has(p));
  const gone = of(next).filter((o) => o.hurt >= 4 && o.loses && !now.options.includes(o.id)).map((o) => curly(o.loses));
  const cost = more === 0 ? 'costs the same' : `costs ${price(Math.abs(more), names.currency)} ${more > 0 ? 'more' : 'less'}`;
  return `Your next plan ${cost}${gone.length ? `, but you give up ${list(gone)}` : extra.length ? ` and also needs ${everyone(extra, names)}` : ''}.`;
}

const NAME: Record<RepairStyle, string> = { cheapest: 'Smallest sacrifice', 'fewest-people': 'Fewest people', 'nothing-dropped': 'No task skipped' };
/** An offer that was written down without a price. Somebody else may have written it, so no cost is claimed. */
const onBehalf = (o: Option) => o.id.startsWith('rec-');
export const unpriced = (r: Repair, options: Option[]) => !r.money && optionsOf(r, options).some((o) => onBehalf(o) && o.money === undefined);
export const planName = (r: Repair) => r.styles.map((s, i) => (i ? NAME[s].toLowerCase() : NAME[s])).join(', ');

const optionsOf = (r: Repair, options: Option[]) => r.options.flatMap((id) => options.find((o) => o.id === id) ?? []);
const losses = (r: Repair, options: Option[]) => [...new Set(optionsOf(r, options).map((o) => curly(o.loses.trim())).filter(Boolean))];
/** The owners rate what a change costs them from 1 to 5. People read the worst of those in words, never a sum. */
const worst = (r: Repair, options: Option[]) => optionsOf(r, options).reduce<Option | null>((a, o) => (!a || o.hurt > a.hurt ? o : a), null);
const WOULD = ['', 'would barely hurt', 'would hurt a little', 'would hurt', 'would hurt a lot', 'would hurt badly'];

export function gives(r: Repair, options: Option[], names: Names): { what: string; size: string; big: boolean } {
  const l = losses(r, options), lost = optionsOf(r, options).filter((o) => o.loses.trim()), w = lost.reduce<Option | null>((a, o) => (!a || o.hurt > a.hurt ? o : a), null);
  // Only the owners' own ratings are quoted, and only about what is given up.
  const who = w && [...new Set(lost.filter((o) => o.hurt === w.hurt).flatMap((o) => o.ask))];
  const tellers = optionsOf(r, options).flatMap((o) => o.ask).filter((p) => p !== names.me);
  if (!l.length && optionsOf(r, options).some(onBehalf)) return { what: 'Nothing is written down yet', size: tellers.length ? `${everyone(tellers, names)} can tell you with the answer.` : 'You can say it with your answer.', big: false };
  // Only somebody's own rating is quoted as theirs.
  return { what: l.length ? capital(list(l)) : 'Nothing but money', size: w && who ? (onBehalf(w) ? `It ${WOULD[w.hurt]}.` : `${capital(everyone(who, names))} wrote that it ${WOULD[w.hurt]}.`) : 'You give up nothing else.', big: (w?.hurt ?? 0) >= 4 };
}
/** Whether every change in these plans was written down by the person who would make it. */
export const allWritten = (repairs: Repair[], options: Option[]) => repairs.every((r) => optionsOf(r, options).every((o) => o.source === 'recorded'));
/** One plain reason for the first plan: what the extra money keeps, compared with the cheapest plan. */
export function whyFirst(repairs: Repair[], options: Option[], names: Names, made = false): [string, string] {
  const [first, ...others] = repairs, by = (n: number) => price(n, names.currency), not = (a: Repair, b: Repair) => losses(a, options).filter((x) => !losses(b, options).includes(x));
  if (!others.length) return [made ? 'This is the first plan that makes your date.' : 'No plan so far would hurt less.', 'With more offers, you could compare.'];
  const cheap = others.filter((r) => r.money < first.money).sort((a, b) => a.money - b.money)[0], w = cheap && worst(cheap, options), dear = others.filter((r) => r.money > first.money).sort((a, b) => a.money - b.money)[0];
  const more = dear ? `With the ${by(dear.money)} plan, you pay ${by(dear.money - first.money)} more${not(first, dear).length ? `, only to keep ${list(not(first, dear))}` : ''}.` : '';
  if (cheap && w?.loses) return [`If you pay ${by(first.money - cheap.money)} more than for the ${by(cheap.money)} plan, you keep ${curly(w.loses)}.`, `${onBehalf(w) ? 'Losing it' : `${capital(called(w.ask[0], names))} wrote that losing it`} ${WOULD[w.hurt]}. ${more}`];
  return [`With the ${by(first.money)} plan, you give up the least.`, more];
}

export interface Event { at: string; kind: 'late' | 'asked' | Status | 'no' | 'calc' | 'saved'; text: string }
const every = (rescue: Rescue) => [...rescue.options, ...rescue.answers.flatMap((a) => (a.verdict === 'counter' ? [a.offer] : []))];
/** When each person got their question. A new plan asks the people it adds straight away. */
export function askedAt(rescue: Rescue, known: string[]): Map<string, { at: string; first: boolean }> {
  const out = new Map<string, { at: string; first: boolean }>(), options = every(rescue);
  for (const l of rescue.log) {
    const first = /^Asked for/.test(l.text);
    if (!first && !/^The best plan is now/.test(l.text)) continue;
    const tasks = new Set(l.text.match(/\b[A-Z][A-Z0-9_]+-\d+\b/g));
    for (const o of options) if (tasks.has(o.change.task)) for (const p of o.ask) if (known.includes(p) && !out.has(p)) out.set(p, { at: l.at, first });
  }
  return out;
}
/** Nobody asks themselves: whoever sent the questions just has one, too. */
function askedText(by: string, ids: string[], names: Names): string {
  const who = called(by, names), others = ids.filter((p) => p !== by), has = does([by], names, 'has', 'have');
  if (others.length === ids.length) return `${capital(who)} asked ${everyone(ids, names)}.`;
  return others.length ? `${capital(who)} asked ${everyone(others, names)}, and ${who} ${has} a question to answer, too.` : `${capital(who)} ${has} a question to answer.`;
}
/** The log has the names in full. */
function remindedText(by: string, people: string[], names: Names): string {
  const others = people.filter((n) => n !== names.myName), me = others.length < people.length;
  return `${capital(called(by, names))} reminded ${list(!me ? people : by !== names.me ? [...others, 'you'] : others.length ? others : ['yourself'])}.`;
}
export function happened(rescue: Rescue, names: Names, known: string[]): Event[] {
  const options = every(rescue), [late, sent, ...rest] = rescue.log, asked = [...askedAt(rescue, [...known, ...rescue.answers.map((a) => a.person)])];
  // Whether the answer that led to this new plan was a no.
  const afterANo = (at: string) => rescue.answers.filter((a) => a.at <= at).sort((a, b) => b.at.localeCompare(a.at))[0]?.verdict === 'no';
  const said = rescue.answers.map((a): Event => {
    const who = capital(called(a.person, names)), on = a.verdict === 'counter' ? (a.offer.onlyWith ?? []).flatMap((id) => options.find((o) => o.id === id) ?? []) : [];
    if (a.verdict === 'yes') return { at: a.at, kind: 'yes' as const, text: `${who} said yes.` };
    if (a.verdict === 'no') return { at: a.at, kind: 'no' as const, text: `${who} said no: “${curly(a.reason)}”` };
    return { at: a.at, kind: 'if' as const, text: on.length ? `${who} said yes, if ${curly(on.map((o) => (o.change.kind === 'later' ? `${everyone(o.ask, names)} ${does(o.ask, names, 'agrees', 'agree')}` : clause(o, names))).join(' and '))}.` : `${who} offered something else.` };
  });
  return [
    ...(late ? [{ at: late.at, kind: 'late' as const, text: `${capital(called(late.who, names))} reported the delay.` }] : []),
    ...(sent ? [{ at: sent.at, kind: 'asked' as const, text: askedText(sent.who, asked.filter(([, x]) => x.first).map(([p]) => p), names) }] : []),
    ...said,
    ...rest.flatMap((l): Event[] => {
      if (/^Reminded /.test(l.text)) return [{ at: l.at, kind: 'asked' as const, text: remindedText(l.who, l.text.slice(9).replace(/\.$/, '').split(', '), names) }];
      if (/^Saved /.test(l.text)) return [{ at: l.at, kind: 'saved' as const, text: `${capital(called(l.who, names))} saved the new dates to Jira.` }];
      if (/^Undid /.test(l.text)) return [{ at: l.at, kind: 'saved' as const, text: curly(inTitles(l.text, names)) }];
      if (/^The best plan is now/.test(l.text)) { const more = asked.filter(([, x]) => !x.first && x.at === l.at).map(([p]) => p); return more.length ? [{ at: l.at, kind: 'asked' as const, text: `Still On asked ${everyone(more, names)} ${afterANo(l.at) ? 'instead' : 'too'}.` }] : []; }
      if (l.who !== 'plan-b' || /^Everybody has agreed/.test(l.text)) return [];
      return [{ at: l.at, kind: 'calc' as const, text: curly(inTitles(l.text, names)) }];
    }),
  ].map((x, i) => ({ ...x, i })).sort((a, b) => b.at.localeCompare(a.at) || b.i - a.i).map(({ i: _, ...x }) => x);
}
/** "You asked Leo at 09:12, and Still On asked Mei at 11:20." A question from another day gets its date. */
export function sinceWhen(rescue: Rescue, ids: string[], names: Names): string {
  const at = askedAt(rescue, ids), when = (p: string) => { const a = at.get(p)!.at; return new Date(a).toDateString() === new Date().toDateString() ? `at ${clock(a)}` : `on ${dayMonth(a.slice(0, 10))}`; };
  const by = rescue.startedBy, others = ids.filter((p) => p !== by || !at.get(p)?.first);
  if (!others.length && ids.length) return `${capital(called(by, names))} got ${by === names.me ? 'your' : 'the'} question ${when(by)}.`;
  const known = others.filter((p) => at.has(p)).sort((a, b) => at.get(a)!.at.localeCompare(at.get(b)!.at)), key = (p: string) => `${at.get(p)!.first ? called(rescue.startedBy, names) : 'Still On'} asked|${when(p)}`;
  return known.length ? `${capital([...new Set(known.map(key))].map((k) => { const [who, w] = k.split('|'); return `${who} ${everyone(known.filter((p) => key(p) === k), names)} ${w}`; }).join(', and '))}.` : '';
}

/** One line per task that changes when the plan is saved. */
export interface Edit { task: string; title: string; owner: string; was: string; now: string; moves: string; skipped: boolean }
export const sameSpan = (a: string, b: string) => (a === b ? shortSpan(a) : parts(a).month === parts(b).month ? `${parts(a).date} to ${parts(b).date} ${parts(b).month.slice(0, 3)}` : `${shortSpan(a)} to ${shortSpan(b)}`);
const shortSpan = (d: string) => `${parts(d).date} ${parts(d).month.slice(0, 3)}`;
function moved(plan: Plan, from: string, to: string): string {
  if (from === to) return 'Finishes on the same day';
  const n = workingDaysBetween(plan.calendar, from < to ? from : to, from < to ? to : from) - 1;
  return `Finishes ${daysOf(n)} ${to < from ? 'sooner' : 'later'}`;
}
export function editRows(edits: JiraEdit[], plan: Plan, repair: Repair, names: Names): Edit[] {
  return [...new Set(edits.map((e) => e.task))].map((id) => {
    const t = plan.tasks.find((x) => x.id === id)!, slot = repair.schedule[id];
    return { task: id, title: curly(t.title), owner: names.person(slot.owner ?? t.owner), was: sameSpan(t.start, t.end), now: slot.skipped ? 'Skipped' : sameSpan(slot.start, slot.end), moves: slot.skipped ? 'Marked as skipped in Jira' : moved(plan, t.end, slot.end), skipped: !!slot.skipped, at: t.start };
  }).sort((a, b) => a.at.localeCompare(b.at));
}
/** Reminders go out at most once an hour, counted from the last time anybody was asked. A new plan asks new people straight away. */
export function remindFrom(rescue: Rescue): number {
  const last = [...rescue.log].reverse().find((l) => /^(Asked for|Reminded|The best plan is now)/.test(l.text));
  return last ? Date.parse(last.at) + 3_600_000 : 0;
}
export const clock = (at: string | number) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** Somebody said no last. The other answers stay, and the page says what happens instead. */
export function afterNo(rescue: Rescue, rows: Row[], names: Names): { who: string; text: string } | null {
  const last = rescue.answers.reduce<Rescue['answers'][number] | null>((a, b) => (!a || b.at >= a.at ? b : a), null);
  if (!['asking', 'choosing'].includes(rescue.stage) || last?.verdict !== 'no') return null;
  const people = [...new Set(rows.map((r) => r.person))], asked = askedAt(rescue, people), instead = people.filter((p) => { const a = asked.get(p); return a && !a.first && a.at >= last.at; });
  const kept = [...new Set(rows.filter((r) => r.status === 'yes').map((r) => r.person))];
  const left = [...new Set(openRows(rows).map((r) => r.person))], keep = kept.length ? `you keep ${kept.length > 1 ? `the yes from ${everyone(kept, names)}` : kept[0] === names.me ? 'your own yes' : `${whose(kept[0], names)} yes`}` : '', who = capital(called(last.person, names));
  // Only the newly asked are left: nobody else has to start again, and that is the news.
  if (keep && instead.length && left.length === instead.length) return { who, text: `Now only ${everyone(instead, names)} ${does(instead, names, 'has', 'have')} to answer, because ${keep}.` };
  return { who, text: `${instead.length ? `Still On asked ${everyone(instead, names)} instead` : 'Your new plan needs nobody else'}${keep && `, and ${keep}`}.` };
}
