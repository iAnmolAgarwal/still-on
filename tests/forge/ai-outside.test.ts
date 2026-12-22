/** An agent outside Jira: no project is open, replies are chained, and somebody asks "what if?". */
import { describe, expect, it } from 'vitest';
import * as ai from '../../src/ai';
import { handle } from '../../src/calls';
import { allAgree, asking, launch, ok, problem, say } from './launch';

const slip = { task: 'print brochures', workingDaysLate: 2 };
type L = Awaited<ReturnType<typeof launch>>;
const outside = (l: L, person = 'boss') => l.as(person, null, 'ai');
const sample = async () => {
  const l = await launch();
  let plan = '';
  for (let made = 0, total = 1; made < total;) ({ plan, made, total } = await ok('addSample', l.as('boss'), { projectKey: 'KET' }));
  return { ...l, plan };
};
const boxes = { task: 'Print the boxes', workingDaysLate: 4 };
const ACTED = /search|bulkfetch|permissions\/check/;

describe('An agent outside Jira', () => {
  it('finds the only plan the person can open, without a project', async () => {
    const l = await launch();
    expect(await ai.checkSlip(outside(l), slip)).toMatchObject({ ok: true, projectKey: 'KET', planTitle: 'Autumn launch', taskKey: 'KET-2' });
    expect(await ai.readRescue(outside(l), {})).toMatchObject({ ok: true, projectKey: 'KET' });
  });

  it('gets several plans as choices, and hears nothing about a project this person cannot open', async () => {
    const l = await launch(({ jira }) => { jira.project('SEC', { hiddenFrom: new Set(['dan']) }); jira.task('SEC-1', { summary: 'Sign', assignee: 'boss', start: '2027-01-05', due: '2027-01-06' }); });
    await ok('createPlan', l.as('boss', 'SEC'), { title: 'Secret merger', date: '2027-01-15' });
    expect(await ai.checkSlip(outside(l), slip)).toMatchObject({ ok: false, choices: [expect.stringContaining('Autumn launch'), expect.stringContaining('Secret merger')] });
    // A key or a title is enough to tell them apart.
    expect(await ai.checkSlip(outside(l), { ...slip, task: 'KET-2' })).toMatchObject({ ok: true, projectKey: 'KET' });
    expect(await ai.readRescue(outside(l), { plan: 'merger' })).toMatchObject({ ok: true, projectKey: 'SEC' });
    const dan = await ai.checkSlip(outside(l, 'dan'), slip);
    expect(dan).toMatchObject({ ok: true, projectKey: 'KET' });
    expect(JSON.stringify([dan, await ai.readRescue(outside(l, 'dan'), { plan: 'merger' })])).not.toMatch(/SEC|Secret/);
  });

  it('is told where else a plan is when the project has none, and what to ask when there is no plan at all', async () => {
    const l = await launch();
    l.jira.project('NEW');
    expect(await ai.checkSlip(l.as('boss', 'NEW', 'ai'), slip)).toMatchObject({ ok: false, problem: expect.stringContaining('NEW has no Still On plan yet'), next: expect.stringContaining('Do not answer for one of those'), choices: [expect.stringContaining('project KET')] });
    l.jira.projects.get('KET')!.hiddenFrom.add('dan');
    const reply = await ai.checkSlip(outside(l, 'dan'), slip);
    expect(reply).toMatchObject({ ok: false, problem: 'Still On found no plan that this person can open.', next: expect.stringContaining('projectKey') });
    expect(JSON.stringify(reply)).not.toContain('Autumn');
  });

  it('can pass on every field as it came, also the name of the task', async () => {
    const l = await launch();
    const check: any = await ai.checkSlip(outside(l), { task: 'KET-2', workingDaysLate: 2 });
    for (const task of [check.taskKey, check.lateTask, 'ket-2']) {
      expect(await ai.listRepairs(l.as('boss', check.projectKey, 'ai'), { plan: check.plan, task, workingDaysLate: check.workingDaysLate }), task).toMatchObject({ ok: true, taskKey: 'KET-2', repairs: [expect.objectContaining({ proposal: expect.stringMatching(/^[0-9a-f]{12}$/) })] });
    }
  });

  it('finds a task by the words people use, and asks when they fit two', async () => {
    const l = await sample();
    for (const [said, title] of [['printer', 'Print the boxes'], ['printing the boxes', 'Print the boxes'], ['packing the kettles', 'Pack 500 kettles'], ['the delivery', 'Deliver to shops']] as const) {
      expect(await ai.checkSlip(outside(l), { plan: l.plan, task: said, workingDaysLate: 1 }), said).toMatchObject({ ok: true, lateTask: expect.stringContaining(title), taskWasFoundBy: expect.any(String) });
    }
    expect(await ai.checkSlip(outside(l), { plan: l.plan, task: 'shop page', workingDaysLate: 1 })).toMatchObject({ ok: false, problem: 'More than one open task fits.' });
    expect(await ai.checkSlip(outside(l), { plan: l.plan, task: 'rocket', workingDaysLate: 1 })).toMatchObject({ ok: false, problem: 'No open task in this plan fits.' });
  });

  it('hears how the plan stands when nobody names a delay', async () => {
    const l = await launch();
    for (const asked of [{}, { workingDaysLate: 0 }]) expect(await ai.checkSlip(outside(l), asked)).toMatchObject({ ok: true, dateHolds: true, finishesNow: '2027-01-15', nothingKnownToBeLate: true });
    expect(await ai.checkSlip(outside(l), { task: 'KET-2', workingDaysLate: 0 })).toMatchObject({ ok: true, dateHolds: true });
    expect(await ai.readRescue(outside(l), {})).toMatchObject({ ok: true, rescue: null, dateHolds: true, finishesNow: '2027-01-15' });
    l.jira.get('KET-1').due = '2027-01-08';
    l.jira.get('KET-5').due = '2027-01-13';
    // Both delays count, and both are named.
    expect(await ai.checkSlip(outside(l), {})).toMatchObject({ ok: true, dateHolds: false, taskKey: 'KET-1', alsoCountedAsLate: [expect.stringContaining('KET-5')] });
  });

  it('is told how late one task can get, which is not the same as the days left at the end', async () => {
    const l = await launch();
    const check: any = await ai.checkSlip(outside(l), { task: 'KET-5', workingDaysLate: 1 });
    expect(check).toMatchObject({ dateHolds: true, thisTaskCanBeLateBy: '3 working days' });
    expect(await ai.checkSlip(outside(l), { task: 'KET-5', workingDaysLate: 3 })).toMatchObject({ dateHolds: true });
    expect(await ai.checkSlip(outside(l), { task: 'KET-5', workingDaysLate: 4 })).toMatchObject({ dateHolds: false });
  });

  it('hears about another date that the delay breaks, also when this one holds', async () => {
    const l = await sample();
    const stand = { plan: l.plan, task: 'build the fair stand' };
    const fine: any = await ai.checkSlip(outside(l), { ...stand, workingDaysLate: 1 });
    const most = Number.parseInt(fine.thisTaskCanBeLateBy, 10);
    expect(await ai.checkSlip(outside(l), { ...stand, workingDaysLate: most })).not.toHaveProperty('otherDatesThisBreaks');
    for (const ask of [ai.checkSlip, ai.listRepairs]) expect(await ask(outside(l), { ...stand, workingDaysLate: most + 1 })).toMatchObject({ dateHolds: true, otherDatesThisBreaks: [expect.stringMatching(/^"Kitchen fair" on 2027-\d\d-\d\d: 1 working day late$/)], next: expect.stringContaining('otherDatesThisBreaks') });
  });

  it('gets the addresses to click, and names in words where Jira gives none', async () => {
    const l = await launch();
    const rescue = await asking(l);
    const page = 'https://kettle.example.com/jira/software/projects/KET/apps/still-on/test';
    expect(await ai.readRescue(outside(l), {})).toMatchObject({ whereToClick: { stillOnPage: page, tasksWithAnOpenQuestion: [{ person: 'Ben', taskKey: 'KET-2', open: 'https://kettle.example.com/browse/KET-2' }] } });
    await allAgree(l, rescue);
    const agreed: any = await ai.readRescue(outside(l), {});
    expect(agreed.whereToClick).toEqual({ stillOnPage: page });
    const cut = await launch();
    await asking(cut);
    cut.jira.fail((r) => r.path.includes('serverInfo'), { status: 404 }, 9);
    expect(await ai.readRescue(outside(cut), {})).toMatchObject({ ok: true, whereToClick: { stillOnPage: 'Still On in the menu of the Jira project', tasksWithAnOpenQuestion: [{ open: 'KET-2' }] } });
  });

  it('gets each answer in fields, and a condition never as a plain yes', async () => {
    const l = await launch();
    const first = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'counter', offer: { change: l.options.print.change, hurt: 2, loses: '', onlyWith: [l.options.pack.id] } });
    const detail = async () => ((await ai.readRescue(outside(l), {})) as any).answersInDetail;
    expect(await detail()).toEqual([{ person: 'Ben', verdict: 'yes, if', changeId: expect.any(String), change: 'doing KET-2 "Print brochures" in 2 working days less', onlyIf: [{ person: 'Cara', to: 'doing KET-3 "Pack the boxes" in 1 working day less', status: 'has not answered' }], conditionIsOpen: true, stillInPlan: true }]);
    await say(l, first.rescue, 'cara', l.options.pack.id, { verdict: 'no', reason: 'No hands' });
    expect((await detail())[0]).toMatchObject({ verdict: 'yes, if', onlyIf: [{ person: 'Cara', status: 'said no' }], conditionIsOpen: false, stillInPlan: false });
  });

  it('can say in one call whether it is still on, after the plan was saved', async () => {
    const l = await launch();
    const agreed = await allAgree(l, await asking(l));
    expect(await ai.readRescue(outside(l), {})).toMatchObject({ finishesWithoutChanges: '2027-01-19', finishesOnceSaved: '2027-01-15' });
    await ok('save', l.as('boss'), { rescue: agreed.id, version: agreed.version });
    expect(await ai.readRescue(outside(l), {})).toMatchObject({ stage: 'saved in Jira', dateHolds: true, finishesNow: '2027-01-15', next: expect.stringContaining('the date holds') });
    expect(await ai.checkSlip(outside(l), {})).toMatchObject({ ok: true, dateHolds: true, finishesNow: '2027-01-15' });
    l.jira.get('KET-3').due = '2027-01-20';
    expect(await ai.readRescue(outside(l), {})).toMatchObject({ dateHolds: false, next: expect.stringContaining('does not hold any more') });
  });

  it('is told not to go around the people who were asked with another Jira tool', async () => {
    const l = await launch();
    const rescue = await asking(l);
    for (const reply of [await ai.readRescue(outside(l), {}), await ai.listRepairs(outside(l), slip)] as any[]) expect(reply.next).toContain('with another Jira tool');
    // And the reason it gives is true.
    await say(l, rescue, 'ben', l.options.print.id, { verdict: 'yes' });
    l.jira.get('KET-2').due = '2027-01-11';
    const { version } = (await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!;
    expect(JSON.stringify(await problem('save', l.as('boss'), { rescue: rescue.id, version }))).toContain("An earlier yes no longer counts");
  });

  it('names other tools so that an ending such as _development does no harm', async () => {
    const l = await sample();
    const list: any = await ai.listRepairs(outside(l), { ...boxes, plan: l.plan });
    for (const { next } of [list, await ai.checkSlip(outside(l), { ...boxes, plan: l.plan })] as any[]) expect(next.replace(/the tool that starts with still-on-/g, '')).not.toContain('still-on-');
  });
});

describe('"What if somebody says no?"', () => {
  it('is calculated before anybody is asked, and asks nobody', async () => {
    const l = await sample();
    const list: any = await ai.listRepairs(outside(l), { ...boxes, plan: l.plan });
    const before = l.jira.log.length;
    const reply: any = await ai.whatIf(outside(l), { ...boxes, plan: l.plan, repair: list.repairs[0].repair, person: 'Priya' });
    expect(reply).toMatchObject({ ok: true, ifThisPersonSaysNo: 'Priya', peopleAlreadyAsked: false, dateCanStillBeMade: true, planNow: { totalHurt: 3, money: '640 EUR' }, planThen: { peopleToAsk: expect.arrayContaining(['Tomas']) }, onlyCalculated: expect.stringContaining('no answer was stored') });
    expect(reply.peopleNotAskedYet).toContain('Tomas');
    // Only what is in the list can be started, and an agent that offers something else would be refused.
    expect(list.repairs.map((r: any) => r.repair)).not.toContain(reply.planThen.repair);
    expect(reply.next).toContain('do not offer to start with it');
    expect(reply.changesThatWouldFallAway).toEqual([expect.stringContaining('Box artwork')]);
    expect(l.jira.log.slice(before).filter((r) => r.method !== 'GET' && !ACTED.test(r.path))).toEqual([]);
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toBeNull();
  });

  it('counts the answers that exist already, and gives what a real no then gives', async () => {
    const l = await sample();
    const list: any = await ai.listRepairs(outside(l), { ...boxes, plan: l.plan });
    await ai.startAsking(outside(l), { ...boxes, plan: l.plan, repair: list.repairs[0].repair, proposal: list.repairs[0].proposal, personConfirmed: true });
    const now = async () => (await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!;
    const van = (await now()).options.find((o) => o.id === 'express-van')!;
    const art = (await now()).options.find((o) => o.id === 'artwork-sooner')!;
    const answer = async (option: string, person: string, said: object) => { const r = await now(); await ok('answer', l.as('boss'), { rescue: r.id, version: r.version, answer: { option, person, at: '', ...said } as never }); };
    await answer(van.id, van.ask[0]!, { verdict: 'yes' });
    const stored = JSON.stringify(await now());
    const guess: any = await ai.whatIf(outside(l), { plan: l.plan, person: 'priya' });
    expect(guess).toMatchObject({ ok: true, peopleAlreadyAsked: true, dateCanStillBeMade: true, onlyCalculated: expect.any(String) });
    expect(guess.planThen.peopleToAsk).not.toContain('Jonas');
    expect(guess.yesThatWouldStillCount).toEqual(['Jonas']);
    // The change alone gives the same.
    expect(((await ai.whatIf(outside(l), { plan: l.plan, change: art.id })) as any).planThen).toEqual(guess.planThen);
    expect(JSON.stringify(await now())).toBe(stored);
    await answer(art.id, art.ask[0]!, { verdict: 'no', reason: 'No' });
    expect((await now()).chosen!.id).toBe(guess.planThen.repair);
  });

  it('takes back a yes with a condition, and what hangs on it', async () => {
    const l = await launch();
    await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'counter', offer: { change: l.options.print.change, hurt: 2, loses: '', onlyWith: [l.options.pack.id] } });
    const [ben, cara]: any[] = [await ai.whatIf(outside(l), { person: 'Ben' }), await ai.whatIf(outside(l), { person: 'Cara' })];
    expect(ben).toMatchObject({ ok: true, changesThatWouldFallAway: [expect.stringContaining('Print brochures')], answerSoFar: [expect.stringContaining('if Cara agrees')] });
    // Without Cara's part, Ben's offer is gone too.
    expect(cara.planThen.changes.map((c: any) => c.changeId)).toEqual([l.options.together.id]);
    const now = (await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!;
    await say(l, now, 'ben', l.options.print.id, { verdict: 'no', reason: 'No' });
    expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue!.chosen!.id).toBe(ben.planThen.repair);
  });

  it('says so when the plan does not need that person, and asks when it is unclear who is meant', async () => {
    const l = await launch();
    expect(await ai.whatIf(outside(l), { ...slip, person: 'Dan' })).toMatchObject({ ok: true, makesNoDifference: true });
    expect(await ai.whatIf(outside(l), { ...slip, person: 'Zoe' })).toMatchObject({ ok: false, choices: expect.arrayContaining(['Ben']) });
    expect(await ai.whatIf(outside(l), slip)).toMatchObject({ ok: false, problem: expect.stringContaining('whose no') });
    expect(await ai.whatIf(outside(l), { person: 'Ben' })).toMatchObject({ ok: false, next: expect.stringContaining('Do not guess') });
    expect(await ai.whatIf(outside(l), { ...slip, change: 'nothing' })).toMatchObject({ ok: false, problem: 'None of the listed repairs has a change with that id.' });
  });
});

describe('A late task that this person cannot see', () => {
  it('stays unnamed in every answer, before and while people are asked', async () => {
    const l = await launch();
    l.jira.get('KET-1').hiddenFrom = new Set(['dan']);
    const everything = async () => {
      const dan = outside(l, 'dan'), all: any[] = [await ai.readRescue(dan, {}), await ai.checkSlip(dan, slip), await ai.listRepairs(dan, slip)];
      for (const person of ['Ben', 'Cara', 'Anna', 'Dan']) all.push(await ai.whatIf(dan, { person }), await ai.whatIf(dan, { ...slip, person }));
      return [...all, await ok('readPlan', l.as('dan'), { plan: l.plan }), await handle('whatIf', l.as('dan'), { plan: l.plan })];
    };
    const before = JSON.stringify(await everything());
    const rescue = await asking(l);
    const during = JSON.stringify(await everything());
    expect((await ai.whatIf(outside(l), { person: 'Ben' }) as any).taskKey).toBe('KET-1');
    await allAgree(l, rescue);
    const after = JSON.stringify(await everything());
    for (const said of [before, during, after]) expect(said).not.toMatch(/KET-1\b|Design brochures/);
    expect(during).toContain("a task this person can't see is 2 working days late");
    expect(during).toContain('incomplete');
  });
});
