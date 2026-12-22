/** A person clicks through the built page. npm run build first, then npm run walk. PICTURES=folder keeps a picture of each step. */
import { mkdirSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Site } from '../../../tests/forge/fake';
import { five, jira, ok, type Jira } from '../tests/real';
import { host, type Shown } from './host';

let jiraPage: Awaited<ReturnType<typeof host>>;
beforeAll(async () => { jiraPage = await host(); });
afterAll(async () => { await jiraPage.close(); });
const show: typeof jiraPage.show = (...a) => jiraPage.show(...a);

const press = (s: Shown, name: string | RegExp) => s.app.getByRole('button', { name, exact: typeof name === 'string' }).first().click();
const sees = (s: Shown, text: string | RegExp) => s.app.getByText(text).first().waitFor();
const text = async (s: Shown, where = 'body') => (await s.app.locator(where).first().innerText()).replace(/\s+/g, ' ');
const title = (s: Shown) => text(s, 'h1');
const pictures = process.env.PICTURES;
/** Every text on the screen against what lies behind it. 4.5 is what WCAG asks of small text, and here it holds for all of it. */
const faint: string[] = [];
const contrast = (s: Shown) => s.app.evaluate(() => {
  type C = [number, number, number, number];
  const probe = document.body.appendChild(document.createElement('i')), style = getComputedStyle(document.documentElement);
  const read = (c: string): C => { const n = c.match(/[\d.]+/g)!.map(Number), k = c.startsWith('color(') ? 255 : 1; return [n[0] * k, n[1] * k, n[2] * k, n[3] ?? 1]; };
  const named = (name: string): C => { probe.style.color = style.getPropertyValue(`--${name}`); return read(getComputedStyle(probe).color); };
  const over = (a: C, b: C): C => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1) as C;
  const light = (c: C) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const ratio = (a: C, b: C) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  /** The strip of dawn along the top edge, as far as the page colour lets it through at this height. */
  const dawn = (y: number): C[] => { const at = [[0, 0], [137, 0.46], [274, 0.86], [380, 1]], i = at.findIndex(([h]) => y <= h), cover = i < 0 ? 1 : i === 0 ? 0 : at[i - 1][1] + (at[i][1] - at[i - 1][1]) * (y - at[i - 1][0]) / (at[i][0] - at[i - 1][0]); return ['dawn-1', 'dawn-2', 'dawn-3'].map((n) => over([...named('page').slice(0, 3), cover] as C, named(n))); };
  const behind = (e: Element | null, y: number): C[] => {
    if (!e) return [named('page')];
    if (e.matches('.btn.main:enabled')) return [named('go'), named('go-low')];
    if (e.matches('.felt')) { const c = named(['late', 'yes', 'if'].find((x) => e.classList.contains(x)) ?? (e.classList.contains('waiting') ? 'wait' : 'wool')), by = /brightness\(([\d.]+)\)/.exec(getComputedStyle(e, '::before').filter); return [c.map((v, i) => (i < 3 ? Math.min(255, v * Number(by?.[1] ?? 1)) : v)) as C]; }
    const c = read(getComputedStyle(e).backgroundColor); if (c[3] === 1) return [c];
    // It shines through the glass cards.
    return (e.matches('body') ? dawn(y) : behind(e.parentElement, y)).map((b) => over(c, b));
  };
  const bad: string[] = [], top = document.querySelector('dialog[open]') ?? document.body;
  const check = (e: Element, colour: string, what: string) => { const worst = Math.min(...behind(e, e.getBoundingClientRect().top + scrollY).map((b) => ratio(over(read(colour), b), b))); if (worst < 4.5) bad.push(`${worst.toFixed(2)} "${what.trim().slice(0, 40)}"`); };
  for (const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT); walk.nextNode();) { const t = walk.currentNode.textContent!, e = walk.currentNode.parentElement!; if (t.trim() && !e.closest('.hear, option, title') && e.checkVisibility()) check(e, getComputedStyle(e).color, t); }
  for (const e of top.querySelectorAll('input:not([type=radio],[type=checkbox])')) check(e, getComputedStyle(e, (e as HTMLInputElement).value ? null : '::placeholder').color, `field: ${(e as HTMLInputElement).placeholder}`);
  probe.remove(); return bad;
});
const picture = async (s: Shown, name: string, wait = 800) => { faint.push(...(await contrast(s)).map((x) => `${name}: ${x}`)); if (!pictures) return; mkdirSync(pictures, { recursive: true }); await s.page.waitForTimeout(wait); const f = s.page.locator('#app'); await f.screenshot({ path: `${pictures}/${name}.png` }); };

/**
 * The designer's screens are told apart by their parts, not by their words, so that a better sentence breaks nothing here.
 * Words are only checked where the fact in them matters: a date, a name, a task.
 */
const at = {
  start: (s: Shown) => sees(s, 'Find out if your date is still on.'), plans: (s: Shown) => s.app.locator('main.choose[aria-busy=false] .plans').waitFor({ timeout: 20_000 }),
  noPlan: (s: Shown) => s.app.locator('main.choose[aria-busy=false] .ideas').waitFor(), asked: (s: Shown) => s.app.locator('main.asked .answers').waitFor(),
  agreed: (s: Shown) => s.app.locator('main.asked .changes tbody tr').first().waitFor(), saved: (s: Shown) => s.app.locator('main.asked .jira.saved').waitFor(),
  answered: (s: Shown) => s.app.locator('.panel h1[role=status]').waitFor(),
};
/** The one big button, whatever it says at the moment. */
const next = async (s: Shown) => { await s.app.locator('.next .btn.main:enabled').click(); };
const undo = (s: Shown) => s.app.locator('.next .btn.ghost').click();
const lateDate = (s: Shown) => text(s, '.tile.loud dd b');
type How = 'yes' | 'if' | 'no';
/** The three answers stand in this order, in the window and in the panel. "Yes, if" is left out when nothing can be tied to it. */
const reply = async (s: Shown, inside: string, how: How, why = 'The artwork needs both rounds.') => {
  const three = s.app.locator(`${inside} .three .btn`);
  await (how === 'yes' ? three.first() : how === 'no' ? three.last() : three.nth(1)).click();
  if (how === 'no') await s.app.locator(`${inside} form input`).fill(why);
  if (how !== 'yes') await s.app.locator(`${inside} form button[type=submit]`).click();
};
/** In the sample one person plays everybody. */
const says = async (s: Shown, who: string, how: How = 'yes') => { await s.app.locator('.demo .btn', { hasText: who }).click(); await reply(s, 'dialog', how); await s.app.locator('dialog').waitFor({ state: 'detached' }); };
const row = async (s: Shown, who: string) => (await s.app.locator('.answers tbody tr', { has: s.app.locator('.person', { hasText: who }) }).first().innerText()).replace(/\s+/g, ' ');
const sign = (s: Shown, who: string) => s.app.locator('.answers tbody tr', { has: s.app.locator('.person', { hasText: who }) }).first().locator('.badge').getAttribute('class');
const addSample = async (s: Shown) => { await press(s, 'Try it with a sample launch'); await at.plans(s); };
/** The frame follows the content and then stays: a page that measures itself by its frame would grow for ever. */
const settles = async (s: Shown) => { await s.page.waitForTimeout(600); const n = (await s.heights()).length; await s.page.waitForTimeout(900); expect((await s.heights()).length).toBe(n); return (await s.heights()).at(-1)!; };
const issue = (j: Jira, summary: string) => [...j.jira.issues.values()].find((i) => i.summary === summary)!;

describe('the sample launch, from an empty project', () => {
  const j = jira();
  let s: Shown, before: unknown;
  beforeAll(async () => { s = await show(j, {}, { wait: 60 }); });
  afterAll(() => s.close());

  it('starts with an offer, and adds the sample in several calls', async () => {
    await at.start(s); await picture(s, '01 The start page');
    await press(s, 'Try it with a sample launch'); await sees(s, 'Your sample launch is on its way.'); await at.plans(s);
    expect(j.calls.filter((c) => c === 'addSample').length).toBeGreaterThan(2);
    expect(j.jira.issues.size).toBe(28);
    before = j.jira.snapshot();
  });
  it('shows what the delay does and three plans, and has settled in its frame', async () => {
    expect([await lateDate(s), await s.app.locator('.pick label').count()]).toEqual(['Thu 4 February', 3]);
    expect(await settles(s)).toBeGreaterThan(600);
    await picture(s, '40 Plans');
  });
  it('asks about the suggested plan, and puts the questions on the tasks in Jira', async () => {
    await next(s); await at.asked(s);
    expect([...j.jira.issues.values()].filter((i) => i.comments.length)).toHaveLength(3);
    await picture(s, '41 Asked');
  });
  it('takes a yes, a yes with a condition, and two more', async () => {
    await s.app.locator('.demo .btn', { hasText: 'Jonas' }).click(); expect(await text(s, 'dialog')).toMatch(/How Send the kettles by express van\. What it takes It costs €640\./); await picture(s, '53 Answer as Jonas'); await reply(s, 'dialog', 'yes'); await s.app.locator('dialog').waitFor({ state: 'detached' });
    await says(s, 'Priya', 'if');
    expect(await sign(s, 'Priya')).toMatch(/\bif\b/); expect(await row(s, 'Priya')).toMatch(/Mei/); expect(await sign(s, 'Mei')).toMatch(/waiting/);
    expect(await lateDate(s)).toBe('Tue 2 February');
    await picture(s, '42 A condition');
    await says(s, 'Mei'); await says(s, 'Leo'); await at.agreed(s);
    expect(await lateDate(s)).toBe('Fri 29 January');
    await picture(s, '43 Agreed');
    expect(j.jira.snapshot()).toEqual(before);
  });
  it('can drop the agreed plan after one question, and ask again', async () => {
    const link = s.app.locator('.next p .btn');
    await link.first().click(); await sees(s, /Do you want to drop this plan\?/); await picture(s, '52 Dropping the agreed plan'); await link.last().click(); await at.agreed(s);
    await link.first().click(); await link.first().click(); await at.plans(s); expect(j.jira.snapshot()).toEqual(before);
    await next(s); await at.asked(s); for (const p of ['Jonas', 'Priya', 'Leo']) await says(s, p); await at.agreed(s);
  });
  it('saves to Jira', async () => {
    await next(s); await at.saved(s);
    expect(j.jira.snapshot()).not.toEqual(before);
    await picture(s, '44 Saved');
  });
  it('is still there after a reload, with the changes that were saved', async () => {
    const rows = await text(s, '.changes tbody');
    await s.reload(); await at.saved(s); await s.app.locator('.changes tbody tr').first().waitFor();
    expect(await text(s, '.changes tbody')).toBe(rows);
  });
  it('lists the changes in another tab, which never saw the old plan', async () => {
    const other = await show(j);
    await sees(other, 'You’re still on for 29 January. The new dates are in Jira.');
    expect(await text(other, 'table')).toMatch(/Shop rehearsal .* Skipped/);
    await picture(other, '06 Saved, opened in another tab');
    await other.close();
  });
  it('undoes everything, and offers the plans again', async () => {
    await undo(s); await at.plans(s);
    expect(j.jira.snapshot()).toEqual(before);
    await s.reload(); await at.plans(s);
    expect(await lateDate(s)).toBe('Thu 4 February');
  });
  it('removes the sample and is back at the start', async () => {
    await press(s, 'Remove the sample'); await at.start(s);
    expect(j.jira.issues.size).toBe(0);
  });
});

it('the loop of somebody who installs it: a launch day, a delay they report, a no, saved, undone, removed', async () => {
  const j = jira(), s = await show(j, { launch: '2027-03-18' }), ready = () => s.app.locator('.dash[aria-busy=false]').waitFor();
  await addSample(s); expect(await lateDate(s)).toBe('Wed 24 March'); expect(await text(s, 'h1')).toMatch(/Print the boxes/);
  const before = j.jira.snapshot();
  await press(s, 'Change'); await press(s, 'One day less'); await expect.poll(() => lateDate(s)).toBe('Tue 23 March'); await ready();
  await press(s, 'One day more'); await expect.poll(() => lateDate(s)).toBe('Wed 24 March'); await ready();
  await next(s); await at.asked(s); await says(s, 'Jonas'); await says(s, 'Priya', 'no'); await says(s, 'Tomas'); await says(s, 'Leo'); await at.agreed(s);
  await next(s); await at.saved(s);
  expect(issue(j, 'Launch day').due).toBe('2027-03-18'); expect(issue(j, 'Shop rehearsal').labels).toContain('skipped-by-still-on');
  await undo(s); await at.plans(s); expect(j.jira.snapshot()).toEqual(before);
  await press(s, 'Remove the sample'); await at.start(s); expect(j.jira.issues.size).toBe(0);
  await s.close();
});

it('a no: the yes from before still counts, new people are asked, and a reload changes nothing', async () => {
  const s = await show(jira());
  await addSample(s); await next(s); await at.asked(s); await says(s, 'Jonas'); await says(s, 'Priya', 'no');
  const stands = async () => { await at.asked(s); return Promise.all(['Jonas', 'Tomas', 'Leo', 'Priya'].map((p) => row(s, p))); }, now = await stands();
  expect(await Promise.all(['Jonas', 'Tomas', 'Leo'].map((p) => sign(s, p)))).toEqual([expect.stringMatching(/yes/), expect.stringMatching(/waiting/), expect.stringMatching(/waiting/)]);
  expect(now[3]).toMatch(/The artwork needs both rounds/);
  await picture(s, '45 Priya said no');
  await s.reload(); expect(await stands()).toEqual(now);
  await says(s, 'Tomas'); await says(s, 'Leo'); await at.agreed(s);
  await s.close();
});

describe('five tasks of somebody’s own, where nobody has written anything down', () => {
  const watch = async (s: Shown) => {
    await press(s, 'Use your own tasks'); await picture(s, '03 Your own tasks');
    await press(s, 'Watch this date'); await sees(s, /Give your date a name/);
    await s.app.getByLabel('What happens on that date?').fill('New menu'); await s.app.getByLabel('When is it?').fill('2027-01-20');
    await s.app.getByLabel('Only the tasks you tick').check(); await sees(s, 'Agree the prices'); await picture(s, '04 Your own tasks, ticking them'); await s.app.getByLabel('Everything in this project').check();
    await press(s, 'Watch this date'); await sees(s, 'You’re still on for 20 January.');
  };
  /** In the panel of a task somebody writes down what it could give. */
  const offers = async (p: Shown) => {
    await picture(p, '07 The panel, nothing is asked'); await press(p, 'Write down a change');
    await p.app.getByLabel('How many working days fewer?').fill('2'); await p.app.getByLabel('How would you do it?').fill('Taste fewer dishes'); await p.app.getByLabel('What would be lost?').fill('four dishes');
    await picture(p, '08 The panel, writing down a change');
    const open = await settles(p); await press(p, 'Write it down'); await sees(p, 'Taste fewer dishes'); expect(await settles(p)).toBeLessThan(open - 200); await picture(p, '09 The panel, a change is written down');
  };
  const late = (j: Jira) => { j.jira.get('KET-2').due = '2027-01-14'; };

  it('works for one person alone: no plan, a change written down, a plan, a question to themselves, saved', async () => {
    const j = jira(five), s = await show(j);
    await watch(s); await picture(s, '05 Nothing is late');
    late(j); await s.reload(); await at.noPlan(s); expect(await lateDate(s)).toBe('Fri 22 January');
    await picture(s, '46 No plan yet');
    await next(s); await s.app.locator('dialog form input[maxlength]').first().fill('four dishes'); await picture(s, '47 Preparing the question');
    await s.app.locator('dialog form button[type=submit]').click(); await at.plans(s);
    await next(s); await sees(s, 'You have a question to answer.');
    expect(await s.app.locator('.demo').count()).toBe(0);
    // The question is still there when the page is opened again.
    await s.reload(); await sees(s, 'You have a question to answer.');
    await picture(s, '10 You have a question, too');
    expect(await text(s, '.next')).toMatch(/Your own answer is still missing\. You got your question at/); expect(await text(s, '.blocks')).toMatch(/^You 2 days/); expect(await text(s)).not.toMatch(/waiting for|asked Bo/);
    await next(s); await picture(s, '11 Answering on the page'); await reply(s, 'dialog', 'yes'); await at.agreed(s);
    await next(s); await at.saved(s);
    expect(j.jira.get('KET-5').due).toBe('2027-01-20');
    await s.close();
  });
  it('asks a colleague in the panel on their task, who answers there', async () => {
    const j = jira((x) => { five(x, 'ben'); x.jira.person('ben', 'Ben'); }), s = await show(j); // Bo has no task in this plan.
    await watch(s); late(j);
    const p = await show(j, { person: 'ben', task: 'KET-1' }); await offers(p);
    await s.reload(); await at.plans(s); await next(s); await at.asked(s);
    expect(await s.app.getByText('You have a question to answer.').count()).toBe(0);
    const mate = await show(j, { person: 'ben' }); await at.asked(mate); expect(await text(mate, '.log')).toMatch(/Bo asked you\..*Bo reported the delay\./); expect(await text(mate, '.answers')).toMatch(/^Who was asked/); await picture(mate, '54 A colleague opens the page'); await mate.close();
    const looker = await show(j, { task: 'KET-1' }); await looker.app.locator('.panel h1').waitFor(); await looker.app.locator('.panel .block').waitFor(); expect(await looker.app.locator('.three').count()).toBe(0); await looker.close();
    await p.reload(); await p.app.locator('.panel .three').waitFor(); expect(await title(p)).toMatch(/Choose the dishes/);
    expect(await settles(p)).toBeLessThan(700);
    await picture(p, '48 The question in the panel');
    await p.app.locator('.three .btn').last().click(); await p.app.locator('.panel form button[type=submit]').click(); await p.app.locator('.panel form [role=alert]').waitFor();
    await reply(p, '.panel', 'yes'); await at.answered(p); await picture(p, '49 Answered in the panel');
    await s.reload(); await at.agreed(s);
    await s.close(); await p.close();
  });
  it('answers for a made-up person in the panel, too', async () => {
    const j = jira(), s = await show(j);
    await addSample(s); await next(s); await at.asked(s);
    const p = await show(j, { task: issue(j, 'Box artwork').key }); await p.app.locator('.panel .three').waitFor(); expect(await title(p)).toMatch(/Box artwork/);
    await reply(p, '.panel', 'if'); await at.answered(p);
    await s.reload(); await at.asked(s); expect(await sign(s, 'Priya')).toMatch(/\bif\b/);
    await s.close(); await p.close();
  });
});

describe('when something is in the way', () => {
  const asked = async (j: Jira, how = {}) => { const s = await show(j, {}, how); await addSample(s); await next(s); await at.asked(s); return s; };
  const agreed = async (j: Jira, how = {}) => { const s = await asked(j, how); for (const p of ['Jonas', 'Priya', 'Leo']) await says(s, p); await at.agreed(s); return s; };
  const menu = (j: Jira) => ok(j.at('boss'), 'createPlan', { title: 'New menu', date: '2027-01-20' });

  it('Jira is down when the page opens: it says so and tries again', async () => {
    const j = jira(five); await menu(j);
    j.jira.fail(() => true, { status: 503 }, 500);
    const s = await show(j); await s.app.locator('.alone [role=alert]').waitFor(); await picture(s, '12 Jira is down');
    j.jira.heal(); await s.app.locator('.alone .btn.main').click(); await sees(s, 'You’re still on for 20 January.');
    await s.close();
  });
  it('the connection breaks while saving: nothing is claimed, and the same button finishes it', async () => {
    const j = jira(), s = await agreed(j, { expectErrors: true });
    j.lose('save', true);
    await next(s); await sees(s, /isn’t clear whether that went through/); await picture(s, '13 The connection broke while saving');
    await next(s); await at.saved(s);
    await s.close();
  });
  it('a write fails halfway: it is put back, and the page says so', async () => {
    const j = jira(), s = await agreed(j), before = j.jira.snapshot(), last = issue(j, 'Deliver to shops').key;
    j.jira.fail((r) => r.method === 'PUT' && r.path.includes(`/issue/${last}`), { status: 500 }, 50);
    await next(s); await s.app.locator('.problem').waitFor();
    expect(j.jira.snapshot()).toEqual(before);
    j.jira.heal(); await next(s); await at.saved(s);
    await s.close();
  });
  it('Confluence fails: the save counts, and the note can be tried again', async () => {
    const j = jira((x) => { x.jira.spaces.push({ id: '77', key: 'KET' }); }), s = await agreed(j);
    j.jira.fail((r) => r.product === 'confluence' && r.method === 'POST', { status: 503 }, 50);
    await next(s); await at.saved(s);
    expect(await text(s, '.said')).toMatch(/Confluence/); await picture(s, '14 Saved, but Confluence didn’t answer');
    j.jira.heal(); await s.app.locator('.said .btn').click(); await s.app.locator('.said').waitFor({ state: 'detached' }); await s.app.locator('.next p .btn').first().click();
    await expect.poll(() => s.went[0]).toMatch(/^new-tab /);
    await s.close();
  });
  it('the task changes while somebody answers: they see why, and can answer again', async () => {
    const j = jira(), s = await asked(j);
    issue(j, 'Shop rehearsal').due = '2027-01-29';
    await s.app.locator('.demo .btn', { hasText: 'Leo' }).click(); await s.app.locator('dialog .three .btn').first().click(); await s.app.locator('dialog [role=alert]').waitFor();
    expect(await text(s, 'dialog [role=alert]')).toMatch(/Shop rehearsal/);
    await s.close();
  });
  it('somebody who may only look can look, and is told what is missing', async () => {
    const no = new Map([['dan', new Set(['EDIT_ISSUES', 'CREATE_ISSUES'])]]), dan = (x: Site) => { x.jira.person('dan', 'Dan'); x.jira.projects.get('KET')!.cant = no; }, empty = await show(jira(dan), { person: 'dan' });
    await sees(empty, /You need permission to edit tasks/); expect(await empty.app.getByRole('button', { name: 'Try it with a sample launch' }).isDisabled()).toBe(true); await picture(empty, '15 No permission'); await empty.close();
    const j = jira((x) => { five(x); dan(x); });
    await menu(j); await ok(j.at('boss'), 'recordOption', { task: 'KET-1', change: { kind: 'shorten', task: 'KET-1', days: 2 }, hurt: 1, loses: '' });
    j.jira.get('KET-2').due = '2027-01-14';
    const s = await show(j, { person: 'dan' }); await at.plans(s); await next(s); await s.app.locator('.problem').waitFor(); expect(await text(s, '.problem')).toMatch(/permission/);
    await s.close();
  });
  it('nobody may delete tasks here: the page says so before the sample is added, and removing it still works', async () => {
    const j = jira((x) => { x.jira.projects.get('KET')!.cant = new Map([['boss', new Set(['DELETE_ISSUES'])]]); }), s = await show(j, {}, { wait: 300 });
    await at.start(s); await sees(s, /You can’t delete tasks in this project/); await picture(s, '21 Nobody may delete tasks');
    await press(s, 'Try it with a sample launch'); await sees(s, 'Your sample launch is on its way.'); expect(await text(s)).toMatch(/can’t delete tasks/); expect(await text(s)).not.toMatch(/You can remove them again/); await at.plans(s);
    await press(s, 'Remove the sample'); await sees(s, /Do you want to remove the sample from Still On anyway/); await picture(s, '23 Before removing'); await press(s, 'Keep it'); expect(j.calls).not.toContain('removeSample');
    await press(s, 'Remove the sample'); await press(s, 'Remove it'); await at.start(s); await sees(s, /The sample is gone from Still On, but 28 sample tasks stay in Jira/); await picture(s, '22 Removed, but the tasks stay');
    await addSample(s); await s.close();
  });
  it('part of the plan is hidden: it says so, and shows no trace of it', async () => {
    const j = jira((x) => { five(x); x.jira.person('dan', 'Dan'); });
    await menu(j); j.jira.get('KET-1').due = '2027-01-11'; j.jira.get('KET-3').hiddenFrom = new Set(['dan']);
    const s = await show(j, { person: 'dan' }, { expectErrors: true }); await s.app.locator('.alone h1, .partial').first().waitFor();
    await expect.poll(() => text(s)).toMatch(/can.t see|only (a )?part/); expect(await text(s)).not.toMatch(/Print the menus|KET-3/); await picture(s, '16 A partial view'); await s.close();
  });
  it('a question about a task somebody can’t see can still be answered', async () => {
    const j = jira((x) => { five(x); x.jira.person('ben', 'Ben'); x.jira.get('KET-3').assignee = 'ben'; }), b = j.at('boss'), { id } = await menu(j);
    await ok(b, 'recordOption', { task: 'KET-3', change: { kind: 'overlap', task: 'KET-3', before: 'KET-2' }, hurt: 1, loses: 'Some menus get printed twice' });
    const slip = { task: 'KET-2', days: 2 }, { result } = await ok(b, 'tryslip', { plan: id, slip }); if (result.kind !== 'plans') throw new Error(result.kind);
    await ok(b, 'startRescue', { plan: id, slip, repair: result.repairs[0].id });
    j.jira.get('KET-2').hiddenFrom = new Set(['ben']);
    const p = await show(j, { person: 'ben', task: 'KET-3' }); await p.app.locator('.panel .three').waitFor(); await picture(p, '17 A question about a hidden task');
    expect(await text(p)).toMatch(/a task you can’t see/); expect(await text(p)).not.toMatch(/Agree the prices|KET-2/); expect(await p.app.locator('.three .btn').count()).toBe(2);
    await reply(p, '.panel', 'yes'); await at.answered(p); await p.close();
  });
  it('adding and removing the sample take a while: the page shows how far it is', async () => {
    const s = await show(jira(), {}, { wait: 1200 }); await at.start(s);
    await press(s, 'Try it with a sample launch'); await sees(s, 'Your sample launch is on its way.'); await s.page.waitForTimeout(2500); await picture(s, '02 Adding the sample'); await at.plans(s);
    await press(s, 'Remove the sample'); await sees(s, 'The sample is being removed.'); await picture(s, '20 Removing the sample'); await at.start(s); await s.close();
  });
  it('slow answers: the page says what it waits for', async () => {
    const s = await show(jira(five), {}, { wait: 1800 }); await s.app.locator('.alone[aria-busy=true]').waitFor();
    await press(s, 'Use your own tasks'); await s.app.getByLabel('What happens on that date?').fill('New menu'); await s.app.getByLabel('When is it?').fill('2027-01-20'); await press(s, 'Watch this date');
    await sees(s, 'Reading your tasks'); await sees(s, 'You’re still on for 20 January.'); await press(s, 'See what a delay would do'); await at.noPlan(s);
    await press(s, 'Change'); await press(s, 'One day more'); await sees(s, 'Still On is working out your plans.'); await picture(s, '18 A slow answer', 0); await s.close();
  });
  it('400 tasks: opens, and answers a click without freezing', async () => {
    const j = jira((x) => { five(x); x.jira.person('zoe', 'Zoe').person('ann', 'Ann'); for (let i = 6; i <= 400; i++) x.jira.task(`KET-${i}`, { summary: `Small job ${i}`, assignee: i % 2 ? 'zoe' : 'ann', start: '2027-01-11', due: '2027-01-12', blockedBy: i % 7 ? [] : [`KET-${i - 3}`] }); }), b = j.at('boss');
    await menu(j); for (const n of [1, 3, 4]) await ok(b, 'recordOption', { task: `KET-${n}`, change: { kind: 'shorten', task: `KET-${n}`, days: 1 }, hurt: 1, loses: `Something ${n}` });
    j.jira.get('KET-2').due = '2027-01-14';
    const s = await show(j); await at.plans(s);
    await s.app.evaluate(() => { const w = window as any; w.held = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { w.held = Math.max(w.held, e.duration); })).observe({ type: 'longtask' }); });
    await next(s); await at.asked(s); await s.page.waitForTimeout(500);
    const held = await s.app.evaluate(() => (window as any).held as number); process.stderr.write(`  400 tasks: the page was busy for ${Math.round(held)} ms at the longest\n`);
    expect(held).toBeLessThan(1500);
    await picture(s, '50 Four hundred tasks'); await s.close();
  });
});

describe('the look', () => {
  const colour = (s: Shown) => s.app.evaluate(() => getComputedStyle(document.documentElement).backgroundColor), BLACK = 'rgb(6, 6, 7)', LIGHT = 'rgb(247, 243, 236)';
  const change = (s: Shown, to: string) => s.app.getByRole('button', { name: `Switch to the ${to} look`, exact: true }).click();
  it('is black for everybody, whatever the computer looks like', async () => {
    for (const dark of [false, true]) { const s = await show(jira(), { look: 'black' }, { dark }); await at.start(s); expect(await colour(s)).toBe(BLACK); await s.close(); }
  });
  it('can be switched to light and back, is remembered, and is shared with the panel', async () => {
    const j = jira(five), s = await show(j, { look: 'black' }); await at.start(s);
    await change(s, 'light'); expect(await colour(s)).toBe(LIGHT); await picture(s, '60 The start page, light');
    await s.reload(); await at.start(s); expect(await colour(s)).toBe(LIGHT);
    const p = await s.beside({ task: 'KET-1', look: 'black' }); await p.app.locator('.panel h1').waitFor(); expect(await colour(p)).toBe(LIGHT);
    await change(s, 'black'); expect(await colour(s)).toBe(BLACK); await expect.poll(() => colour(p)).toBe(BLACK);
    await s.reload(); await at.start(s); expect(await colour(s)).toBe(BLACK); await s.close();
  });
  it('has the same switch on the dashboard', async () => {
    const s = await show(jira(), { look: 'black' }); await addSample(s); await change(s, 'light'); expect(await colour(s)).toBe(LIGHT); await picture(s, '61 The switch, light'); await change(s, 'black'); expect(await colour(s)).toBe(BLACK); await s.close();
  });
  it('is there from the first moment, before the styles and the scripts have come', async () => {
    for (const look of ['black', 'light'] as const) {
      const s = await show(jira(), { look }, { slowFiles: 1500 }); await s.page.waitForTimeout(700);
      expect(await s.app.locator('#root > *').count()).toBe(0);
      const shot = (await s.page.locator('#app').screenshot()).toString('base64');
      const light = await s.page.evaluate(async (data) => { const i = new Image(); i.src = `data:image/png;base64,${data}`; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d')!; x.drawImage(i, 0, 0); return x.getImageData(i.width / 2, i.height / 2, 1, 1).data[0]; }, shot);
      if (look === 'black') expect(light).toBeLessThan(40); else expect(light).toBeGreaterThan(230);
      await at.start(s); await s.close();
    }
  });
  it('fits the narrow page beside Jira’s navigation, without a sideways scrollbar', async () => {
    const j = jira();
    for (const width of [1395, 1200, 1000, 760]) { const s = await show(j, { width }); if (width === 1395) await addSample(s); else await at.plans(s); await picture(s, `55 Plans at ${width}`); expect(await s.app.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); if (width === 760) expect(await s.app.evaluate(() => Math.round(document.querySelector('.rail')!.getBoundingClientRect().top - document.querySelector('.left')!.getBoundingClientRect().bottom))).toBe(12); await settles(s); await s.close(); }
  });
  it('keeps the face in the corner of the card and the switch in the corner of the page, clear of every word', async () => {
    for (const width of [1600, 1200, 700, 480, 340]) {
      const s = await show(jira(), { width }); await at.start(s);
      const { face, look, touched, lines } = await s.app.evaluate(() => {
        const card = document.querySelector('.alone .card')!, c = card.getBoundingClientRect(), f = card.querySelector('.felt')!.getBoundingClientRect(), l = document.querySelector('.look')!.getBoundingClientRect(), pad = getComputedStyle(card);
        const words = [...card.querySelectorAll('h1,p,button,img')].flatMap((e) => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects(), ...(e.matches('button,img') ? [e.getBoundingClientRect()] : [])]; });
        const near = (a: DOMRect, b: DOMRect, room: number) => a.width > 0 && a.right > b.left - room && a.left < b.right + room && a.bottom > b.top - room && a.top < b.bottom + room;
        const h = document.createRange(); h.selectNodeContents(card.querySelector('h1')!);
        return { face: [c.right - parseFloat(pad.paddingRight) - parseFloat(pad.borderRightWidth) - f.right, f.top - c.top - parseFloat(pad.paddingTop) - parseFloat(pad.borderTopWidth)].map(Math.round), look: [l.top, innerWidth - l.right, l.width].map(Math.round), touched: words.filter((r) => near(r, f, 4)).length + Number(near(c, l, 8)), lines: h.getClientRects().length };
      });
      expect(face).toEqual([0, 0]); expect(look).toEqual(width > 480 ? [20, 20, 36] : [12, 12, 36]); expect(touched).toBe(0); if (width >= 700) expect(lines).toBe(1); await s.close();
    }
  });
  it('has the switch at the right end of the dashboard’s first line, and none in the panel', async () => {
    const j = jira();
    // Between 900 and 1035 the name of the sample takes two lines, beside the narrow second column.
    for (const width of [1320, 1040, 760, 480]) {
      const s = await show(j, { width }); if (width === 1320) await addSample(s); else await at.plans(s);
      expect(await s.app.evaluate(() => { const line = document.querySelector('.line1')!, l = line.querySelector('.look')!, r = l.getBoundingClientRect(); return [l === line.lastElementChild, Math.round(line.getBoundingClientRect().right - r.right), innerWidth > 480 ? Math.round(line.getBoundingClientRect().height) : 28]; })).toEqual([true, 0, 28]); await s.close();
    }
    const p = await show(j, { task: [...j.jira.issues.keys()][0] }); await p.app.locator('.panel h1').waitFor(); expect(await p.app.locator('.look').count()).toBe(0); await p.close();
  });
});

it('every text on every screen above can be read well', () => { expect([...new Set(faint)]).toEqual([]); });
it('nothing was refused by the security policy, no file was missing and no script broke', () => { expect(jiraPage.trouble).toEqual([]); });
