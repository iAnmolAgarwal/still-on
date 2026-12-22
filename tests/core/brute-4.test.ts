import { expect, it } from 'vitest';
import { compare } from './compare';
import { randomCase, TAKEOVERS } from './random';

it('finds the same as trying every combination, on 2,000 plans full of handovers and running work', () => {
  const seen = { 'on-track': 0, plans: 0, impossible: 0 } as Record<string, number>;
  for (let seed = 0; seed < 2000; seed++) {
    try {
      seen[compare(randomCase(seed, TAKEOVERS))]++;
    } catch (e) {
      throw new Error(`Random plan ${seed}: ${(e as Error).message}`, { cause: e });
    }
  }
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(200);
}, 180_000);
