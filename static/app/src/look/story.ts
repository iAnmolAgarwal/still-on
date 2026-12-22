/** What each screen says. Every function takes the facts from the calls and returns the words, for any plan and any number of people. */
import { addWorkingDays, applyAnswers, scheduleFor, type Answer, type Conflict, type Displaced, type JiraEdit, type LateGoal, type Option, type PersonId, type Plan, type Problem, type Repair, type RepairResult, type RepairStyle, type Rescue, type Schedule, type Slip, type TaskId } from './core';
import { standing, total, won, type Block } from './blocks';
import { called, capital, clause, count, days, fromTo, inTitles, list, longDay, parts, plural, request, shortDay, sooner, span, type Names } from './words';

/** `say` and `key` are read as one headline. `key` is the phrase in orange italics. */
export interface Told { say: string; key: string; why: string }
export interface Effect { finish: string; daysLate: number; schedule: Schedule; alsoLate: LateGoal[] }

const people = (ids: PersonId[], names: Names) => list(ids.map((p) => names.person(p)));
const still = (plan: Plan) => `Still on for ${longDay(plan.goal.date, plan.today)}.`;

export function onTrack(plan: Plan, spare: number): Told {
  return {
    say: `Is “${plan.title}” still on?`, key: `Yes, for ${longDay(plan.goal.date, plan.today)}.`,
    why: spare > 0 ? `There ${spare === 1 ? 'is' : 'are'} ${plural(spare, 'spare day')}, and nothing needs you now.` : 'Nothing needs you now. There is no spare day, though, so one late task can move the date.',
  };
}

/** Somebody or something says a task is late. `result` is missing while the ways are still being worked out. */
export function slipped(plan: Plan, slip: Slip, effect: Effect, result: RepairResult | null, names: Names, repair: Repair | null): Told {
  const say = `${names.task(slip.task)} is`, key = `${days(slip.days)} late.`;
  if (effect.daysLate === 0) return { say: `${say} ${days(slip.days)} late.`, key: still(plan), why: 'The other tasks leave enough room, so nobody has to change anything.' };
  const moves = `Your date moves ${fromTo(plan.goal.date, effect.finish, plan.today)}`;
  if (result?.kind === 'impossible') return impossible(plan, slip, result, names);
  const n = repair?.toAsk.length ?? 0;
  if (!result || !n) return { say, key, why: `${moves}.` };
  return { say, key, why: `${moves}, unless ${n === 1 ? `${people(repair!.toAsk, names)} helps` : `${count(n)} people help`}.` };
}

type Impossible = Extract<RepairResult, { kind: 'impossible' }>;
export function impossible(plan: Plan, slip: Slip, result: Impossible, names: Names): Told {
  return {
    say: `${longDay(plan.goal.date, plan.today)} can’t be made.`, key: `The earliest is ${longDay(result.earliest, plan.today)}.`,
    why: `${names.task(slip.task)} is ${days(slip.days)} late. ${result.best ? 'Even with every change people offered, that is too much to win back.' : 'Nobody has offered a change that would win a day back.'}`,
  };
}
/** The one question that would help most, or null if nothing would. */
export const helper = (result: Impossible, slip: Slip) => result.wouldHelp.find((w) => w.task !== slip.task) ?? null;
export function wouldHelp(result: Impossible, slip: Slip, names: Names): string | null {
  const w = helper(result, slip);
  if (!w && result.wouldHelp.length) return `The date holds only if ${names.task(slip.task)} itself is done ${days(result.wouldHelp[0].needDays)} sooner than that.`;
  return w ? `Could ${w.person ? names.person(w.person) : 'somebody'} finish ${names.task(w.task)} ${days(w.needDays)} sooner? Then the date holds.` : null;
}

/** The latest answer decides what the reader hears first. */
export const latest = (answers: Answer[]): Answer | null => answers.reduce<Answer | null>((a, b) => (!a || b.at >= a.at ? b : a), null);

export function asking(rescue: Rescue, blocks: Block[], names: Names, before: string[] | null = null): Told {
  const { chosen, answers } = rescue;
  const open = chosen?.toAsk ?? [];
  const toGo = `${capital(count(open.length))} to go.`;
  const waiting = open.length === 1 ? `${people(open, names)} hasn’t answered yet.` : `${people(open, names)} haven’t answered yet.`;
  const last = latest(answers);
  const [have, all] = [won(blocks), total(blocks)];
  if (!last || !chosen) return { say: open.length === 1 ? `${people(open, names)} has your question.` : `${capital(count(open.length))} people have your question.`, key: open.length === 1 ? 'One answer to go.' : `${capital(count(open.length))} answers to go.`, why: 'Nothing in Jira changes until everyone has agreed.' };
  const who = names.person(last.person);
  // Jira moved on after the last answer, so that answer is no longer the news.
  const lapsed = rescue.log.filter((l) => l.at >= last.at && l.who === 'plan-b' && /no longer counts/.test(l.text));
  if (lapsed.length) {
    const again = open.filter((p) => lapsed.some((l) => l.text.startsWith(names.person(p)))), have_ = [...agreedBy(rescue)];
    return { say: 'Jira changed, so', key: `${open.length === 1 ? `${people(open, names)} has` : `${count(open.length)} people have`} to answer${again.length === open.length ? ' again' : ''}.`,
      why: `${again.length ? `${people(again, names)} agreed before the task changed. ` : ''}${have_.length ? `What ${people(have_, names)} agreed to still counts.` : ''}`.trim() || waiting };
  }
  if (last.verdict === 'yes') return { say: `${who} said yes.`, key: toGo, why: `${have ? `${have === 1 ? 'One' : capital(count(have))} of the ${all === 1 ? 'one day' : `${count(all)} days`} ${have === 1 ? 'is' : 'are'} won back. ` : ''}${waiting}` };

  const now = standing(rescue.options, answers);
  const inPlan = now.options.filter((o) => chosen.options.includes(o.id));
  const agreed = [...new Set(inPlan.flatMap((o) => [...(now.yes.get(o.id) ?? [])]))].filter((p) => p !== last.person);
  const counts = agreed.length ? `What ${people(agreed, names)} agreed to still counts. ` : '';
  const added = before && inPlan.filter((o) => !before.includes(o.id) && o.source !== 'counter' && o.ask.some((p) => open.includes(p)));
  const asked = added?.length ? added.map((o) => `${capital(people(o.ask.filter((p) => open.includes(p)), names))} ${o.ask.length === 1 ? 'is' : 'are'} asked now: ${lower(request(o, names, chosen.schedule))}.`).join(' ') : waiting;
  if (last.verdict === 'no') return { say: `${who} said no.`, key: 'There is another way.', why: `${counts}${asked}` };

  const offer = inPlan.find((o) => o.id === last.offer.id) ?? last.offer;
  if (!chosen.options.includes(offer.id)) return { say: `${who} offered something else.`, key: 'There is a better way.', why: `${counts}${asked}` };
  const needs = (offer.onlyWith ?? []).map((id) => now.options.find((o) => o.id === id)).filter((o): o is Option => !!o);
  if (needs.length) {
    const missing = [...new Set(needs.flatMap((o) => o.ask.filter((p) => !now.yes.get(o.id)?.has(p))))];
    return { say: `${who} can do it,`, key: `if ${needs.map((o) => clause(o, names)).join(' and ')}.`, why: missing.length ? `${people(missing, names)} ${missing.length === 1 ? 'has' : 'have'} to agree to that, and ${missing.length === 1 ? 'is' : 'are'} asked now. No other date is missed because of it.` : waiting };
  }
  const give = offer.change.kind === 'shorten' ? `${who} can give ${days(offer.change.days)}.` : `${who} offered something else.`;
  return { say: give, key: open.length ? toGo : 'That is enough.', why: open.length ? `${counts}${asked}` : 'The date holds with that.' };
}
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** An answer left no way to make the date. */
export function stuck(plan: Plan, rescue: Rescue, result: RepairResult | null, names: Names): Told {
  const last = latest(rescue.answers);
  const say = last?.verdict === 'no' ? `${names.person(last.person)} said no.` : 'The answers don’t add up to the date.';
  if (result?.kind === 'on-track') return { say: 'Something changed in Jira.', key: still(plan), why: 'The date holds without any change now, so nobody has to help.' };
  if (result?.kind !== 'impossible') return { say, key: 'There is no way left.', why: 'Stop asking and look at the plan again.' };
  return { say, key: `The earliest is now ${longDay(result.earliest, plan.today)}.`, why: `No other set of changes makes ${shortDay(plan.goal.date, plan.today)}.` };
}

const agreedBy = (rescue: Rescue) => { const n = applyAnswers(rescue.options, rescue.answers); return new Set((rescue.chosen?.options ?? []).flatMap((id) => [...(n.yes.get(id) ?? [])])); };
export function agreed(plan: Plan, rescue: Rescue, edits: JiraEdit[] | null, names: Names): Told {
  const yes = [...agreedBy(rescue)];
  const n = edits ? tasksOf(edits).length : 0;
  return { say: yes.length === 1 ? `${names.person(yes[0])} agreed.` : 'Everyone agreed.', key: still(plan), why: n ? `${capital(plural(n, 'Jira task'))} will change. Nothing is saved yet.` : 'Nothing is saved yet.' };
}
export const saved = (plan: Plan, edits: JiraEdit[]): Told => {
  const n = tasksOf(edits).length;
  return { say: 'Saved.', key: still(plan), why: n === 1 ? 'One Jira task is changed, and it says who agreed.' : `${capital(count(n))} Jira tasks are changed, and each one says who agreed.` };
};
export const undone = (conflicts: Conflict[], names: Names): Told => {
  const kept = [...new Set(conflicts.map((c) => c.task))];
  return kept.length
    ? { say: 'Undone, except for', key: `${plural(kept.length, 'task')}.`, why: `Somebody changed ${list(kept.map((k) => names.task(k)))} after you saved, so Still On left ${kept.length === 1 ? 'it' : 'them'} alone.` }
    : { say: 'Undone.', key: 'Jira is back to how it was.', why: 'Every task has its old dates and owner again.' };
};

/** Saving had begun and was called off, as opposed to refused before it started. */
export const stopped = (problem: Problem, doing: string) => doing === 'save' && (problem.code === 'jira-down' || !!problem.latest);
/** A failure, as a headline. The sentence that came with it is shown below, as it is. */
export function trouble(problem: Problem, doing: string, names: Names | null): Told {
  const why = names ? inTitles(problem.text, names) : problem.text;
  const left = problem.code !== 'stale' ? problem.left ?? [] : [];
  if (problem.code === 'conflict') return { say: 'Jira changed', key: 'while people were answering.', why };
  if (left.length) return { say: 'The save stopped halfway.', key: `${capital(plural(tasksOf(left).length, 'task'))} still ${tasksOf(left).length === 1 ? 'needs' : 'need'} a look.`, why };
  if (stopped(problem, doing)) return { say: 'The save stopped.', key: 'Nothing changed in Jira.', why };
  if (problem.code === 'not-allowed') return { say: 'You can look,', key: 'but you can’t change this.', why };
  if (problem.code === 'not-found') return { say: 'This isn’t here', key: 'any more.', why };
  if (problem.code === 'too-big') return { say: 'That is too much', key: 'to work out at once.', why };
  if (problem.code === 'jira-down') return { say: 'Jira didn’t answer.', key: 'Try again in a moment.', why };
  return { say: 'That didn’t work.', key: 'Here is why.', why };
}

export function tally(blocks: Block[], asked: boolean): string {
  if (blocks.some((b) => b.unsure)) return blocks.every((b) => b.asks.every((a) => a.mood === 'yes')) ? 'What everyone agreed to' : 'What people were asked';
  const [have, all] = [won(blocks), total(blocks)];
  if (!asked || have === 0) return `${capital(days(all))} to win back`;
  if (have >= all) return all === 1 ? 'The day is won back' : `All ${count(all)} days won back`;
  return `${capital(count(have))} of ${days(all)} won back`;
}

export const bestTally = (blocks: Block[], late: number) => (total(blocks) ? `${capital(count(total(blocks)))} of ${days(late)} can be won back` : 'No day can be won back yet');

export const askLabel = (repair: Repair, names: Names) => (repair.toAsk.length === 1 ? `Ask ${names.person(repair.toAsk[0])}` : repair.toAsk.length === 2 ? 'Ask both' : `Ask all ${count(repair.toAsk.length)}`);
const STYLE: Record<RepairStyle, string> = { cheapest: 'Gives up the least', 'fewest-people': 'Fewest people to ask', 'nothing-dropped': 'Drops no task' };
export const styleOf = (repair: Repair) => { const [a, ...more] = repair.styles.map((s) => STYLE[s]); return [a, ...more.map((m) => m.toLowerCase())].join(', '); };
/** "Tomas: use plain boxes with a sticker." for each change in a way. */
export const changesIn = (repair: Repair, options: Option[], names: Names) => repair.options.map((id) => options.find((o) => o.id === id)).filter((o): o is Option => !!o).map((o) => ({ who: people(o.ask, names), what: request(o, names, repair.schedule) }));

/** The question a person gets, as a headline. */
export function question(o: Option, person: PersonId, plan: Plan, names: Names, schedule: Schedule): { say: string; key: string } {
  const c = o.change, task = names.task(c.task), owner = plan.tasks.find((t) => t.id === c.task)?.owner;
  switch (c.kind) {
    case 'shorten': return { say: `Can you finish ${task}`, key: `${sooner(c.days)}?` };
    case 'skip': return { say: `Can ${task}`, key: 'be skipped?' };
    case 'handover': return person === c.to ? { say: 'Can you take over', key: `${task}${owner ? ` from ${names.person(owner)}` : ''}?` } : { say: `Can ${names.person(c.to)} take over`, key: `${task} from you?` };
    case 'overlap': return { say: `Can ${task} start`, key: `before ${names.task(c.before)} is done?` };
    case 'later': return { say: `Can ${task} move`, key: schedule[c.task] ? `to ${shortDay(schedule[c.task].start, names.today)}?` : `${days(c.days)} later?` };
  }
}
/** Why the person is asked, and what a yes changes for them. */
export function reason(o: Option, plan: Plan, slip: Slip, names: Names, schedule: Schedule): string {
  const task = plan.tasks.find((t) => t.id === o.change.task), slot = schedule[o.change.task];
  const late = slip.task ? `${names.task(slip.task)} is ${days(slip.days)} late.` : `Another task is ${days(slip.days)} late.`;
  const hold = `the date can stay on ${shortDay(plan.goal.date, plan.today)}`;
  const c = o.change;
  if (c.kind === 'later' && task) return `${late} If this moves away from ${shortDay(task.start, plan.today)}, ${hold}.`;
  if (c.kind === 'shorten' && task && slot && slot.end < task.end) return `${late} If you finish on ${shortDay(slot.end, plan.today)} instead of ${shortDay(task.end, plan.today)}, ${hold}.`;
  return `${late} With your yes, ${hold}.`;
}
/** The changes other people could make that this person can tie a yes to. The ones that move other work come first. */
export function conditions(o: Option, rescue: Rescue, plan: Plan, slips: Slip[], names: Names): { id: string; text: string }[] {
  const { options } = applyAnswers(rescue.options, rescue.answers);
  const chosen = options.filter((x) => rescue.chosen?.options.includes(x.id));
  return options.filter((x) => x.id !== o.id && x.change.task !== o.change.task && !(x.onlyWith ?? []).includes(o.id))
    .sort((a, b) => Number(b.change.kind === 'later') - Number(a.change.kind === 'later'))
    .map((x) => {
      let at: Schedule | undefined;
      if (x.change.kind === 'later') try { at = scheduleFor(plan, slips, [...chosen.filter((y) => y.id !== x.id), x]).schedule; } catch { at = undefined; }
      return { id: x.id, text: capital(x.how && x.change.kind !== 'later' ? `${called(x.ask[0], names)} ${x.ask[0] === names.me ? 'say' : 'says'} yes to: ${lower(request(x, names))}` : clause(x, names, at, true)) };
    });
}

export const tasksOf = (edits: { task: TaskId }[]) => [...new Set(edits.map((e) => e.task))];
export interface Row { task: TaskId; title: string; was: string; now: string }
/** One line per task, whatever changes on it. */
export function rows(edits: JiraEdit[], plan: Plan, names: Names): Row[] {
  return tasksOf(edits).map((id) => {
    const mine = edits.filter((e) => e.task === id), of = (f: JiraEdit['field']) => mine.find((e) => e.field === f);
    const task = plan.tasks.find((t) => t.id === id);
    const [start, end, owner, skip, link] = [of('start'), of('end'), of('owner'), of('skip'), of('link')];
    const was: string[] = [], now: string[] = [];
    if (start?.from && start.to && (end?.from ?? task) && (end?.to ?? task)) { was.push(span(start.from, end?.from ?? task!.end, names.today)); now.push(span(start.to, end?.to ?? task!.end, names.today)); }
    else if (end?.from && end.to) { was.push(`Ends ${shortDay(end.from, names.today)}`); now.push(`Ends ${shortDay(end.to, names.today)}`); }
    if (owner) { was.push(names.person(owner.from)); now.push(names.person(owner.to)); }
    if (skip) { was.push(skip.to ? (task ? span(task.start, task.end, names.today) : 'Planned') : 'Skipped'); now.push(skip.to ? 'Skipped' : 'Planned again'); }
    if (link) { was.push(link.from ? `Waits for ${names.task(link.from)}` : 'Doesn’t wait'); now.push(link.to ? `Waits for ${names.task(link.to)}` : 'Starts without waiting'); }
    return { task: id, title: names.task(id).replace(/^“|”$/g, ''), was: was.join(', '), now: now.join(', ') };
  });
}
export const fact = (field: Conflict['field'], value: string | null, names: Names) => (field === 'owner' ? names.person(value) : field === 'skip' ? (value ? 'Skipped' : 'Planned') : field === 'link' ? (value ? `Waits for ${value.split(' ').map((k) => names.task(k)).join(', ')}` : 'Waits for nothing')
  : value ? `${field === 'start' ? 'Starts' : 'Ends'} ${shortDay(value, names.today)}` : 'No date');

/** Work in other projects that gets pushed back, without the changes somebody is asked about anyway. */
export function pushed(plan: Plan, repair: Repair, options: Option[]): Displaced[] {
  const own = new Set(options.filter((o) => repair.options.includes(o.id)).map((o) => o.change.task));
  return plan.tasks.filter((t) => t.project !== plan.goal.project && t.status !== 'done' && !own.has(t.id)).flatMap((t) => {
    const slot = repair.schedule[t.id];
    return slot && !slot.skipped && slot.end > t.end ? [{ repair: repair.id, task: t.id, title: t.title, project: t.project, owner: slot.owner, from: { start: t.start, end: t.end }, to: { start: slot.start, end: slot.end } }] : [];
  });
}
export const pushedText = (d: Displaced, names: Names) => `Work in another project moves too: ${names.task(d.task)}${d.owner ? `, ${names.person(d.owner)}’s task` : ''} in ${d.project}, would end ${d.from.end === d.to.end ? `on ${shortDay(d.to.end, names.today)}` : `on ${shortDay(d.to.end, names.today)} instead of ${shortDay(d.from.end, names.today)}`}.`;
export function lateText(late: LateGoal[], plan: Plan): string[] {
  return late.map((g) => { const goal = plan.protectedGoals.find((p) => p.id === g.goal); return goal ? `“${goal.title}” will be ${days(g.daysLate)} late whatever you choose, because of the same delay.` : ''; }).filter(Boolean);
}

/** The proof, in plain words. */
export function proofWords(result: Exclude<RepairResult, { kind: 'on-track' }>, options: Option[], names: Names) {
  const { proof } = result;
  const say = (id: string) => { const o = options.find((x) => x.id === id); return o ? { who: people(o.ask, names), what: request(o, names, result.kind === 'plans' ? result.repairs[0].schedule : result.best?.schedule) } : { who: 'Somebody', what: 'a change you can’t see' }; };
  const rest = proof.possible - proof.checked;
  return {
    counted: `There are ${proof.possible.toLocaleString('en-GB')} ways to combine the changes people offered. Still On checked ${proof.checked.toLocaleString('en-GB')} one by one.${rest > 0 ? ` It could rule out the other ${rest.toLocaleString('en-GB')} in groups, because each of them gives up more or misses the date even at best.` : ''}`,
    needed: proof.needed.map((n) => ({ ...say(n.option), then: n.hurtsGoal ? 'another date is missed' : `${days(n.daysLateWithout)} late` })),
    near: proof.nearMisses.map((m) => ({ what: m.options.map((id) => { const s = say(id); return `${s.who}: ${lower(s.what)}`; }).join('; '), then: inTitles(m.detail, names) })),
    clashes: (proof.contradictions ?? []).map((c) => inTitles(c.detail, names)),
    ask: result.kind === 'plans' ? (result.worthAsking ?? []).map((w) => `If ${w.person ? names.person(w.person) : 'somebody'} could finish ${names.task(w.task)} ${sooner(w.needDays)}, you would give up less. Nobody has asked yet.`) : [],
  };
}

/** Open tasks the date waits for, in the order they are planned. */
export function chain(plan: Plan) {
  const byId = new Map(plan.tasks.map((t) => [t.id, t])), found = new Set<TaskId>();
  const visit = (id: TaskId) => { if (found.has(id) || !byId.has(id)) return; found.add(id); byId.get(id)!.blockedBy.forEach(visit); };
  plan.goal.needs.forEach(visit);
  return plan.tasks.filter((t) => found.has(t.id) && t.status !== 'done').sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}
/** A sensible first try: the longest task that has not started and that would move the date if it were late. */
export function firstTry(plan: Plan): Slip | null {
  const length = (t: Plan['tasks'][number]) => { let n = 1; for (let d = t.start; d < t.end && n < 60; n++) d = addWorkingDays(plan.calendar, addWorkingDays(plan.calendar, d, 1), 0); return n; };
  const best = chain(plan).map((t) => { let late = 0; const held = plan.tasks.some((x) => x.blockedBy.includes(t.id)); try { late = scheduleFor(plan, [{ task: t.id, days: 4 }]).daysLate; } catch { /* A plan the engine can't read says so itself. */ } return { t, late, held, long: length(t) }; })
    .sort((a, b) => Number(b.late > 0 && b.held) - Number(a.late > 0 && a.held) || b.late - a.late || Number(a.t.status === 'doing') - Number(b.t.status === 'doing') || b.long - a.long)[0];
  return best ? { task: best.t.id, days: Math.max(1, Math.round(best.long * 0.8)) } : null;
}
/** The plan as it was before saving, so the page can still explain it after a reload. */
export function before(plan: Plan, edits: JiraEdit[]): Plan {
  return { ...plan, tasks: plan.tasks.map((t) => edits.filter((e) => e.task === t.id && e.from).reduce((x, e) => (e.field === 'start' || e.field === 'end' || e.field === 'owner' ? { ...x, [e.field]: e.from } : x), t)) };
}
export const leaf = (day: string) => { const p = parts(day); return { month: p.month, date: p.date, week: p.week }; };
