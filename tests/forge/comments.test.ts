/** What Still On writes on tasks. Everybody who can open a task reads its comments, so they are only about that task and the date. */
import { describe, expect, it } from 'vitest';
import { onIssueChange } from '../../src/watch';
import { allAgree, asking, launch, ok, say, type Launch } from './launch';

const textOf = (node: any): string => (node.type === 'text' ? node.text : node.type === 'mention' ? node.attrs.text : (node.content ?? []).map(textOf).join(node.type === 'doc' || node.type === 'bulletList' ? '\n' : ''));
const read = (l: Launch, key: string) => l.jira.get(key).comments.map((c) => textOf(c.body));

const read_ = (l: Launch, key: string) => read(l, key).at(-1)!;

/** Ben can only give one day, so Cara's packing has to move into the other project's way as well. */
async function everything() {
  const l = await launch(({ jira }) => {
    jira.project('SEC', { name: 'Secret merger' });
    jira.task('SEC-9', { summary: 'Sign the merger', assignee: 'cara', start: '2027-01-15', due: '2027-01-18' });
    jira.task('SEC-10', { summary: 'Tell the press', assignee: 'cara', start: '2027-01-21', due: '2027-01-29' });
  });
  const { rescue } = await say(l, await asking(l), 'ben', l.options.print.id, { verdict: 'no', reason: 'The merger comes first' });
  const { rescue: open } = await ok('readPlan', l.as('boss'), { plan: l.plan });
  l.clock.now += 2 * 3_600_000;
  const reminded = await ok('remind', l.as('boss'), { rescue: open!.id, version: rescue.version });
  const all = await allAgree(l, reminded);
  const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
  await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  l.jira.get('KET-1').due = '2027-01-08';
  await onIssueChange(l.world('app'), { issue: { key: 'KET-1', fields: { project: { key: 'KET' } } }, changelog: { items: [{ field: 'duedate' }] } });
  return l;
}

describe('comments on tasks', () => {
  it('name no other task, no plan and no reason, whatever happens', async () => {
    const l = await everything();
    const all = [...l.jira.issues.values()];
    const written = all.flatMap((i) => read(l, i.key).map((text) => ({ i, text })));
    expect(written.length).toBeGreaterThan(8);
    for (const { i, text } of written) {
      for (const other of all) if (other !== i) { expect(text, `${other.key} on ${i.key}`).not.toContain(other.key); expect(text, `${other.summary} on ${i.key}`).not.toContain(other.summary); }
      expect(text).not.toMatch(/Autumn launch|KET project|merger comes first|Secret/);
      // The app has no mind: it is named, and it never says we or I.
      expect(text).not.toMatch(/\b(we|us|our|I|I'm|I've)\b/);
    }
  });

  it('ask in a whole sentence, remind kindly, and say what was saved, undone and noticed', async () => {
    const l = await launch();
    const rescue = await asking(l);
    l.clock.now += 2 * 3_600_000;
    const open = await ok('remind', l.as('boss'), { rescue: rescue.id, version: rescue.version });
    const all = await allAgree(l, open);
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
    expect(read(l, 'KET-2')).toEqual([
      '@Ben, Bo is asking through Still On: could you do "Print brochures" in 2 working days less? A task before yours is running late, and your yes would help keep the date, 15 January 2027.\nTo answer, open Still On under Apps, on the right of this task. Nothing changes until everyone has said yes.',
      '@Ben, this is a friendly reminder. Bo is asking through Still On: could you do "Print brochures" in 2 working days less? A task before yours is running late, and your yes would help keep the date, 15 January 2027.\nTo answer, open Still On under Apps, on the right of this task. Nothing changes until everyone has said yes.',
      'Everyone said yes, so Still On has updated this task. 15 January 2027 is still on.\nStart date: 7 January 2027 → 11 January 2027\nBen said yes to this change. You can see the whole plan in Still On.',
      'Still On has undone the change it saved here, so this task is back to how it was.\nStart date: 11 January 2027 → 7 January 2027',
    ]);
    expect(read(l, 'KET-1')[0]).toBe('Everyone said yes, so Still On has updated this task. 15 January 2027 is still on.\nDue date: 6 January 2027 → 8 January 2027\nIts new dates count with the delay. You can see the whole plan in Still On.');
    l.jira.get('KET-1').due = '2027-01-08';
    await onIssueChange(l.world('app'), { issue: { key: 'KET-1', fields: { project: { key: 'KET' } } }, changelog: { items: [{ field: 'duedate' }] } });
    expect(read(l, 'KET-1').at(-1)).toBe('Still On noticed that this task is 2 working days late. Its end date in Jira moved from 6 January 2027 to 8 January 2027. That puts 15 January 2027 at risk.\nOpen Still On to see whether you can still make it, and how.');
  });

  it('ask in the owner\'s own words when those are about this task only', async () => {
    const asked = async (how: string, extra: object = {}) => {
      const l = await launch();
      await ok('forgetOption', l.as('ben'), { task: 'KET-2', option: l.options.print.id });
      await ok('recordOption', l.as('ben'), { task: 'KET-2', change: { kind: 'shorten', task: 'KET-2', days: 2 }, hurt: 1, loses: 'Glossy paper', how, ...extra });
      await asking(l);
      return read(l, 'KET-2')[0]!;
    };
    expect(await asked('Print on thinner paper.')).toBe('@Ben, Bo is asking through Still On: could you print on thinner paper? A task before yours is running late, and your yes would help keep the date, 15 January 2027.\nTo answer, open Still On under Apps, on the right of this task. Nothing changes until everyone has said yes.');
    // Not a request, or something that is nobody's business here: another task, a price, a reason.
    for (const how of ['Thinner paper', 'Print while KET-3 waits', 'Print before we pack the boxes', 'Pay 400 euros for a night shift', 'Pay €400 for a night shift', 'Skip proofs because the merger comes first', 'Print it. Ask Cara why']) {
      expect(await asked(how), how).toContain('could you do "Print brochures" in 2 working days less?');
    }
  });

  it('name the new day when something should happen later, because nobody counts working days', async () => {
    const l = await launch();
    let plan = '';
    for (let made = 0, total = 1; made < total;) ({ plan, made, total } = await ok('addSample', l.as('boss'), { projectKey: 'KET' }));
    const { plan: read, options } = await ok('readPlan', l.as('boss'), { plan });
    const training = options.find((o) => o.change.kind === 'later')!;
    const slip = { task: read.tasks.find((t) => t.title === 'Print the boxes')!.id, days: 4 };
    const { result } = await ok('tryslip', l.as('boss'), { plan, slip });
    if (result.kind !== 'plans') throw new Error(result.kind);
    let { rescue } = await ok('startRescue', l.as('boss'), { plan, slip, repair: result.repairs[0]!.id });
    // People say no until the plan needs the training to move.
    for (let i = 0; i < 8 && rescue.chosen && !rescue.chosen.options.includes(training.id); i++) {
      const o = rescue.options.find((x) => rescue.chosen!.options.includes(x.id) && x.id !== 'artwork-sooner' && !rescue.answers.some((a) => a.option === x.id))!;
      rescue = (await say(l, rescue, o.ask[0]!, o.id, o.id === 'plain-boxes' ? { verdict: 'no', reason: 'x' } : { verdict: 'counter', offer: { change: o.change, hurt: o.hurt, loses: o.loses, onlyWith: [training.id] } }, l.as('boss'))).rescue;
    }
    expect(rescue.chosen!.options).toContain(training.id);
    const start = rescue.chosen!.schedule[training.change.task]!.start;
    const day = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${start}T00:00:00Z`));
    const asked = read_(l, training.change.task);
    expect(asked).toContain(`could you move "${read.tasks.find((t) => t.id === training.change.task)!.title}" to ${day}?`);
    expect(asked).not.toContain('later');
  });

  it('say only what they know about who asks and what is late', async () => {
    // Ben has the late task himself, and asks himself: nobody else needs to be named.
    const l = await launch(({ jira }) => { jira.project('OPS').task('OPS-1', { summary: 'Clear customs', assignee: 'cara', start: '2027-01-04', due: '2027-01-06' }); jira.links.push({ id: '91', blocker: 'OPS-1', blocked: 'KET-2' }); });
    await ok('readPlan', l.as('boss'), { plan: l.plan });
    await asking(l, { task: 'OPS-1', days: 2 });
    // Readers of this task may not know that it waits for something in another project.
    expect(read(l, 'KET-2')[0]).toContain('Another task is running late, and your yes');
    const own = await launch();
    const { result } = await ok('tryslip', own.as('ben'), { plan: own.plan, slip: { task: 'KET-2', days: 2 } });
    if (result.kind !== 'plans') throw new Error(result.kind);
    await ok('startRescue', own.as('ben'), { plan: own.plan, slip: { task: 'KET-2', days: 2 }, repair: result.repairs.find((r) => r.options.includes(own.options.print.id))!.id });
    expect(read(own, 'KET-2')[0]).toContain('@Ben, here is a question from Still On: could you do "Print brochures" in 2 working days less? This task is running late, and your yes');
    // Without a name the question still goes out.
    const nameless = await launch();
    nameless.jira.people.delete('boss');
    await asking(nameless);
    expect(read(nameless, 'KET-2')[0]).toContain('@Ben, here is a question from Still On: could you');
  });

  it('are not written for somebody who may not comment there, and the history says so', async () => {
    const l = await launch(({ jira }) => { jira.projects.get('KET')!.cant.set('boss', new Set(['ADD_COMMENTS'])); });
    const rescue = await asking(l);
    expect(read(l, 'KET-2')).toEqual([]);
    expect(rescue.log.at(-1)!.text).toBe('Still On wrote no comment on KET-2, because whoever started this may not comment there. The question is in Still On, under Apps on the right of the task.');
    expect((await ok('readTask', l.as('ben'), { task: 'KET-2' })).question).not.toBeNull();
    const all = await allAgree(l, rescue);
    const { rescue: saved } = await ok('save', l.as('boss'), { rescue: all.id, version: all.version });
    await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
    expect(l.jira.writes().filter((w) => w.path.endsWith('/comment'))).toEqual([]);
    expect(saved.log.map((e) => e.text)).toContain('Still On wrote no comment on KET-1, KET-2, because the person who saved may not comment there.');
  });
});
