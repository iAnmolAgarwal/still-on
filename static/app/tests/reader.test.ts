/** Who the sentences speak to: the reader is "you", whoever they are, and everybody else has a name. */
import { expect, it } from 'vitest';
import type { Answer, Rescue } from '../src/look/core';
import { openRows, factsOf, peopleOf } from '../src/look/dash/model';
import { afterNo, everyone, happened, needsOf, sinceWhen } from '../src/look/dash/say';
import { namesOf } from '../src/look/words';
import { five, jira, ok, type Jira } from './real';

/** Bo reports that a task is late and asks whoever has the first and the third task. */
async function asked(first: string, third: string) {
  const j = jira((x) => { x.jira.person('ben', 'Ben').person('ann', 'Ann'); five(x); x.jira.get('KET-1').assignee = first; x.jira.get('KET-3').assignee = third; }), b = j.at('boss');
  const { id: plan } = await ok(b, 'createPlan', { title: 'New menu', date: '2027-01-20' });
  for (const task of ['KET-1', 'KET-3']) await ok(b, 'recordOption', { task, change: { kind: 'shorten', task, days: 1 }, hurt: 1, loses: 'a dish' });
  const slip = { task: 'KET-2', days: 2 }, { result } = await ok(b, 'tryslip', { plan, slip }); if (result.kind !== 'plans') throw new Error(result.kind);
  return { j, plan, rescue: (await ok(b, 'startRescue', { plan, slip, repair: result.repairs[0].id })).rescue };
}
async function reads(j: Jira, plan: string, me: string) {
  const { plan: p, rescue, asker } = await ok(j.at(me), 'readPlan', { plan }), r = rescue!, n = namesOf(p, r.log, asker), names = { ...n, me, myName: n.person(me) };
  const rows = peopleOf(factsOf(p, [r.slip], r.chosen, r.options, r.answers, true)), waits = [...new Set(openRows(rows).map((x) => x.person))];
  return { names, rows, since: sinceWhen(r, waits, names).replace(/ (at \d\d:\d\d|on \d+ \w+)/g, ' …'), log: happened(r, names, waits).map((e) => e.text).reverse(), no: afterNo(r, rows, names) };
}
const says = async (j: Jira, r: Rescue, person: string, task: string, said: object) => (await ok(j.at(person), 'answer', { rescue: r.id, version: r.version, answer: { option: r.options.find((o) => o.change.task === task)!.id, person, at: '', ...said } as Answer })).rescue;

it('somebody who tests alone is never told to wait for themselves', async () => {
  const { j, plan } = await asked('boss', 'boss'), me = await reads(j, plan, 'boss');
  expect(me.log).toEqual(['You reported the delay.', 'You have a question to answer.']);
  expect(me.since).toBe('You got your question ….');
});
it('one of several people asked reads their own part as theirs', async () => {
  const { j, plan } = await asked('boss', 'ben'), me = await reads(j, plan, 'boss');
  expect(me.log).toEqual(['You reported the delay.', 'You asked Ben, and you have a question to answer, too.']);
  expect(me.since).toBe('You asked Ben ….');
});
it('a colleague reads who reported and asked', async () => {
  const { j, plan } = await asked('boss', 'ben'), ben = await reads(j, plan, 'ben');
  expect(ben.log).toEqual(['Bo reported the delay.', 'Bo asked you, and Bo has a question to answer, too.']);
  expect(ben.since).toBe('Bo asked you ….');
});
it('answers and reminders name the reader as "you", too', async () => {
  const { j, plan, rescue } = await asked('ann', 'ben');
  j.clock.now += 2 * 3_600_000;
  const r = await ok(j.at('boss'), 'remind', { rescue: rescue.id, version: rescue.version });
  await says(j, r, 'ben', 'KET-3', { verdict: 'yes' });
  expect((await reads(j, plan, 'ben')).log).toEqual(['Bo reported the delay.', 'Bo asked Ann and you.', expect.stringMatching(/^Bo reminded Ann and you\.$/), 'You said yes.']);
  expect((await reads(j, plan, 'boss')).log.slice(2)).toEqual([expect.stringMatching(/^You reminded (Ann and Ben|Ben and Ann)\.$/), 'Ben said yes.']);
});
it('the verb fits: Mei agrees, you agree, Mei and Leo agree', () => {
  const names = { today: '2027-01-04', me: 'me', task: (t: string) => t, person: (p: string | null | undefined) => ({ mei: 'Mei', leo: 'Leo', me: 'Sam' })[p!] ?? 'someone' };
  const on = (...ids: string[]) => needsOf({ needs: [{ status: 'waiting', people: ids.map((id) => ({ id, yes: false })) }] } as never, names).join(' ');
  expect([on('mei'), on('me'), on('me', 'leo')]).toEqual(['Mei agrees', 'you agree', 'Leo and you agree']);
  expect(everyone(['me', 'mei', 'me'], names)).toBe('Mei and you');
});
it('names whoever asked even if they have no task in the plan, and has a sentence without a name', async () => {
  const { j, plan } = await asked('ann', 'ben'), alone = async () => { for (const i of j.jira.issues.values()) if (i.assignee === 'boss') i.assignee = 'ann'; return reads(j, plan, 'ben'); };
  expect((await alone()).log).toEqual(['Bo reported the delay.', 'Bo asked Ann and you.']);
  const { plan: p } = await ok(j.at('ben'), 'readPlan', { plan }), nameless = { ...p, people: [...p.people, { id: 'boss', name: 'Someone' }] };
  expect(namesOf(nameless, [], { id: 'boss', name: 'Bo' }).person('boss')).toBe('Bo');
  expect(namesOf({ ...p, people: [...p.people, { id: 'boss', name: 'Bo in Jira' }] }, [], { id: 'boss', name: 'Bo' }).person('boss')).toBe('Bo in Jira');
  j.jira.people.delete('boss');
  expect((await reads(j, plan, 'ben')).log).toEqual(['Someone reported the delay.', 'Someone asked Ann and you.']);
});
