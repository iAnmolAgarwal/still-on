/**
 * The calls between the screens and the Forge functions. One name, one request, one reply.
 * The local preview answers the same calls from memory, so the screens never know the difference.
 */
import type { Answer, Change, Day, Option, Person, PersonId, Plan, Repair, RepairResult, Slip, TaskId } from './types';

/** A rescue moves only forward: asking -> agreed -> saved -> (undone). It can be dropped until it is saved. */
export type RescueStage = 'choosing' | 'asking' | 'agreed' | 'saved' | 'undone' | 'dropped';

export interface Rescue {
  id: string;
  plan: string;
  slip: Slip;
  stage: RescueStage;
  options: Option[];
  answers: Answer[];
  /** The repair people are being asked about. Changes when somebody says no. */
  chosen: Repair | null;
  /** What happened, oldest first, in plain words. */
  log: { at: string; who: PersonId | 'plan-b'; text: string }[];
  /** Raised by every write. A save with an old number is refused, so two people can't overwrite each other. */
  version: number;
  startedBy: PersonId;
  /** Set once saved. */
  record?: { pageUrl?: string; undoUntil?: string };
}

/** One change to one Jira task, with what it was, so it can be checked before saving and undone afterwards. */
export interface JiraEdit { task: TaskId; field: 'start' | 'end' | 'owner' | 'skip' | 'link'; from: string | null; to: string | null }

export interface Conflict { task: TaskId; field: JiraEdit['field']; expected: string | null; now: string | null }

export interface Setup {
  /** Where the page is open. */
  projectKey: string; me: PersonId; canEdit: boolean;
  plans: { id: string; title: string; date: Day; tasks: number; demo: boolean }[];
  /** What is missing before Still On can read this project, in plain words with one action each. Empty when ready. */
  missing: { text: string; action?: 'pick-date' | 'pick-tasks' | 'add-dates' }[];
  /** Set when this person can add the sample here but not delete its tasks. A sentence to show next to that button. */
  cantRemove?: string;
}

/**
 * Every failure a person can see. `text` is shown as it is. `latest` is the rescue as it stands after the failure,
 * so the page can go on without reloading. `left` lists changes that are still in Jira and could not be put back.
 */
export type Problem =
  | { code: 'conflict'; text: string; conflicts: Conflict[]; latest?: Rescue; left?: JiraEdit[] }
  | { code: 'stale'; text: string; latest: Rescue }
  | { code: 'not-allowed' | 'not-found' | 'too-big' | 'jira-down' | 'bad-input'; text: string; latest?: Rescue; left?: JiraEdit[] };

/** Work in another project that a repair would push back. Shown before anybody is asked. */
export interface Displaced { repair: string; task: TaskId; title: string; project: string; owner: PersonId | null; from: { start: Day; end: Day }; to: { start: Day; end: Day } }

/**
 * Whoever `startedBy` of the rescue in this reply is: they reported the delay and asked. They may own no task, so
 * `plan.people` may not have them. Missing without a rescue, and when Jira doesn't give the name.
 */
export interface MaybeAsker { asker?: Person }
/** Set when part of the plan is somewhere this person can't see. A sentence to show as it is. */
export interface MaybeIncomplete { incomplete?: string }
export type Reply<T> = { ok: true; data: T } | { ok: false; problem: Problem };

export interface Api {
  setup: { ask: Record<string, never>; reply: Setup };
  /** Open tasks of this project, so a person can choose which ones the date needs. */
  listTasks: { ask: { query?: string }; reply: { tasks: { id: TaskId; title: string; owner: string | null; start: Day | null; end: Day | null }[]; more: boolean } };
  createPlan: { ask: { title: string; date: Day; jql?: string; goalTask?: TaskId }; reply: Plan };
  readPlan: { ask: { plan: string }; reply: { plan: Plan; options: Option[]; rescue: Rescue | null; noticed: Slip[];
    /** What had to be assumed because Jira doesn't say, for example a task with only one date. */
    notes?: { task: TaskId; text: string }[] } & MaybeAsker & MaybeIncomplete };
  /** Pure calculation on current Jira data. Saves nothing, so it can run while a slider moves. */
  tryslip: { ask: { plan: string; slip: Slip }; reply: { result: RepairResult; options: Option[]; displaced?: Displaced[] } & MaybeIncomplete };
  /** An AI also has to pass the `proposal` it was given for this repair, so it can't start anything the person hasn't been shown. */
  startRescue: { ask: { plan: string; slip: Slip; repair: string; proposal?: string }; reply: { rescue: Rescue; result: RepairResult } };
  answer: { ask: { rescue: string; version: number; answer: Answer }; reply: { rescue: Rescue; result: RepairResult } & MaybeIncomplete };
  /** Compare with Jira without writing. */
  preview: { ask: { rescue: string }; reply: { edits: JiraEdit[]; conflicts: Conflict[] } };
  /** `note` is a sentence to show when the decision could not be written down in Confluence. */
  save: { ask: { rescue: string; version: number }; reply: { rescue: Rescue; edits: JiraEdit[]; note?: string } };
  undo: { ask: { rescue: string; version: number }; reply: { rescue: Rescue; conflicts: Conflict[] } };
  /** Asks everybody who hasn't answered once more, at most once an hour. */
  remind: { ask: { rescue: string; version: number }; reply: Rescue };
  drop: { ask: { rescue: string; version: number }; reply: Rescue };
  /** What a task's owner sees in the task panel. */
  readTask: { ask: { task: TaskId }; reply: { plan: Plan | null; recorded: Option[]; suggested: Option[]; question: { rescue: Rescue; option: Option; repair: Repair } | null } & MaybeAsker & MaybeIncomplete };
  recordOption: { ask: { task: TaskId; change: Change; hurt: Option['hurt']; loses: string; money?: number; how?: string }; reply: Option };
  forgetOption: { ask: { task: TaskId; option: string }; reply: { done: true } };
  /** Makes a part of the sample and says how far it is. Call it again until `made` equals `total`. */
  /** `launch` is a working day, at least 19 working days away. Without it, the launch is on the first possible day. */
  addSample: { ask: { projectKey: string; launch?: Day }; reply: { plan: string; made: number; total: number; /** As in `Setup`. */ cantRemove?: string } };
  /**
   * Removes a part, too. Call it again until `left` is 0. If tasks have to stay in Jira, the sample is gone from Still On
   * all the same, and the reply is a problem whose text begins with "The sample is gone" and names them.
   */
  removeSample: { ask: Record<string, never>; reply: { removed: number; left: number } };
}
/** Calls that only agents make. The page has no use for them, so its stand-in without Jira doesn't have to answer them. */
export interface AgentApi {
  /**
   * What would happen if this person, or whoever is asked for this change, said no. Calculated on a copy, on top of the
   * answers so far: nobody is asked and nothing is stored. `slip` and `repair` only count while nobody is being asked.
   * Without `person` and `change` it says how things stand now. `refused` is empty if the plan doesn't need them.
   * `listed` is true if `then` is one of the plans `tryslip` gives for this delay, so somebody could start with it.
   */
  whatIf: { ask: { plan: string; slip?: Slip; repair?: string; person?: PersonId; change?: string };
    reply: { slip: Slip; refused: { option: string; person: PersonId }[]; before: Repair | null; then: Repair | null; listed: boolean; result: RepairResult; options: Option[] } & MaybeIncomplete };
  /** The plans this person may open, in every project. For an agent outside Jira, which has no project open. */
  findPlans: { ask: Record<string, never>; reply: { plans: { id: string; title: string; date: Day; project: string }[]; /** There were too many projects to look at all of them. */ more: boolean } };
  /** The key of the plan's project, and addresses in this Jira. Those are missing when Jira doesn't say. */
  links: { ask: { plan: string }; reply: { project: string; site?: string; page?: string } };
}
export type Call = keyof Api;
