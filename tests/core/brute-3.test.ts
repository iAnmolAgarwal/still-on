import { expect, it } from 'vitest';
import { compare } from './compare';
import { randomCase } from './random';

/** Split over three files so that they run side by side. */
it('finds the same as trying every combination, on 1,500 random plans (part 3 of 3)', () => {
  const seen = { 'on-track': 0, plans: 0, impossible: 0 } as Record<string, number>;
  for (let seed = 3000; seed < 4500; seed++) {
    try {
      seen[compare(randomCase(seed))]++;
    } catch (e) {
      throw new Error(`Random plan ${seed}: ${(e as Error).message}`, { cause: e });
    }
  }
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(200);
}, 180_000);
