/**
 * The shared shape of Still On. Pure data: no Jira, no Forge, no React in core/.
 * Every other part (engine, Forge functions, page, Rovo and MCP tools) speaks these types.
 */

/** 'YYYY-MM-DD'. A whole day; a task occupies its start day and its end day. */
export type Day = string;
/** Jira issue key, for example 'KET-7'. */
export type TaskId = string;
/** Atlassian account id, or 'demo:priya' for a made-up person in sample data. */
export type PersonId = string;

export interface Person { id: PersonId; name: string; demo?: boolean }

export interface Task {
  id: TaskId;
  title: string;
  project: string;
  owner: PersonId | null;
  status: 'todo' | 'doing' | 'done';
  /** Planned dates as they stand in Jira. Length is counted in working days between them. */
  start: Day;
  end: Day;
  blockedBy: TaskId[];
  /** Kind of work ('Photography'), used only to compare with finished tasks of the same kind. */
  type?: string;
}

/** A date that must not move. The main goal is the one being saved; the others are protected. */
export interface Goal { id: string; title: string; date: Day; needs: TaskId[]; project: string }

export interface Calendar {
  /** 0 = Sunday. Days nobody works. */
  weekend: number[];
  holidays: Day[];
  away: Record<PersonId, Day[]>;
}

export interface Plan {
  id: string;
  title: string;
  today: Day;
  tasks: Task[];
  people: Person[];
  goal: Goal;
  protectedGoals: Goal[];
  calendar: Calendar;
  /** Three-letter code for every `money` in this plan, for example 'EUR'. Left out when nobody said. */
  currency?: string;
}

/** One late fact: this task will end this many working days later than planned. */
export interface Slip { task: TaskId; days: number; reason?: string }

/** The only things a repair may ask for. */
export type Change =
  | { kind: 'shorten'; task: TaskId; days: number }
  | { kind: 'skip'; task: TaskId }
  | { kind: 'handover'; task: TaskId; to: PersonId }
  /** Start `task` while `before` is still running: that one link stops blocking. */
  | { kind: 'overlap'; task: TaskId; before: TaskId }
  /** Do this task later than planned, so its owner is free for something that matters more. */
  | { kind: 'later'; task: TaskId; days: number };

/** Where an option came from. 'recorded' was written down by the owner. 'evidence' is only a question worth asking. */
export interface Evidence { text: string; tasks?: TaskId[]; url?: string }
export interface Option {
  id: string;
  change: Change;
  /** How, in the owner's words, starting with a verb: "Send the kettles by express van". */
  how?: string;
  /** Everyone who has to say yes. Never empty. */
  ask: PersonId[];
  /** How much this hurts, 1 (barely) to 5 (badly), and in words what is lost. */
  hurt: 1 | 2 | 3 | 4 | 5;
  loses: string;
  /** In the plan's own currency, if somebody stated one. Never guessed. */
  money?: number;
  source: 'recorded' | 'evidence' | 'counter';
  evidence: Evidence[];
  /**
   * "One day sooner, but only if the training moves." Ids of options that must be in the same repair.
   * Each of those still needs a yes from its own people.
   */
  onlyWith?: string[];
}

export type Answer =
  | { option: string; person: PersonId; verdict: 'yes'; at: string }
  | { option: string; person: PersonId; verdict: 'no'; reason: string; at: string }
  /** "Not that, but this": replaces the option by one the person has already agreed to. */
  | { option: string; person: PersonId; verdict: 'counter'; offer: Option; reason?: string; at: string };

export interface Slot { start: Day; end: Day; owner: PersonId | null; skipped?: boolean }
export type Schedule = Record<TaskId, Slot>;

export type RepairStyle = 'cheapest' | 'fewest-people' | 'nothing-dropped';
export interface Repair {
  id: string;
  options: string[];
  styles: RepairStyle[];
  schedule: Schedule;
  finish: Day;
  hurt: number;
  money: number;
  /** People who still have to answer. Those who already said yes are not asked twice. */
  toAsk: PersonId[];
  /** Protected goals the slip alone already makes late. The repair does not make them worse. */
  alsoLate?: LateGoal[];
}

export interface LateGoal { goal: string; daysLate: number }

/** What the slip does if nothing is changed. `alsoLate` names the other goals it makes late. */
export interface Without { finish: Day; daysLate: number; schedule: Schedule; alsoLate?: LateGoal[] }

export type RepairResult =
  | { kind: 'on-track'; finish: Day; spareDays: number; schedule: Schedule;
      /** The main date is safe, but the slip makes these other goals late. */
      alsoLate?: LateGoal[] }
  | { kind: 'plans'; repairs: Repair[]; without: Without; proof: Proof;
      /** Questions nobody has answered yet that could make the cheapest repair hurt less, best first. */
      worthAsking?: WouldHelp[];
      /** The plans are proven, but there was no time to look for every question. */
      questionsCut?: true }
  | { kind: 'impossible'; earliest: Day; best: Repair | null; without: Without; wouldHelp: WouldHelp[]; proof: Proof;
      /** It is proven that no plan works, but there was no time to look for every question. */
      questionsCut?: true };

/** Answers "why not something cheaper?". Counts are real counts from the search. */
export interface Proof {
  /** Combinations looked at one by one. */
  checked: number;
  /** All combinations the usable options allow. Those not in `checked` were ruled out in groups, see ENGINE.md. */
  possible: number;
  /**
   * For the cheapest repair (or the best one, if impossible): remove any single option and this is how late it gets.
   * `hurtsGoal` is set when the date would hold but this protected goal would not.
   */
  needed: { option: string; daysLateWithout: number; hurtsGoal?: string }[];
  /** Cheaper sets that nearly worked, and what stopped them. */
  nearMisses: { options: string[]; because: 'too-late' | 'double-booked' | 'hurts-other-goal'; detail: string }[];
  /** Conditions that can't hold together, smallest set first. */
  contradictions?: Contradiction[];
}

/** 'clash': the options exclude each other. 'gone': a condition names an option that was refused, replaced or can't be used. */
export interface Contradiction { options: string[]; because: 'clash' | 'gone'; detail: string }

/** The smallest unrecorded change that would make it possible, phrased as a question to a person. */
export interface WouldHelp {
  task: TaskId; person: PersonId | null; needDays: number;
  /** Only in `worthAsking`: the hurt left in the cheapest repair if the answer is yes. */
  hurtThen?: number;
}
