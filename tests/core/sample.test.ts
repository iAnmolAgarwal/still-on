import { describe, expect, it } from 'vitest';
import { agreement, firstLaunchDay, repair, sampleLaunch, type Answer, type Option, type RepairResult } from '../../core/index';

const at = '2027-02-19T10:12:00Z';
const sample = sampleLaunch('2027-02-19');
const { plan, options, slip } = sample;
const yes = (option: string, person: string): Answer => ({ option, person, verdict: 'yes', at });
const no = (option: string, person: string): Answer => ({ option, person, verdict: 'no', reason: 'Not possible', at });
const solve = (answers: Answer[] = [], days = slip.days) => repair({ plan, slips: [{ ...slip, days }], options, answers });
function plans(result: RepairResult) {
  if (result.kind !== 'plans') throw new Error(`Expected plans, got ${result.kind}`);
  return result;
}
const ofStyle = (result: RepairResult, style: string) => plans(result).repairs.find((r) => r.styles.includes(style as never))!;

/** "Yes, if the training moves": the same change as an offer with a condition. */
const artwork = options.find((o) => o.id === 'artwork-sooner')!;
const offer: Option = { ...artwork, id: 'artwork-if-training-moves', source: 'counter', onlyWith: ['training-later'] };
const ifTrainingMoves: Answer = { option: 'artwork-sooner', person: 'demo:priya', verdict: 'counter', offer, at };

describe('the sample launch', () => {
  it('has two projects that share two people', () => {
    const owners = (project: string) => new Set(plan.tasks.filter((t) => t.project === project).map((t) => t.owner));
    expect(plan.tasks.filter((t) => t.project === 'KET')).toHaveLength(14);
    expect(plan.tasks.filter((t) => t.project === 'FAIR')).toHaveLength(4);
    expect(plan.people).toHaveLength(6);
    expect([...owners('FAIR')].filter((o) => owners('KET').has(o))).toHaveLength(2);
  });

  it('is on track until the printer is late', () => {
    expect(solve([], 0)).toMatchObject({ kind: 'on-track', finish: '2027-03-18', spareDays: 0 });
  });

  it('moves the launch from Thu 18 to Wed 24 March when the printer is four days late', () => {
    expect(plans(solve()).without).toMatchObject({ finish: '2027-03-24', daysLate: 4 });
  });

  it('offers three clearly different repairs', () => {
    const result = plans(solve());
    expect(result.repairs.map((r) => [r.styles, [...r.options].sort(), r.money])).toEqual([
      [['cheapest'], ['artwork-sooner', 'express-van', 'no-rehearsal'], 640],
      [['fewest-people'], ['plain-boxes'], 180],
      [['nothing-dropped'], ['artwork-sooner', 'express-van', 'saturday-print'], 1540],
    ]);
    expect([...result.repairs[0].toAsk].sort()).toEqual(['demo:jonas', 'demo:leo', 'demo:priya']);
    expect(result.repairs.every((r) => r.finish === '2027-03-18')).toBe(true);
  });

  it.each([['artwork-sooner', 'demo:priya'], ['express-van', 'demo:jonas'], ['no-rehearsal', 'demo:leo']])(
    'finds a different way when %s is refused', (option, person) => {
      const before = ofStyle(solve(), 'cheapest');
      const after = ofStyle(solve([no(option, person)]), 'cheapest');
      expect(after.id).not.toBe(before.id);
      expect(after.options).not.toContain(option);
      expect(after.finish).toBe('2027-03-18');
    });

  it('keeps the yes of Jonas and Leo, and asks only Mei, when Priya agrees if the training moves', () => {
    const answers = [yes('express-van', 'demo:jonas'), yes('no-rehearsal', 'demo:leo'), ifTrainingMoves];
    const best = ofStyle(solve(answers), 'cheapest');
    expect([...best.options].sort()).toEqual(['artwork-if-training-moves', 'express-van', 'no-rehearsal', 'training-later']);
    expect(best).toMatchObject({ toAsk: ['demo:mei'], finish: '2027-03-18', money: 640 });
    expect(best.schedule['FAIR-1'].start).toBe('2027-03-22');
    expect(best.alsoLate).toBeUndefined();
    expect(agreement(best, options, answers)).toEqual({ agreed: false, waiting: [{ option: 'training-later', person: 'demo:mei' }], gone: [] });
    expect(agreement(best, options, [...answers, yes('training-later', 'demo:mei')]).agreed).toBe(true);
    const moved = plan.tasks.filter((t) => { const s = best.schedule[t.id]; return s.skipped || s.start !== t.start || s.end !== t.end; });
    expect(moved.map((t) => t.id)).toEqual(['KET-4', 'KET-5', 'KET-6', 'KET-7', 'KET-8', 'FAIR-1']);
  });

  it('finds another way that keeps the date when Mei refuses to move the training', () => {
    const answers = [yes('express-van', 'demo:jonas'), yes('no-rehearsal', 'demo:leo'), ifTrainingMoves, no('training-later', 'demo:mei')];
    const result = plans(solve(answers));
    expect(ofStyle(result, 'cheapest')).toMatchObject({ toAsk: ['demo:tomas'], finish: '2027-03-18' });
    expect(result.proof.contradictions).toMatchObject([{ options: ['artwork-if-training-moves', 'training-later'], because: 'gone' }]);
  });

  it('says honestly that nine days are too many, and what would help', () => {
    const result = solve([], 9);
    expect(result).toMatchObject({ kind: 'impossible', earliest: '2027-03-19', wouldHelp: [{ task: 'KET-6', person: 'demo:jonas', needDays: 1 }] });
  });

  it('moves with a chosen launch date and tells the same story, with finished work in the past', () => {
    const today = '2026-12-22';
    const s = sampleLaunch(today, '2027-03-18');
    expect(s.plan.today).toBe(today);
    expect(s.plan.goal.date).toBe('2027-03-18');
    const result = plans(repair({ plan: s.plan, slips: [s.slip], options: s.options }));
    expect(result.repairs.map((r) => r.money)).toEqual([640, 180, 1540]);
    expect(result.without).toMatchObject({ finish: '2027-03-24', daysLate: 4 });
    expect(repair({ plan: s.plan, slips: [], options: s.options })).toMatchObject({ kind: 'on-track' });
    for (const t of [...s.finished, ...s.plan.tasks.filter((t) => t.status === 'done')]) expect(t.end < today).toBe(true);
    for (const t of s.plan.tasks) for (const d of [t.start, t.end]) expect([0, 6]).not.toContain(new Date(d).getUTCDay());
    expect(sampleLaunch(today, firstLaunchDay(today))).toEqual(sampleLaunch(today));
  });

  it('tells the same story on any day, and skips weekends', () => {
    for (const today of ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2028-02-28']) {
      const s = sampleLaunch(today);
      const result = plans(repair({ plan: s.plan, slips: [s.slip], options: s.options }));
      expect(result.repairs.map((r) => r.money)).toEqual([640, 180, 1540]);
      expect(result.without.daysLate).toBe(4);
      for (const t of [...s.plan.tasks, ...s.finished]) for (const d of [t.start, t.end]) expect([0, 6]).not.toContain(new Date(d).getUTCDay());
      const ahead = (Date.parse(s.plan.goal.date) - Date.parse(today)) / 864e5;
      expect(ahead).toBeGreaterThan(24);
      expect(ahead).toBeLessThan(32);
    }
  });
});
