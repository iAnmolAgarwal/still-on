import { expect, it } from 'vitest';
import { compareQuestions } from './compare';
import { randomCase, SMALL } from './random';

it('asks only questions whose answer would really help, on 400 random plans', () => {
  let asked = 0;
  for (let seed = 0; seed < 400; seed++) {
    try {
      asked += compareQuestions(randomCase(seed, { ...SMALL, options: [2, 5] }));
    } catch (e) {
      throw new Error(`Random plan ${seed}: ${(e as Error).message}`, { cause: e });
    }
  }
  expect(asked).toBeGreaterThan(100);
}, 180_000);
