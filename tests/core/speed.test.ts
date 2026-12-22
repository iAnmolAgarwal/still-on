import { expect, it } from 'vitest';
import { PlanError, repair } from '../../core/index';
import { randomCase, type Size } from './random';

const PLANS = 40;
/** 40 tasks and 24 options, in the shapes somebody trying to break it would build. */
const SHAPES: Record<string, Size> = {
  'a team of 6 to 8': { tasks: [40, 40], people: [6, 8], options: [24, 24], span: 30, tidy: true },
  '2 or 3 people': { tasks: [40, 40], people: [2, 3], options: [24, 24], span: 40, tidy: true },
  'one person': { tasks: [40, 40], people: [1, 1], options: [24, 24], span: 60, tidy: true },
};

it.each(Object.entries(SHAPES))('answers or gives up honestly in time: 40 tasks, 24 options, %s', (name, size) => {
  const times: number[] = [];
  let unproven = 0;
  for (let seed = 0; seed < PLANS; seed++) {
    const c = randomCase(seed, size);
    const from = performance.now();
    try {
      repair(c);
    } catch (e) {
      if (!(e instanceof PlanError) || e.code !== 'too-many-options') throw e;
      unproven++;
    }
    times.push(performance.now() - from);
  }
  times.sort((a, b) => a - b);
  const slowest = times[PLANS - 1];
  // Written directly, because the default reporter hides what passing tests log.
  process.stderr.write(`  40 tasks, 24 options, ${name}: median ${times[PLANS / 2].toFixed(1)} ms, slowest of ${PLANS} ${slowest.toFixed(0)} ms, ${unproven} too many to prove\n`);
  expect(times[PLANS / 2]).toBeLessThan(200);
  // The budget counts work, so this only fails if a step has become much slower. It leaves room for a busy machine.
  expect(slowest).toBeLessThan(8000);
}, 120_000);
