/** Whatever happens to a call, a screen gets an answer it can show. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inside, launchIn, steady, watched } from '../src/data';
import type { Call } from '../src/look/core';

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });
const quick = { pause: 0, longest: 30, fast: 20 };

it('passes on what the app says, good or bad', async () => {
  const says = [{ ok: true, data: { left: 0 } }, { ok: false, problem: { code: 'not-allowed', text: 'You may not.' } }];
  for (const said of says) expect(await steady(async () => said, quick)('removeSample', {})).toBe(said);
});
it('asks once more when reading fails, and says so in words when that fails, too', async () => {
  const raw = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true, data: 'here' });
  expect(await steady(raw, quick)('setup', {})).toEqual({ ok: true, data: 'here' });
  const dead = vi.fn().mockRejectedValue(new Error('offline')), r = await steady(dead, quick)('setup', {});
  expect(dead).toHaveBeenCalledTimes(2);
  expect(r).toMatchObject({ ok: false, problem: { code: 'jira-down', text: expect.stringContaining('couldn’t reach Jira') } });
});
it('never repeats a call that writes by itself, and does not claim that nothing happened', async () => {
  const dead = vi.fn().mockRejectedValue(new Error('timeout')), r = await steady(dead, quick)('save', { rescue: 'r', version: 1 });
  expect(dead).toHaveBeenCalledTimes(1);
  expect(r).toMatchObject({ ok: false, problem: { text: expect.stringContaining('doesn’t know whether that went through') } });
});
it('stops waiting for an answer that never comes, once', async () => {
  const never = vi.fn(() => new Promise(() => undefined));
  expect(await steady(never, quick)('readPlan', { plan: 'p' })).toMatchObject({ ok: false, problem: { code: 'jira-down' } });
  expect(never).toHaveBeenCalledTimes(1);
});
it.each([undefined, null, '', 'Error', {}, { ok: true }, { ok: false }, { ok: false, problem: {} }])('treats %j as no answer', async (odd) => {
  expect(await steady(async () => odd, quick)('setup', {})).toMatchObject({ ok: false, problem: { code: 'jira-down' } });
});
it('says which call is under way until the last one is back', async () => {
  const seen: (Call | null)[] = [], go: Record<string, () => void> = {};
  const call = watched((name) => new Promise((done) => { go[name] = () => done({ ok: true, data: null as never }); }), (n) => seen.push(n));
  const all = [call('setup', {}), call('save', { rescue: 'r', version: 1 })];
  go.save(); await all[1]; go.setup(); await all[0];
  expect(seen).toEqual(['setup', 'save', 'setup', null]);
});
it('opens pages of this Jira without leaving it, and nothing else', () => {
  const site = 'https://one.atlassian.net';
  expect(inside(`${site}/wiki/spaces/KET/pages/9`, site)).toBe('/wiki/spaces/KET/pages/9');
  expect(inside('https://one.atlassian.net.evil.test/wiki', site)).toBe('https://one.atlassian.net.evil.test/wiki');
  expect(inside('/browse/KET-1', site)).toBe('/browse/KET-1');
});
it('reads a launch day from the address, if there is a real one', () => {
  expect(launchIn('https://one.atlassian.net/jira/projects/KET/apps/x?launch=2027-03-18')).toBe('2027-03-18');
  for (const none of [undefined, 'https://one.atlassian.net/x', 'https://one.atlassian.net/x?launch=soon']) expect(launchIn(none)).toBeUndefined();
});
