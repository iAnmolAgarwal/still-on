import type { Rescue } from '../core/api';
import type { Calendar, Day, Goal, Option, Person, PersonId, TaskId } from '../core/types';
import type { Seen } from './jira';
import type { Store } from './ports';
import { stop } from './trouble';

/** What Still On remembers about a plan. Dates, owners and links stay in Jira and are read fresh every time. */
export interface PlanRecord {
  id: string;
  title: string;
  date: Day;
  /** Key of the Jira project the plan lives in. Seeing this project is what lets a person open the plan. */
  project: string;
  projectName: string;
  /** Finds the plan's own tasks. Null when they are listed, as in the sample or when somebody ticked them. */
  jql: string | null;
  /** Tasks somebody ticked as needed for the date. Kept as a list, because a search for keys fails as soon as one is deleted. */
  picked?: TaskId[];
  goalTask: TaskId | null;
  /** Tasks of this plan, as last seen by somebody who opened it. */
  own: TaskId[];
  /** Work of the same people in other places, kept so it is never double-booked. */
  elsewhere: TaskId[];
  /** Fixed for the sample; worked out from the dates otherwise. */
  needs: TaskId[] | null;
  protects: Goal[];
  /** Dates as last agreed. A task whose end is later than this in Jira has slipped. */
  agreed: Record<TaskId, { start: Day; end: Day }>;
  calendar: Calendar;
  /** Changes of ours that a failed save left in Jira. Reading the plan looks past them, so nobody is blamed for them. */
  owed?: TaskEdit[];
  /** 'Today' means the same day for everybody who looks at the plan. */
  timeZone: string;
  /** Made-up people. Real ones come from Jira. */
  people: Person[];
  /** What the date is for, when that differs from the plan's own name. */
  goalTitle?: string;
  /** Only when somebody said what the money in this plan is in. */
  currency?: string;
  sample: boolean;
  createdBy: PersonId;
}

/** Task facts a rescue was calculated from. When one changes in Jira, agreements about it no longer hold. */
export interface Fact { start: Day | null; end: Day | null; owner: PersonId | null; status: string; skipped: boolean; blockers: string }

export interface TaskEdit { task: TaskId; field: 'start' | 'end' | 'owner' | 'skip' | 'link'; from: string | null; to: string | null }

export const flip = (edit: TaskEdit): TaskEdit => ({ ...edit, from: edit.to, to: edit.from });

/** What Jira holds now for the thing this edit is about. */
export const isMadeUp = (person: PersonId | null): boolean => !!person?.startsWith('demo:');
export function valueNow(task: Seen | undefined, edit: TaskEdit): string | null | undefined {
  if (!task) return undefined;
  switch (edit.field) {
    case 'start': return task.start;
    case 'end': return task.end;
    // Made-up people only exist in the sample. In a change between real people, what counts is who has it in Jira.
    case 'owner': return [task.owner, edit.from, edit.to].filter((p) => p?.startsWith('demo:')).length === 1 && isMadeUp(task.owner) ? task.assignee : task.owner;
    case 'skip': return task.skipped ? 'skipped' : null;
    case 'link': { const blocker = edit.from ?? edit.to!; return task.blockers.some((b) => b.key === blocker) ? blocker : null; }
  }
}

export interface RescueRecord extends Omit<Rescue, 'log'> {
  /** `tasks` says what an entry is about, so it can be kept from people who may not see those tasks. */
  log: { at: string; who: PersonId | 'plan-b'; text: string; tasks?: TaskId[] }[];
  facts: Record<TaskId, Fact>;
  /** Tasks where the person who started this may not comment. The question is only in the panel there. */
  quiet?: TaskId[];
  /** Options whose question is already on the task. */
  asked: string[];
  /** When people were last asked or reminded. */
  nudgedAt?: number;
  /** Written by a save. What undo puts back. */
  edits: TaskEdit[];
  /** Dates a task had to keep before this save, and since. Undo goes back to the first. */
  agreed?: { before: PlanRecord['agreed']; after: PlanRecord['agreed'] };
  /** Tasks that already have the comment about the save. */
  told: TaskId[];
  /**
   * Set while Jira is being written, together with what is being written. It is stored as a version of its own
   * before the first write, so nobody can answer meanwhile and a save that died can be picked up again.
   */
  busy?: { what: 'save' | 'undo'; at: number };
  /** The version the last save or undo was asked with, so a repeated request is recognised and not done twice. */
  askedWith?: number;
  /** The last save failed and nothing else happened since. Asking with its version again means: try again. */
  failed?: { askedWith: number; version: number };
  /** Versions that are still stored, and when each was written. */
  written?: { version: number; at: number }[];
}

export const planKey = (id: string) => `plan:${id}`;
const rescueKey = (id: string, version: number) => `rescue:${id}:${version}`;
const headKey = (id: string) => `rescue-head:${id}`;
const activeKey = (plan: string) => `active:${plan}`;
const placeKey = (plan: string, after: string | null) => `next:${plan}:${after ?? 'none'}`;
const optionsKey = (task: TaskId) => `options:${task}`;
/** Plans that live in a project, and plans that look at any task of a project. */
export const plansIn = (project: string) => `plans:${project}`;
export const plansWatching = (project: string) => `watching:${project}`;

export async function addTo(store: Store, key: string, value: string) {
  const list = (await store.get<string[]>(key)) ?? [];
  if (!list.includes(value)) await store.set(key, [...list, value]);
}
export async function takeFrom(store: Store, key: string, value: string) {
  const list = (await store.get<string[]>(key)) ?? [];
  if (list.includes(value)) await store.set(key, list.filter((v) => v !== value));
}

/** The shape of the ids Still On makes. Storage throws on a key with other characters in it, so anything else is simply not found. */
export const isId = (id: unknown): id is string => typeof id === 'string' && /^[a-z0-9]{1,40}$/i.test(id);
export const readPlanRecord = async (store: Store, id: unknown) => (isId(id) ? store.get<PlanRecord>(planKey(id)) : undefined);
export const writePlanRecord = (store: Store, record: PlanRecord) => store.set(planKey(record.id), record);

/**
 * A rescue is a chain of numbered versions. Writing version n+1 fails if somebody already did,
 * which is what stops two people from overwriting each other. The head only says where to start looking.
 */
export async function readRescue(store: Store, id: unknown): Promise<RescueRecord | undefined> {
  if (!isId(id)) return undefined;
  let version = (await store.get<number>(headKey(id))) ?? 1;
  // The head is written after the version itself, so there can be a newer one.
  let [latest, next] = await Promise.all([store.get<RescueRecord>(rescueKey(id, version)), store.get<RescueRecord>(rescueKey(id, version + 1))]);
  while (latest && next) {
    latest = next;
    version += 1;
    next = await store.get<RescueRecord>(rescueKey(id, version + 1));
  }
  return latest;
}
/**
 * How long a replaced version stays. A slow call still means to write the version after the one it read. If that
 * key were free again, its write would go through and bring back answers people have changed since. No call lives this long.
 */
const KEEP_VERSIONS = 15 * 60_000;
/** Storage takes 240 KiB per value. */
const MOST_BYTES = 240 * 1024;
/** Kept free until Jira is being changed, so there is always room to store how that went and what undo needs. */
const TO_FINISH = 40 * 1024;
/**
 * Writes the next version and returns it as stored, or null when somebody else already wrote it. `finishing` is
 * for what has to be stored because Jira was changed, or to get rid of the rescue.
 */
export async function writeRescue(store: Store, record: RescueRecord, at: number, finishing = false): Promise<RescueRecord | null> {
  const written = record.written ?? [];
  const old = written.filter((w) => w.version <= record.version - 2 && at - w.at > KEEP_VERSIONS);
  const next = { ...record, written: [...written.filter((w) => !old.includes(w)), { version: record.version, at }] };
  if (new TextEncoder().encode(JSON.stringify(next)).length > MOST_BYTES - (finishing ? 0 : TO_FINISH)) throw stop('too-big', "This has grown too large for Still On to store, so nothing was changed. Drop it, make your plan's search narrower, and start again.");
  if (!(await store.claim(rescueKey(record.id, record.version), next))) return null;
  await store.set(headKey(record.id), record.version);
  if (old.length) await store.remove(old.map((w) => rescueKey(record.id, w.version)));
  return next;
}

/**
 * What a save or an undo is writing right now, or was writing when it died. Some of it can be in Jira already.
 * Until it is finished, a plan is read as it was before, so nobody is blamed for a change of ours.
 */
export const underWay = (rescue: RescueRecord | null): TaskEdit[] =>
  (!rescue?.busy ? [] : rescue.busy.what === 'save' ? rescue.edits : rescue.edits.map(flip));

/** People still have to answer or save. */
export const isOpen = (r: RescueRecord): boolean => ['choosing', 'asking', 'agreed'].includes(r.stage);

/** The plan's last rescue, whatever became of it. */
export async function readCurrent(store: Store, plan: string): Promise<RescueRecord | null> {
  const id = await readActive(store, plan);
  return (id && (await readRescue(store, id))) || null;
}
/** The same for many plans in a few requests. Only for showing: storage doesn't promise that a batch is quite up to date. */
export async function readCurrents(store: Store, plans: string[]): Promise<Map<string, RescueRecord>> {
  const active = await store.getMany<string>(plans.map(activeKey));
  const heads = await store.getMany<number>([...active.values()].map(headKey));
  const at = (id: string, more = 0) => rescueKey(id, (heads.get(headKey(id)) ?? 1) + more);
  const found = await store.getMany<RescueRecord>([...active.values()].flatMap((id) => [at(id), at(id, 1)]));
  const result = new Map<string, RescueRecord>();
  for (const plan of plans) {
    const id = active.get(activeKey(plan));
    const rescue = id && (found.has(at(id, 1)) ? await readRescue(store, id) : found.get(at(id)));
    if (rescue) result.set(plan, rescue);
  }
  return result;
}
const readActive = (store: Store, plan: string) => store.get<string>(activeKey(plan));

/**
 * A plan has one rescue at a time. Each one takes the place right after the one before it, and a place can be
 * taken only once, so of two starts at the same moment one loses. `active:` only says where the last one is.
 */
export async function takePlace(store: Store, plan: string, after: string | null, rescue: string): Promise<{ first: string | null }> {
  if (await store.claim(placeKey(plan, after), rescue)) { await store.set(activeKey(plan), rescue); return { first: null }; }
  // Whoever was faster may have died before saying so.
  const first = (await rescuesOf(store, plan, after)).at(-1)!;
  await store.set(activeKey(plan), first);
  return { first };
}
async function rescuesOf(store: Store, plan: string, after: string | null = null): Promise<string[]> {
  const ids: string[] = [];
  for (let next = await store.get<string>(placeKey(plan, after)); next; next = await store.get<string>(placeKey(plan, next))) ids.push(next);
  return ids;
}
export const forgetRescue = async (store: Store, rescue: string) => store.remove([...(await store.list(`rescue:${rescue}:`)), headKey(rescue)]);
export async function forgetRescues(store: Store, plan: string) {
  const ids = await rescuesOf(store, plan);
  for (const id of ids) await forgetRescue(store, id);
  await store.remove([activeKey(plan), ...[null, ...ids].map((id) => placeKey(plan, id))]);
}

export const readOptions = async (store: Store, tasks: TaskId[]): Promise<Option[]> =>
  [...(await store.getMany<Option[]>(tasks.map(optionsKey))).values()].flat();
export const writeOptions = (store: Store, task: TaskId, options: Option[]) =>
  options.length ? store.set(optionsKey(task), options) : store.remove([optionsKey(task)]);
