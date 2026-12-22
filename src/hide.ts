/**
 * The last step before anything leaves for a person: take out every trace of tasks they can't see in Jira.
 * Calculations use the whole picture, so an answer from somebody with a partial view still counts correctly.
 */
import type { Rescue } from '../core/api';
import type { Change, LateGoal, Option, Plan, Repair, RepairResult, Schedule, TaskId } from '../core/types';
import type { RescueRecord } from './records';
import type { View } from './plan';

export const INCOMPLETE = "Your picture is incomplete. Part of this plan is somewhere in Jira you can't see.";
const HIDDEN_PLAN = "A plan in a project you can't open";

export const tasksIn = (change: Change): TaskId[] => (change.kind === 'overlap' ? [change.task, change.before] : [change.task]);

/** `options` are all options that ids may refer to, offers included. */
export function hider(view: View, options: Option[]) {
  const sees = (task: TaskId) => view.visible.has(task);
  const byId = new Map(options.map((o) => [o.id, o]));
  const seesOption = (id: string, trail: string[] = []): boolean => {
    const option = byId.get(id);
    return !!option && tasksIn(option.change).every(sees) && (option.onlyWith ?? []).every((o) => trail.includes(o) || seesOption(o, [...trail, id]));
  };
  const schedule = (all: Schedule): Schedule => Object.fromEntries(Object.entries(all).filter(([task]) => sees(task)));
  const people = new Set([...view.tasks.values()].filter((t) => sees(t.key) && t.owner).map((t) => t.owner));
  view.record.people.forEach((p) => people.add(p.id));
  const goals = new Set(view.record.protects.filter((g) => g.needs.every(sees)).map((g) => g.id));
  for (const t of view.visible) goals.add(`last-date:${t}`);
  const lateGoals = (r: { alsoLate?: LateGoal[] }) => (r.alsoLate ? { alsoLate: r.alsoLate.filter((g) => goals.has(g.goal)) } : {});
  const option = (o: Option): Option => ({ ...o, evidence: o.evidence.filter((e) => (e.tasks ?? []).every(sees)) });
  const repair = (r: Repair): Repair => {
    const kept = r.options.filter((id) => seesOption(id));
    const asked = new Set(kept.flatMap((id) => byId.get(id)!.ask));
    return { ...r, ...lateGoals(r), options: kept, schedule: schedule(r.schedule), toAsk: r.toAsk.filter((p) => asked.has(p)) };
  };

  return {
    /** A question to somebody who can't see all it is about. They still have to be able to answer it, so only the hidden keys are taken out. */
    question: (o: Option): Option => {
      const shown = option(o);
      return {
        ...shown,
        change: o.change.kind === 'overlap' && !sees(o.change.before) ? { ...o.change, before: '' } : o.change.kind === 'overlap' && !sees(o.change.task) ? { ...o.change, task: '' } : o.change,
        ...(o.onlyWith ? { onlyWith: o.onlyWith.filter((id) => seesOption(id)) } : {}),
      };
    },
    /** The ones among these that the person may see. */
    options: (list: Option[]) => list.filter((o) => seesOption(o.id)).map(option),
    repair,
    plan(plan: Plan): Plan {
      if (!view.incomplete && view.inside) return plan;
      const goal = (g: Plan['goal']) => ({ ...g, needs: g.needs.filter(sees) });
      const shown = plan.tasks.filter((t) => sees(t.id)).map((t) => ({ ...t, blockedBy: t.blockedBy.filter(sees) }));
      return {
        ...plan,
        ...(view.inside ? {} : { title: HIDDEN_PLAN }),
        tasks: shown,
        people: plan.people.filter((p) => people.has(p.id)),
        goal: view.inside ? goal(plan.goal) : { ...goal(plan.goal), title: HIDDEN_PLAN, project: '' },
        protectedGoals: plan.protectedGoals.filter((g) => goals.has(g.id)).map(goal),
        calendar: { ...plan.calendar, away: Object.fromEntries(Object.entries(plan.calendar.away).filter(([p]) => people.has(p))) },
      };
    },
    result(result: RepairResult): RepairResult {
      if (!view.incomplete) return result;
      if (result.kind === 'on-track') return { ...result, ...lateGoals(result), schedule: schedule(result.schedule) };
      const proof = {
        ...result.proof,
        needed: result.proof.needed.filter((n) => seesOption(n.option) && (!n.hurtsGoal || goals.has(n.hurtsGoal))),
        // The detail is a sentence that can name a hidden task, so only misses made of visible options survive, without it.
        nearMisses: result.proof.nearMisses.filter((m) => m.options.every((o) => seesOption(o))).map((m) => ({ ...m, detail: m.because === 'hurts-other-goal' ? 'It would hurt other work.' : m.because === 'double-booked' ? 'Somebody would have two things at once.' : 'It would still be late.' })),
      };
      if (proof.contradictions) proof.contradictions = proof.contradictions.filter((c) => c.options.every((o) => seesOption(o)));
      // A goal's id can hold the key of a hidden task.
      const without = { ...result.without, ...lateGoals(result.without as { alsoLate?: LateGoal[] }), schedule: schedule(result.without.schedule) };
      if (result.kind === 'plans') return { ...result, without, proof, repairs: result.repairs.map(repair), ...(result.worthAsking ? { worthAsking: result.worthAsking.filter((w) => sees(w.task)) } : {}) };
      return { ...result, without, proof, best: result.best && repair(result.best), wouldHelp: result.wouldHelp.filter((w) => sees(w.task)) };
    },
    rescue(r: RescueRecord): Rescue {
      const slipShown = sees(r.slip.task);
      const { id, plan, stage, version, startedBy, record } = r;
      return {
        id, plan, stage, version, startedBy,
        // The page is about the whole plan.
        ...(record ? { record: view.incomplete || !view.inside ? { ...(record.undoUntil ? { undoUntil: record.undoUntil } : {}) } : record } : {}),
        slip: slipShown ? r.slip : { task: '', days: r.slip.days },
        options: r.options.filter((o) => seesOption(o.id)).map(option),
        answers: r.answers.filter((a) => seesOption(a.option) && (a.verdict !== 'counter' || seesOption(a.offer.id))).map((a) => (a.verdict === 'counter' ? { ...a, offer: option(a.offer) } : a)),
        chosen: r.chosen && repair(r.chosen),
        log: r.log.map(({ at, who, text, tasks }) => ((tasks ?? []).every(sees) ? { at, who, text } : { at, who: 'plan-b' as const, text: "Something changed in a place you can't see." })),
      };
    },
  };
}
