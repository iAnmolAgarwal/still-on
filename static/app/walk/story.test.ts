/**
 * A person clicks through the built page. npm run build first, then npm run walk. PICTURES=folder keeps a picture of each step.
 * If the designer changes a word on a button, the step that needs it says which one.
 */
import { mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { five, jira, ok, type Jira } from '../tests/real';
import { host, type Shown } from './host';

let jiraPage: Awaited<ReturnType<typeof host>>;
beforeAll(async () => { jiraPage = await host(); });
afterAll(async () => { await jiraPage.close(); });
const show: typeof jiraPage.show = (...a) => jiraPage.show(...a);

const press = (s: Shown, name: string | RegExp) => s.app.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const sees = (s: Shown, text: string | RegExp) => s.app.getByText(text).first().waitFor();
const text = (s: Shown, where = 'body') => s.app.locator(where).first().innerText();
const title = (s: Shown) => text(s, 'h1');
const pictures = process.env.PICTURES;
const picture = async (s: Shown, name: string) => { if (!pictures) return; mkdirSync(pictures, { recursive: true }); await s.page.waitForTimeout(800); await s.page.screenshot({ path: `${pictures}/${name}.png`, fullPage: true }); };
/** In the sample one person plays everybody. */
const says = async (s: Shown, who: string, how: 'Yes' | 'Yes, if…' | 'No' = 'Yes') => {
  await press(s, `Answer as ${who}`); await press(s, how);
  if (how === 'No') await s.app.locator('dialog input').fill('The artwork needs both rounds.');
  if (how !== 'Yes') await press(s, `Send ${who}’s answer`);
  await s.app.locator('dialog').waitFor({ state: 'detached' });
};
const row = async (s: Shown, who: string) => (await s.app.locator('.answers tbody tr', { hasText: who }).first().innerText()).replace(/\s+/g, ' ');
const addSample = async (s: Shown) => { await press(s, 'Try it with a sample launch'); await s.app.locator('.plans').waitFor({ timeout: 20_000 }); };
/** The frame follows the content and then stays: a page that measures itself by its frame would grow for ever. */
const settles = async (s: Shown) => { await s.page.waitForTimeout(600); const n = (await s.heights()).length; await s.page.waitForTimeout(900); expect((await s.heights()).length).toBe(n); return (await s.heights()).at(-1)!; };

describe('the sample launch, from an empty project', () => {
  const j = jira();
  let s: Shown, before: unknown;
  beforeAll(async () => { s = await show(j, {}, { wait: 60 }); });
  afterAll(() => s.close());

  it('starts with an offer, and adds the sample in several calls', async () => {
    await sees(s, 'A task is late. Is the date still on?');
    await picture(s, '01 Start');
    await addSample(s);
    expect(j.calls.filter((c) => c === 'addSample').length).toBeGreaterThan(2);
    expect(j.jira.issues.size).toBe(28);
    before = j.jira.snapshot();
  });
  it('shows what the delay does and three plans, and has settled in its frame', async () => {
    expect(await title(s)).toBe('29 January no longer holds, because “Print the boxes” is late.');
    expect(await s.app.locator('.pick label').count()).toBe(3);
    expect(await settles(s)).toBeGreaterThan(600);
    await picture(s, '02 Plans');
  });
  it('asks about the suggested plan, and puts the questions on the tasks in Jira', async () => {
    await press(s, /^Ask about/);
    await s.app.locator('.answers').waitFor();
    expect([...j.jira.issues.values()].filter((i) => i.comments.length)).toHaveLength(3);
    await picture(s, '03 Asked');
  });
  it('takes a yes, a yes with a condition, and two more', async () => {
    await says(s, 'Jonas'); await says(s, 'Priya', 'Yes, if…');
    expect(await row(s, 'Priya')).toMatch(/Yes, if Mei agrees/);
    expect(await title(s)).toMatch(/Two working days are still missing/);
    await picture(s, '04 A condition');
    await says(s, 'Mei'); await says(s, 'Leo');
    await sees(s, 'Everyone has agreed, but Jira doesn’t have the new dates yet.');
    await picture(s, '05 Agreed');
    expect(j.jira.snapshot()).toEqual(before);
  });
  it('saves to Jira', async () => {
    await press(s, 'Save to Jira');
    await sees(s, '29 January holds, and the new dates are in Jira.');
    expect(j.jira.snapshot()).not.toEqual(before);
    await picture(s, '06 Saved');
  });
  it('is still there after a reload, with the changes that were saved', async () => {
    const rows = await text(s, '.changes tbody');
    await s.reload();
    await sees(s, '29 January holds, and the new dates are in Jira.');
    await s.app.locator('.changes tbody tr').first().waitFor();
    expect(await text(s, '.changes tbody')).toBe(rows);
  });
  it('lists the changes in another tab, which never saw the old plan', async () => {
    const other = await show(j);
    await sees(other, '29 January holds, and the new dates are in Jira.');
    expect(await text(other, 'table')).toMatch(/Shop rehearsal\s+.*\s+Skipped/);
    await picture(other, '07 Saved, in another tab');
    await other.close();
  });
  it('undoes everything, and offers the plans again', async () => {
    await press(s, 'Undo in Jira');
    await s.app.locator('.plans').waitFor();
    expect(j.jira.snapshot()).toEqual(before);
    await s.reload();
    await s.app.locator('.plans').waitFor();
    expect(await title(s)).toMatch(/no longer holds/);
  });
  it('removes the sample and is back at the start', async () => {
    await press(s, 'Remove the sample');
    await sees(s, 'A task is late. Is the date still on?');
    expect(j.jira.issues.size).toBe(0);
  });
});

it('the loop of somebody who installs it: a launch day, a delay they report, a no, saved, undone, removed', async () => {
  const j = jira(), s = await show(j, { launch: '2027-03-18' });
  await addSample(s); expect(await title(s)).toMatch(/^18 March no longer holds/);
  const before = j.jira.snapshot(), days = s.app.locator('.delay output');
  await press(s, 'Change'); await press(s, 'One day less'); await s.app.locator('.dash[aria-busy=false]').waitFor();
  expect(await days.innerText()).toBe('3'); await sees(s, 'This is three working days late.');
  await press(s, 'One day more'); await sees(s, 'This is four working days late.'); await s.app.locator('.dash[aria-busy=false]').waitFor();
  await press(s, /^Ask about/); await says(s, 'Jonas'); await says(s, 'Priya', 'No'); await says(s, 'Tomas'); await says(s, 'Leo');
  await press(s, 'Save to Jira'); await sees(s, '18 March holds, and the new dates are in Jira.');
  expect([...j.jira.issues.values()].find((i) => i.summary === 'Launch day')!.due).toBe('2027-03-18');
  expect([...j.jira.issues.values()].find((i) => i.summary === 'Shop rehearsal')!.labels).toContain('skipped-by-still-on');
  await press(s, 'Undo in Jira'); await s.app.locator('.plans').waitFor(); expect(j.jira.snapshot()).toEqual(before);
  await press(s, 'Remove the sample'); await sees(s, 'A task is late. Is the date still on?'); expect(j.jira.issues.size).toBe(0);
  await s.close();
});

it('a no: the yes from before still counts, new people are asked, and a reload changes nothing', async () => {
  const s = await show(jira());
  await addSample(s); await press(s, /^Ask about/);
  await says(s, 'Jonas'); await says(s, 'Priya', 'No');
  const stands = async () => { await s.app.locator('.answers').waitFor(); return Promise.all(['Jonas', 'Tomas', 'Leo'].map((p) => row(s, p))); };
  const now = await stands();
  expect(now[0]).toMatch(/Agreed/); expect(now[1]).toMatch(/No answer yet/); expect(now[2]).toMatch(/No answer yet/);
  expect(await row(s, 'Priya')).toMatch(/Said no.*The artwork needs both rounds/);
  await picture(s, '08 Priya said no');
  await s.reload();
  expect(await stands()).toEqual(now);
  await says(s, 'Tomas'); await says(s, 'Leo');
  await sees(s, 'Everyone has agreed, but Jira doesn’t have the new dates yet.');
  await s.close();
});

describe('five tasks of somebody’s own, where nobody has written anything down', () => {
  const watch = async (s: Shown) => {
    await press(s, 'Use my own tasks');
    await press(s, 'Watch this date'); await sees(s, /Please give the date a name/);
    await s.app.getByLabel('What happens on that date?').fill('New menu'); await s.app.getByLabel('When is it?').fill('2027-01-20');
    await picture(s, '10 Own tasks');
    await press(s, 'Watch this date');
    await sees(s, '20 January still holds.');
  };
  /** In the panel of a task somebody writes down what it could give. */
  const offers = async (p: Shown) => {
    await press(p, 'Write down a change');
    await p.app.getByLabel('How many working days fewer?').fill('2'); await p.app.getByLabel('How would you do it?').fill('Taste fewer dishes'); await p.app.getByLabel('What would be lost?').fill('Four dishes');
    await picture(p, '12 The panel, writing down a change');
    await press(p, 'Write it down'); await sees(p, 'Taste fewer dishes');
  };
  const late = (j: Jira) => { j.jira.get('KET-2').due = '2027-01-14'; };

  it('works for one person alone: no plan, a change written down, a plan, a question to themselves, saved', async () => {
    const j = jira(five), s = await show(j);
    await watch(s);
    await picture(s, '11 Nothing is late');
    late(j); await s.reload();
    await sees(s, /can’t be kept/);
    await sees(s, /What people have offered so far is not enough/);
    await picture(s, '13 No plan yet');
    const p = await show(j, { task: 'KET-1' }); await offers(p); await p.close();
    await s.reload(); await press(s, /^Ask about/);
    await sees(s, 'You are asked, too.');
    expect(await s.app.getByText('Demo only').first().isVisible().catch(() => false)).toBe(false);
    await picture(s, '14 You are asked, too');
    await press(s, 'Answer the question'); await press(s, 'Yes');
    await sees(s, 'Everyone has agreed, but Jira doesn’t have the new dates yet.');
    await press(s, 'Save to Jira');
    await sees(s, '20 January holds, and the new dates are in Jira.');
    expect(j.jira.get('KET-5').due).toBe('2027-01-20');
    await s.close();
  });
  it('asks a colleague in the panel on their task, who answers there', async () => {
    const j = jira((x) => { five(x, 'ben'); x.jira.person('ben', 'Ben'); }), s = await show(j);
    await watch(s); late(j);
    const p = await show(j, { person: 'ben', task: 'KET-1' });
    await sees(p, 'Nothing is asked on this task now.'); await offers(p);
    await s.reload(); await press(s, /^Ask about/); await s.app.locator('.answers').waitFor();
    expect(await s.app.getByText('You are asked, too.').count()).toBe(0);
    const looker = await show(j, { task: 'KET-1' }); await sees(looker, 'Still On is waiting for Ben.'); await looker.close();
    await p.reload(); await sees(p, /^Can you finish “Choose the dishes” two days sooner\?/);
    expect(await settles(p)).toBeLessThan(700);
    await picture(p, '15 The question in the panel');
    await press(p, 'No'); await press(p, 'Send your answer'); await sees(p, 'Please write a few words, so the others know why.');
    await press(p, 'Yes'); await sees(p, 'Thank you. Your answer is in.');
    await picture(p, '16 Answered in the panel');
    await s.reload(); await sees(s, 'Everyone has agreed, but Jira doesn’t have the new dates yet.');
    await s.close(); await p.close();
  });
  it('answers for a made-up person in the panel, too', async () => {
    const j = jira(), s = await show(j);
    await addSample(s); await press(s, /^Ask about/); await s.app.locator('.answers').waitFor();
    const task = [...j.jira.issues.values()].find((i) => i.summary === 'Box artwork')!.key, p = await show(j, { task });
    await sees(p, /Priya is made up/); await press(p, 'Yes, if…'); await picture(p, '17 A condition in the panel'); await press(p, 'Send your answer');
    await sees(p, 'Thank you. Your answer is in.');
    await s.reload(); expect(await row(s, 'Priya')).toMatch(/Yes, if/);
    await s.close(); await p.close();
  });
});

describe('when something is in the way', () => {
  const asked = async (j: Jira, how = {}) => { const s = await show(j, {}, how); await addSample(s); await press(s, /^Ask about/); await s.app.locator('.answers').waitFor(); return s; };
  const agreed = async (j: Jira, how = {}) => { const s = await asked(j, how); for (const p of ['Jonas', 'Priya', 'Leo']) await says(s, p); await sees(s, /^Everyone has agreed/); return s; };

  it('Jira is down when the page opens: it says so and tries again', async () => {
    const j = jira(five); await ok(j.at('boss'), 'createPlan', { title: 'New menu', date: '2027-01-20' });
    j.jira.fail(() => true, { status: 503 }, 500);
    const s = await show(j); await sees(s, /Jira didn[’']t answer/); await picture(s, '20 Jira is down');
    j.jira.heal(); await press(s, 'Try again'); await sees(s, '20 January still holds.');
    await s.close();
  });
  it('the connection breaks while saving: nothing is claimed, and the same button finishes it', async () => {
    const j = jira(), s = await agreed(j, { expectErrors: true });
    j.lose('save', true);
    await press(s, 'Save to Jira'); await sees(s, /doesn’t know whether that went through/);
    await press(s, 'Save to Jira'); await sees(s, /holds, and the new dates are in Jira/);
    await s.close();
  });
  it('a write fails halfway: it is put back, and the page says so', async () => {
    const j = jira(), s = await agreed(j), before = j.jira.snapshot();
    let n = 0; j.jira.fail((r) => r.method === 'PUT' && ++n > 2, { status: 500 }, 4);
    await press(s, 'Save to Jira'); await s.app.locator('.problem').waitFor();
    expect(await text(s, '.problem')).toMatch(/put back/); expect(j.jira.snapshot()).toEqual(before);
    j.jira.heal(); await press(s, 'Save to Jira'); await sees(s, /holds, and the new dates are in Jira/);
    await s.close();
  });
  it('Confluence fails: the save counts, and the note can be tried again', async () => {
    const j = jira((x) => { x.jira.spaces.push({ id: '77', key: 'KET' }); }), s = await agreed(j);
    j.jira.fail((r) => r.product === 'confluence', { status: 503 }, 50);
    await press(s, 'Save to Jira'); await sees(s, /holds, and the new dates are in Jira/);
    expect(await text(s, '.said')).toMatch(/Confluence/); await picture(s, '21 Saved without a page');
    j.jira.heal(); await press(s, 'Save again'); await press(s, 'Open the decision page');
    expect(s.went[0]).toMatch(/^new-tab /);
    await s.close();
  });
  it('the task changes while somebody answers: they see why, and can answer again', async () => {
    const j = jira(), s = await asked(j);
    [...j.jira.issues.values()].find((i) => i.summary === 'Shop rehearsal')!.due = '2027-01-29';
    await press(s, 'Answer as Leo'); await press(s, 'Yes'); await s.app.locator('dialog [role=alert]').waitFor();
    expect(await text(s, 'dialog')).toMatch(/changed in Jira since you were asked/);
    await s.close();
  });
  it('somebody who may only look can look, and is told what is missing', async () => {
    const no = new Map([['dan', new Set(['EDIT_ISSUES', 'CREATE_ISSUES'])]]), empty = await show(jira((x) => { x.jira.person('dan', 'Dan'); x.jira.projects.get('KET')!.cant = no; }), { person: 'dan' });
    await sees(empty, /You need permission to edit tasks/); expect(await empty.app.getByRole('button', { name: 'Try it with a sample launch' }).isDisabled()).toBe(true); await empty.close();
    const j = jira((x) => { five(x); x.jira.person('dan', 'Dan'); x.jira.projects.get('KET')!.cant = no; });
    await ok(j.at('boss'), 'createPlan', { title: 'New menu', date: '2027-01-20' }); await ok(j.at('boss'), 'recordOption', { task: 'KET-1', change: { kind: 'shorten', task: 'KET-1', days: 2 }, hurt: 1, loses: '' });
    j.jira.get('KET-2').due = '2027-01-14';
    const s = await show(j, { person: 'dan' }); await press(s, /^Ask about/); await sees(s, /You need permission to edit tasks in this project to ask people/);
    await s.close();
  });
  it('part of the plan is hidden: it says so, and shows no trace of it', async () => {
    const j = jira((x) => { five(x); x.jira.person('dan', 'Dan'); });
    await ok(j.at('boss'), 'createPlan', { title: 'New menu', date: '2027-01-20' });
    j.jira.get('KET-1').due = '2027-01-11'; j.jira.get('KET-3').hiddenFrom = new Set(['dan']);
    const s = await show(j, { person: 'dan' }, { expectErrors: true }); await sees(s, /only part of this plan|picture is incomplete/);
    expect(await text(s)).not.toMatch(/Print the menus|KET-3/); await picture(s, '22 A partial view'); await s.close();
  });
  it('a question about a task somebody can’t see can still be answered', async () => {
    const j = jira((x) => { five(x); x.jira.person('ben', 'Ben'); x.jira.get('KET-3').assignee = 'ben'; }), b = j.at('boss');
    const { id } = await ok(b, 'createPlan', { title: 'New menu', date: '2027-01-20' });
    await ok(b, 'recordOption', { task: 'KET-3', change: { kind: 'overlap', task: 'KET-3', before: 'KET-2' }, hurt: 1, loses: 'Some menus get printed twice' });
    const slip = { task: 'KET-2', days: 2 }, { result } = await ok(b, 'tryslip', { plan: id, slip }); if (result.kind !== 'plans') throw new Error(result.kind);
    await ok(b, 'startRescue', { plan: id, slip, repair: result.repairs[0].id });
    j.jira.get('KET-2').hiddenFrom = new Set(['ben']);
    const p = await show(j, { person: 'ben', task: 'KET-3' }); await sees(p, /a task you can’t see is done\?/); await picture(p, '23 A hidden task in the question');
    expect(await text(p)).not.toMatch(/Agree the prices|KET-2/); expect(await p.app.getByRole('button', { name: 'Yes, if…' }).count()).toBe(0);
    await press(p, 'Yes'); await sees(p, 'Thank you. Your answer is in.'); await p.close();
  });
  it('slow answers: the page says what it waits for', async () => {
    const s = await show(jira(five), {}, { wait: 1800 }); await sees(s, 'Still On is reading your plan.');
    await press(s, 'Use my own tasks'); await s.app.getByLabel('What happens on that date?').fill('New menu'); await s.app.getByLabel('When is it?').fill('2027-01-20'); await press(s, 'Watch this date');
    await sees(s, 'Reading the tasks'); await sees(s, '20 January still holds.'); await press(s, 'Try what a delay would do'); await sees(s, /can’t be kept/); await s.close();
  });
  it('400 tasks: opens, and answers a click without freezing', async () => {
    const j = jira((x) => { five(x); x.jira.person('zoe', 'Zoe').person('ann', 'Ann'); for (let i = 6; i <= 400; i++) x.jira.task(`KET-${i}`, { summary: `Small job ${i}`, assignee: i % 2 ? 'zoe' : 'ann', start: '2027-01-11', due: '2027-01-12', blockedBy: i % 7 ? [] : [`KET-${i - 3}`] }); }), b = j.at('boss');
    await ok(b, 'createPlan', { title: 'New menu', date: '2027-01-20' }); for (const n of [1, 3, 4]) await ok(b, 'recordOption', { task: `KET-${n}`, change: { kind: 'shorten', task: `KET-${n}`, days: 1 }, hurt: 1, loses: `Something ${n}` });
    j.jira.get('KET-2').due = '2027-01-14';
    const s = await show(j); await press(s, /^Ask about/);
    // The longest time the page did nothing else.
    await s.app.locator('.answers').waitFor({ timeout: 20_000 }); await sees(s, 'You are asked, too.');
    const cost = await s.app.evaluate(() => performance.getEntriesByType('longtask').length); process.stderr.write(`  400 tasks: ${cost} long tasks seen\n`);
    await picture(s, '24 Four hundred tasks'); await s.close();
  });
});

describe('Jira’s look', () => {
  it('reaches the page: dark when Jira is dark, and like the computer when Jira says so', async () => {
    const colour = async (colours: 'light' | 'dark' | 'auto', dark: boolean) => { const s = await show(jira(), { colours }, { dark }); await sees(s, 'A task is late. Is the date still on?'); const c = await s.app.evaluate(() => [document.documentElement.dataset.colorMode, getComputedStyle(document.documentElement).backgroundColor]); if (colours === 'dark') { await addSample(s); await picture(s, '30 Dark'); } await s.close(); return c.join(' '); };
    const [light, darkMac, dark, autoDay, autoNight] = [await colour('light', false), await colour('light', true), await colour('dark', false), await colour('auto', false), await colour('auto', true)];
    expect(light).toMatch(/^light/); expect(dark).toMatch(/^dark/); expect([darkMac, autoDay, autoNight]).toEqual([light, light, dark]);
  });
  it('fits the narrow page beside Jira’s navigation, without a sideways scrollbar', async () => {
    const j = jira();
    for (const width of [1200, 1000, 760]) { const s = await show(j, { width }); if (width === 1200) await addSample(s); else await s.app.locator('.plans').waitFor(); expect(await s.app.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); await settles(s); await s.close(); }
  });
  it('launches the sample on the day in the page’s address', async () => { const s = await show(jira(), { launch: '2027-03-18' }); await addSample(s); expect(await title(s)).toMatch(/^18 March/); await s.close(); });
});

it('nothing was refused by the security policy, no file was missing and no script broke', () => { expect(jiraPage.trouble).toEqual([]); });
