import { addWorkingDays } from './calendar';
import type { FinishedTask } from './evidence';
import type { Calendar, Day, Option, Person, Plan, Slip, Task, TaskId } from './types';

export interface Sample {
  plan: Plan;
  /** What the owners wrote down beforehand. */
  options: Option[];
  /** Older work, so there is something to compare with. */
  finished: (FinishedTask & { start: Day; end: Day })[];
  /** The delay the story starts with: the box printer is four days late. */
  slip: Slip;
}

const KET = 'KET';
const FAIR = 'FAIR';

const PEOPLE: Person[] = ['Aisha', 'Jonas', 'Leo', 'Mei', 'Priya', 'Tomas']
  .map((name) => ({ id: `demo:${name.toLowerCase()}`, name, demo: true }));

/** Days are working days, and the launch is on day 19. Without a chosen launch date, day 0 is today, or the next working day if today is a day off. */
type Row = [id: TaskId, title: string, owner: string, from: number, to: number, blockedBy: TaskId[], type: string, status?: Task['status']];

/**
 * The boxes hold up the launch: artwork, printing, packing, delivery, rehearsal, launch, without a day to spare.
 * Everything else has room, so a late printer moves these tasks and nothing more.
 */
const LAUNCH: Row[] = [
  ['KET-1', 'Agree the launch price', 'aisha', -9, -8, [], 'Decision', 'done'],
  ['KET-2', 'Pass the safety test', 'jonas', -12, -8, [], 'Testing', 'done'],
  ['KET-3', 'Choose the box printer', 'tomas', -7, -4, [], 'Buying', 'done'],
  ['KET-4', 'Box artwork', 'priya', -1, 6, ['KET-3'], 'Artwork', 'doing'],
  ['KET-5', 'Print the boxes', 'tomas', 7, 11, ['KET-4'], 'Printing'],
  ['KET-6', 'Pack 500 kettles', 'jonas', 12, 14, ['KET-2', 'KET-5'], 'Packing'],
  ['KET-7', 'Deliver to shops', 'jonas', 15, 17, ['KET-6'], 'Delivery'],
  ['KET-8', 'Shop rehearsal', 'leo', 18, 18, ['KET-7'], 'Event'],
  ['KET-9', 'Photograph the kettle', 'mei', 1, 3, ['KET-2'], 'Photography'],
  ['KET-10', 'Write the shop page', 'aisha', 4, 8, ['KET-1', 'KET-9'], 'Writing'],
  ['KET-11', 'Build the shop page', 'leo', 9, 13, ['KET-10'], 'Web page'],
  ['KET-12', 'Write the press release', 'aisha', 9, 11, ['KET-1'], 'Writing'],
  ['KET-13', 'Invite the press', 'aisha', 12, 14, ['KET-12'], 'Press'],
  ['KET-14', 'Launch day', 'aisha', 19, 19, ['KET-8', 'KET-11', 'KET-13'], 'Event'],
];
const FAIR_STAND: Row[] = [
  ['FAIR-1', "Priya's training", 'mei', 4, 4, [], 'Training'],
  ['FAIR-2', 'Design the fair stand', 'mei', 6, 10, [], 'Design'],
  ['FAIR-3', 'Build the fair stand', 'mei', 13, 18, ['FAIR-2'], 'Building'],
  ['FAIR-4', 'Take the stand to the fair', 'jonas', 23, 24, ['FAIR-1', 'FAIR-3'], 'Delivery'],
];
const EARLIER: [id: TaskId, title: string, owner: string, type: string, start: number, days: number][] = [
  ['KET-31', 'Write the toaster page', 'priya', 'Writing', -60, 3],
  ['KET-32', 'Write the care guide', 'aisha', 'Writing', -52, 3],
  ['KET-33', 'Write the spring newsletter', 'priya', 'Writing', -44, 2],
  ['KET-34', 'Write the shop posters', 'priya', 'Writing', -30, 4],
  ['KET-35', 'Print the care guide', 'tomas', 'Printing', -48, 5],
  ['KET-36', 'Print the shop posters', 'tomas', 'Printing', -25, 6],
  ['KET-37', 'Photograph the toaster', 'mei', 'Photography', -64, 3],
  ['KET-38', 'Photograph the spring range', 'mei', 'Photography', -40, 4],
  ['KET-39', 'Build the toaster page', 'leo', 'Web page', -56, 5],
  ['KET-40', 'Toaster box artwork', 'priya', 'Artwork', -75, 9],
];

const by = (owner: string) => [`demo:${owner}`];
/** `loses` is empty where the only price is money. */
const OPTIONS: Option[] = [
  {
    id: 'express-van', change: { kind: 'shorten', task: 'KET-7', days: 2 }, how: 'Send the kettles by express van',
    ask: by('jonas'), hurt: 1, loses: '', money: 640, source: 'recorded',
    evidence: [{ text: 'The van reaches every shop in one day instead of three.' }],
  },
  {
    id: 'artwork-sooner', change: { kind: 'shorten', task: 'KET-4', days: 1 }, how: 'Finish the box artwork a day sooner',
    ask: by('priya'), hurt: 1, loses: 'one round of proofs', source: 'recorded',
    evidence: [{ text: 'Two rounds of proofs are planned. One would do.' }],
  },
  {
    id: 'no-rehearsal', change: { kind: 'skip', task: 'KET-8' }, how: 'Skip the shop rehearsal',
    ask: by('leo'), hurt: 1, loses: 'the shop rehearsal', source: 'recorded',
    evidence: [{ text: 'The shops have launched a kettle before.' }],
  },
  {
    id: 'saturday-print', change: { kind: 'shorten', task: 'KET-5', days: 1 }, how: 'Pay for a Saturday print run',
    ask: by('tomas'), hurt: 2, loses: '', money: 900, source: 'recorded',
    evidence: [{ text: 'The printer can run one Saturday shift.' }],
  },
  {
    id: 'plain-boxes', change: { kind: 'shorten', task: 'KET-5', days: 4 }, how: 'Use plain boxes',
    ask: by('tomas'), hurt: 5, loses: 'the printed box', money: 180, source: 'recorded',
    evidence: [{ text: 'Plain boxes are in stock. Only the stickers have to be printed.' }],
  },
  {
    id: 'training-later', change: { kind: 'later', task: 'FAIR-1', days: 17 }, how: "Move Priya's training to after the launch",
    ask: by('mei'), hurt: 1, loses: 'the early training day', source: 'recorded',
    evidence: [{ text: 'The fair opens a week after the launch, so there is still time to train.' }],
  },
];

const LAUNCH_DAY = 19;
const CALENDAR: Calendar = { weekend: [0, 6], holidays: [], away: {} };

/** The earliest launch day that leaves room for every task: about four weeks away. */
export function firstLaunchDay(today: Day): Day { return addWorkingDays(CALENDAR, today, LAUNCH_DAY); }

/**
 * A made-up kettle launch. Every date follows from `today`, so it is never out of date.
 * With a later `launch`, the open tasks move along with it, and finished work stays in the past.
 */
export function sampleLaunch(today: Day, launch: Day = firstLaunchDay(today)): Sample {
  const calendar = structuredClone(CALENDAR);
  const past = (n: number) => addWorkingDays(calendar, today, n);
  const day = (n: number) => addWorkingDays(calendar, launch, n - LAUNCH_DAY);
  const task = (project: string) => ([id, title, owner, from, to, blockedBy, type, status = 'todo']: Row): Task =>
    ({ id, title, project, owner: `demo:${owner}`, status, start: (status === 'done' ? past : day)(from), end: (status === 'done' ? past : day)(to), blockedBy: [...blockedBy], type });
  return {
    plan: {
      id: 'sample', title: 'Juniper kettle launch', today, currency: 'EUR',
      tasks: [...LAUNCH.map(task(KET)), ...FAIR_STAND.map(task(FAIR))],
      people: PEOPLE.map((p) => ({ ...p })),
      goal: { id: 'launch', title: 'Juniper launch day', date: day(LAUNCH_DAY), needs: ['KET-14'], project: KET },
      protectedGoals: [{ id: 'fair', title: 'Kitchen fair', date: day(25), needs: ['FAIR-4'], project: FAIR }],
      calendar,
    },
    options: structuredClone(OPTIONS),
    finished: EARLIER.map(([id, title, owner, type, start, days]) =>
      ({ id, title, type, owner: `demo:${owner}`, days, start: past(start), end: past(start + days - 1) })),
    slip: { task: 'KET-5', days: 4, reason: 'The box printer is four days late.' },
  };
}
