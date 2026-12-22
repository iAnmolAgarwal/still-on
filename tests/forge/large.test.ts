/** Plans near the limits. One stored value may have 240 KiB, and a rescue is one value. */
import { expect, it } from 'vitest';
import { handle } from '../../src/calls';
import type { RescueRecord } from '../../src/records';
import { allAgree, asking, launch, ok, problem, say, type Launch } from './launch';

/** Makes the stored rescue this many bytes large. */
async function grow(l: Launch, rescue: { id: string; version: number }, bytes: number) {
  const key = `rescue:${rescue.id}:${rescue.version}`;
  const record = (await l.store.get<RescueRecord>(key))!;
  const pad = bytes - Buffer.byteLength(JSON.stringify(record));
  // Two bytes per letter: the limit counts bytes.
  await l.store.set(key, { ...record, log: [...record.log, { at: '2027-01-04T09:00:00.000Z', who: 'plan-b', text: 'ü'.repeat(Math.floor(pad / 2)) }] });
}

it('counts a task that many others wait for only once', async () => {
  const l = await launch(({ jira }) => {
    jira.project('INFRA').task('INFRA-1', { summary: 'Move the servers', assignee: 'ops', start: '2027-01-04', due: '2027-01-05' });
    for (let i = 6; i <= 400; i++) jira.task(`KET-${i}`, { assignee: 'zoe', start: '2027-01-20', due: '2027-01-21', blockedBy: ['INFRA-1'] });
  });
  expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).plan.tasks.some((t) => t.id === 'INFRA-1')).toBe(true);
});

it('takes an answer after somebody changed 495 tasks at once, and says so in one line', async () => {
  const l = await launch(({ jira }) => {
    jira.person('zoe', 'Zoe '.repeat(15).trim());
    for (let i = 6; i <= 500; i++) jira.task(`KET-${i}`, { summary: `${i} ${'long title '.repeat(8)}`.slice(0, 80), assignee: 'zoe', start: '2027-01-20', due: '2027-01-21' });
  });
  const rescue = await asking(l);
  for (let i = 6; i <= 500; i++) l.jira.get(`KET-${i}`).due = '2027-01-20';
  const { rescue: next } = await say(l, rescue, 'ben', l.options.print.id, { verdict: 'yes' });
  expect(next.stage).toBe('agreed');
  const lines = next.log.map((e) => e.text).filter((t) => t.includes('changed in Jira'));
  expect(lines).toEqual([expect.stringMatching(/^495 tasks changed in Jira: KET-10, KET-100, .* and 485 more\.$/)]);
  expect((await ok('save', l.as('boss'), { rescue: next.id, version: next.version })).rescue.stage).toBe('saved');
});

it('refuses to save before the first write when there is no room to write down how it went', async () => {
  const l = await launch();
  const rescue = await allAgree(l, await asking(l));
  const start = l.jira.snapshot();
  await grow(l, rescue, 225_000);
  const why = await problem('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
  expect(why).toMatchObject({ code: 'too-big', text: "This has grown too large for Still On to store, so nothing was changed. Drop it, make your plan's search narrower, and start again." });
  expect(l.jira.snapshot()).toEqual(start);
  expect(l.jira.writes().filter((w) => w.method === 'PUT')).toEqual([]);
  expect((await ok('drop', l.as('boss'), { rescue: rescue.id, version: rescue.version })).stage).toBe('dropped');
});

it('refuses an answer that no longer fits with the same words, and keeps what was there', async () => {
  const l = await launch();
  const rescue = await asking(l);
  await grow(l, rescue, 225_000);
  expect((await problem('answer', l.as('ben'), { rescue: rescue.id, version: rescue.version, answer: { option: l.options.print.id, person: 'ben', verdict: 'yes', at: '' } })).code).toBe('too-big');
  expect((await ok('readPlan', l.as('boss'), { plan: l.plan })).rescue).toMatchObject({ version: rescue.version, answers: [] });
});

it('can still finish a save that died, however large it has grown', async () => {
  const l = await launch();
  const rescue = await allAgree(l, await asking(l));
  const dying = l.as('boss');
  const { http } = dying.world;
  dying.world = { ...dying.world, http: (r) => (r.method === 'PUT' ? new Promise(() => {}) : http(r)) };
  void handle('save', dying, { rescue: rescue.id, version: rescue.version });
  await new Promise((done) => setTimeout(done, 20));
  await grow(l, { id: rescue.id, version: rescue.version + 1 }, 215_000);
  l.clock.now += 61_000;
  expect((await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version })).rescue.stage).toBe('saved');
});

it('can still finish and undo a save that was let through close to the limit', async () => {
  const l = await launch();
  const rescue = await allAgree(l, await asking(l));
  const start = l.jira.snapshot();
  await grow(l, rescue, 198_000);
  const { rescue: saved } = await ok('save', l.as('boss'), { rescue: rescue.id, version: rescue.version });
  await ok('undo', l.as('boss'), { rescue: saved.id, version: saved.version });
  expect(l.jira.snapshot()).toEqual(start);
});
