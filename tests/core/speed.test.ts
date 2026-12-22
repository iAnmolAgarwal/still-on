import { expect, it } from 'vitest';
import { PlanError, repair } from '../../core/index';
import { randomCase, seeded, type Case, type Size } from './random';

const PLANS = 40;
const TEAM: Size = { tasks: [40, 40], people: [6, 8], options: [24, 24], span: 30, tidy: true };

/** Every option may depend on some of the others. */
function withConditions(c: Case, seed: number): Case {
  const r = seeded(seed + 1);
  for (const o of c.options) o.onlyWith = c.options.filter((x) => x !== o && r() < 0.03).map((x) => x.id);
  return c;
}

/** Plans with 40 tasks, in the shapes somebody trying to break it would build. */
const SHAPES: Record<string, (seed: number) => Case> = {
  '24 options, 6 to 8 people': (seed) => randomCase(seed, TEAM),
  '24 options, 2 or 3 people': (seed) => randomCase(seed, { ...TEAM, people: [2, 3], span: 40 }),
  '24 options, one person': (seed) => randomCase(seed, { ...TEAM, people: [1, 1], span: 60 }),
  '24 options, 1,500 days late': (seed) => { const c = randomCase(seed, TEAM); return { ...c, slips: c.slips.map((s) => ({ ...s, days: 1500 })) }; },
  '50 options with conditions': (seed) => withConditions(randomCase(seed, { ...TEAM, options: [50, 50] }), seed),
};

function solve(c: Case): string {
  try {
    return repair(c).kind;
  } catch (e) {
    if (e instanceof PlanError) return e.code;
    throw e;
  }
}

it.each(Object.entries(SHAPES))('answers in time: 40 tasks, %s', (name, make) => {
  const times: number[] = [];
  let unproven = 0;
  for (let seed = 0; seed < PLANS; seed++) {
    const c = make(seed);
    const from = process.cpuUsage();
    const answer = solve(c);
    const used = process.cpuUsage(from);
    times.push((used.user + used.system) / 1000);
    expect(['on-track', 'plans', 'impossible', 'too-many-options']).toContain(answer);
    if (answer === 'too-many-options') unproven++;
  }
  times.sort((a, b) => a - b);
  const slowest = times[PLANS - 1];
  // Written directly, because the default reporter hides what passing tests log.
  process.stderr.write(`  40 tasks, ${name}: median ${times[PLANS / 2].toFixed(1)} ms, slowest of ${PLANS} ${slowest.toFixed(0)} ms, ${unproven} too many to prove\n`);
  // Processor time, so that other work on this machine does not count. Forge stops a function after 25 seconds.
  expect(slowest).toBeLessThan(5000);
}, 120_000);

it('refuses to name a cheapest repair when it could not finish the proof', () => {
  // The hardest of the first 200 random team plans. If the search gets better at it, pick another one.
  const hard = randomCase(78, TEAM);
  expect(() => repair(hard)).toThrowError(expect.objectContaining({ code: 'too-many-options' }));
});
