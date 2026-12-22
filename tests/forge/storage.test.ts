/** The real storage client, fed with the replies the real service gave on a demo site. */
import { beforeEach, expect, it, vi } from 'vitest';
import { readRescue, writeRescue, type RescueRecord } from '../../src/records';
import { MemoryStore } from './fake';

const kvs = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), batchGet: vi.fn(), batchDelete: vi.fn(), query: vi.fn() }));
vi.mock('@forge/kvs', () => ({ kvs, WhereConditions: { beginsWith: (v: string) => v } }));
vi.mock('@forge/api', () => ({ default: {}, assumeTrustedRoute: (v: string) => v, NeedsAuthenticationError: class extends Error {} }));
const { store } = (await import('../../src/forge')).world;
beforeEach(() => vi.resetAllMocks());

it('treats a key nobody wrote as absent, not as a failure', async () => {
  kvs.batchGet.mockResolvedValue({ successfulKeys: [{ key: 'a', value: 1 }], failedKeys: [{ key: 'b', error: { code: 'KEY_NOT_FOUND', message: 'Key not found' } }] });
  expect(await store.getMany(['a', 'b'])).toEqual(new Map([['a', 1]]));
});
it('does not pass a real storage failure off as "nothing there"', async () => {
  kvs.batchGet.mockResolvedValue({ successfulKeys: [], failedKeys: [{ key: 'a', error: { code: 'RATE_LIMIT_EXCEEDED', message: '' } }] });
  await expect(store.getMany(['a'])).rejects.toThrow('RATE_LIMIT_EXCEEDED');
});
it('reads and removes at most 25 keys at a time, and asks for nothing when there is nothing to ask', async () => {
  kvs.batchGet.mockResolvedValue({ successfulKeys: [], failedKeys: [] });
  await store.getMany(Array.from({ length: 60 }, (_, i) => `k${i}`));
  expect(kvs.batchGet.mock.calls.map(([keys]) => keys.length)).toEqual([25, 25, 10]);
  await store.getMany([]);
  await store.remove([]);
  expect(kvs.batchGet).toHaveBeenCalledTimes(3);
  expect(kvs.batchDelete).not.toHaveBeenCalled();
});
it('says whether it was first to write a key', async () => {
  kvs.set.mockResolvedValueOnce(undefined);
  expect(await store.claim('a', 1)).toBe(true);
  kvs.set.mockRejectedValueOnce(new Error('KEY_ALREADY_EXISTS'));
  kvs.get.mockResolvedValueOnce(2);
  expect(await store.claim('a', 1)).toBe(false);
  kvs.set.mockRejectedValueOnce(new Error('RATE_LIMIT_EXCEEDED'));
  kvs.get.mockResolvedValueOnce(undefined);
  await expect(store.claim('a', 1)).rejects.toThrow('RATE_LIMIT_EXCEEDED');
});

it('keeps old versions while a slow call could still write one of them, and cleans them up after that', async () => {
  const memory = new MemoryStore();
  let record = { id: 'r', version: 0, log: [] } as unknown as RescueRecord;
  const write = async (minute: number) => { const next = await writeRescue(memory, { ...record, version: record.version + 1 }, minute * 60_000); if (!next) throw new Error('refused'); record = next; };
  for (let i = 0; i < 6; i++) await write(0);
  expect(await memory.list('rescue:r:')).toHaveLength(6);
  expect(await writeRescue(memory, { ...record, version: 2 }, 0)).toBeNull();
  for (let i = 0; i < 3; i++) await write(30 + i);
  expect(await memory.list('rescue:r:')).toEqual(['rescue:r:7', 'rescue:r:8', 'rescue:r:9']);
  expect((await readRescue(memory, 'r'))!.version).toBe(9);
});
