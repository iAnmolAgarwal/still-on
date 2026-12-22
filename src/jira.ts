import type { Day, PersonId, TaskId } from '../core/types';
import { once, path, type As, type Caller, type Method, type Path } from './ports';
import { JiraRefused } from './trouble';

/** What Still On keeps on a Jira task itself, under this property. It travels with the task and goes when the task goes. */
export const MARK = 'still-on';
export interface Mark {
  /** Set on tasks Still On made as sample data. Only these are ever deleted. */
  sample?: string;
  /** The task's name in the sample, so a retry finds it again instead of making it twice. */
  part?: string;
  /** A made-up owner. Real owners are Jira assignees. */
  owner?: PersonId;
  /** Kind of work, to compare with finished tasks. Real tasks use their components and issue type. */
  kind?: string;
  /** The sample has two projects; they are told apart here because both live in one Jira project. */
  project?: string;
  /** Dates Jira has no field for on this task. */
  start?: Day;
  end?: Day;
  skipped?: boolean;
  /** How far a sample task is meant to be. Not every workflow has an "In Progress", or lets a task go to "Done" just like that. */
  status?: 'doing' | 'done';
  /** Sample history: working days it really took. */
  took?: number;
}

/** One Jira task as it stands right now. */
export interface Seen {
  id: string;
  key: TaskId;
  title: string;
  projectKey: string;
  projectName: string;
  owner: PersonId | null;
  ownerName: string | null;
  /** Whoever has it in Jira. Differs from `owner` only on sample tasks, which belong to made-up people. */
  assignee: PersonId | null;
  assigneeName: string | null;
  status: 'todo' | 'doing' | 'done';
  start: Day | null;
  end: Day | null;
  /** The field that holds this task's start date, if one does. */
  startField: string | null;
  skipped: boolean;
  labels: string[];
  /** Tasks that block this one, with the link that says so. */
  blockers: { key: TaskId; link: string }[];
  kinds: string[];
  mark: Mark;
  resolved: Day | null;
}

export interface Fields { start: string[] }
export const SKIPPED_LABEL = 'skipped-by-still-on';

const PAUSES = [300, 900, 2000];
const wait = (retryAfter: string | null, attempt: number) => {
  const seconds = Number(retryAfter);
  return retryAfter && Number.isFinite(seconds) ? seconds * 1000 : PAUSES[attempt] ?? 2000;
};

/** Jira explains itself in three different shapes, and Confluence in a fourth. */
function refusal(status: number, body: any): JiraRefused {
  const details = Array.isArray(body?.errors) ? body.errors.map((e: any) => e.elementErrors ?? { errorMessages: [e.title ?? e.message].filter(Boolean) }) : [body ?? {}];
  const messages = details.flatMap((d: any) => d.errorMessages ?? []);
  return new JiraRefused(status, messages.length || !body?.message ? messages : [String(body.message)], Object.assign({}, ...details.map((d: any) => (Array.isArray(d.errors) ? {} : d.errors ?? {}))));
}

/**
 * One request to Jira or Confluence. A 429 was never processed, so it is always tried again.
 * Other failures are tried again only when doing it twice gives the same result. `again` runs right before
 * another try, because the world can have changed during the pause: false means there is nothing left to do.
 */
export async function ask(caller: Caller, as: As, method: Method, to: Path, body?: unknown, options: { repeatable?: boolean; product?: 'jira' | 'confluence'; again?: () => Promise<boolean> } = {}): Promise<any> {
  const { world } = caller;
  const repeatable = options.repeatable ?? method !== 'POST';
  for (let attempt = 0; ; attempt++) {
    const reply = await world.http({ as, product: options.product ?? 'jira', method, path: to, body });
    if (reply.status >= 200 && reply.status < 300) return reply.body;
    const refused = refusal(reply.status, reply.body);
    const pause = wait(reply.retryAfter, attempt);
    const again = reply.status === 429 || (refused.busy && repeatable);
    if (!again || attempt >= PAUSES.length || world.now().getTime() + pause > caller.deadline) throw refused;
    await world.sleep(pause);
    if (options.again && !(await options.again())) return null;
  }
}

/** Runs `work` over `items`, a few at a time. After the first failure nothing new is started. */
export async function few<T, R>(items: T[], work: (item: T) => Promise<R>, width = 4): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  let failed: { error: unknown } | null = null;
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try { results[i] = await work(items[i]!); } catch (error) { failed ??= { error }; }
    }
  }));
  if (failed) throw (failed as { error: unknown }).error;
  return results;
}

const HOUR = 3_600_000;
/**
 * Start date is a custom field, so its id differs between sites and there can be several.
 * Best first: Jira's own field, then others of that name, then the one from Plans.
 */
export const findFields = (caller: Caller): Promise<Fields> => once(caller, 'fields', () => lookUpFields(caller));
async function lookUpFields(caller: Caller): Promise<Fields> {
  const { store, now } = caller.world;
  const kept = await store.get<{ at: number; fields: Fields }>('fields');
  if (kept && now().getTime() - kept.at < HOUR) return kept.fields;
  // Asked as the app, because the answer is kept for everybody. A person can be missing the fields of a project they can't open.
  const all: any[] = await ask(caller, 'app', 'GET', path`/rest/api/3/field`);
  const rank = (f: any) => {
    const names = [f.untranslatedName, f.name, ...(f.clauseNames ?? [])].map((n) => String(n ?? '').toLowerCase());
    if (f.schema?.type !== 'date' || !f.custom) return 0;
    if (names.includes('start date')) return f.id === 'customfield_10015' ? 4 : f.scope ? 2 : 3;
    return names.includes('target start') ? 1 : 0;
  };
  const start = all.filter(rank).sort((a, b) => rank(b) - rank(a) || String(a.id).localeCompare(String(b.id))).map((f) => String(f.id));
  await store.set('fields', { at: now().getTime(), fields: { start } });
  return { start };
}

const wanted = (fields: Fields) => ['summary', 'status', 'assignee', 'duedate', 'issuelinks', 'project', 'labels', 'resolutiondate', 'components', 'issuetype', ...fields.start];
/** Issue types everybody has say nothing about the kind of work. */
const PLAIN_TYPES = /^(task|sub-?task|story|epic|bug|feature|request)$/i;
const kindsOf = (f: any): string[] => [...(f.components ?? []).map((c: any) => String(c.name)), ...(f.issuetype?.name && !PLAIN_TYPES.test(f.issuetype.name) ? [String(f.issuetype.name)] : [])];
const isBlocking = (type: any) => /block/i.test(`${type?.name} ${type?.inward} ${type?.outward}`);
const day = (value: unknown): Day | null => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null);

export function readIssue(issue: any, fields: Fields): Seen {
  const f = issue.fields ?? {};
  const mark: Mark = issue.properties?.[MARK] ?? {};
  const startField = fields.start.find((id) => day(f[id])) ?? null;
  const category = f.status?.statusCategory?.key;
  return {
    id: String(issue.id),
    key: issue.key,
    title: f.summary ?? issue.key,
    projectKey: f.project?.key ?? issue.key.replace(/-\d+$/, ''),
    projectName: mark.project ?? f.project?.name ?? '',
    owner: mark.owner ?? f.assignee?.accountId ?? null,
    ownerName: mark.owner ? null : f.assignee?.displayName ?? null,
    assignee: f.assignee?.accountId ?? null,
    assigneeName: f.assignee?.displayName ?? null,
    status: category === 'done' ? 'done' : category === 'indeterminate' ? 'doing' : 'todo',
    start: startField ? day(f[startField]) : mark.start ?? null,
    end: day(f.duedate) ?? mark.end ?? null,
    startField,
    skipped: Boolean(mark.skipped) || (f.labels ?? []).includes(SKIPPED_LABEL),
    labels: f.labels ?? [],
    blockers: (f.issuelinks ?? []).filter((l: any) => l.inwardIssue && isBlocking(l.type)).map((l: any) => ({ key: l.inwardIssue.key, link: String(l.id) })),
    kinds: mark.kind ? [mark.kind] : kindsOf(f),
    mark,
    resolved: day(f.resolutiondate),
  };
}

/** Reads tasks by key straight from Jira's database, so it is never behind. Tasks the caller can't see are simply absent. */
export async function fetchTasks(caller: Caller, as: As, keys: TaskId[]): Promise<Seen[]> {
  if (!keys.length) return [];
  const fields = await findFields(caller);
  const groups = Array.from({ length: Math.ceil(keys.length / 100) }, (_, i) => keys.slice(i * 100, i * 100 + 100));
  const pages = await few(groups, (issueIdsOrKeys) => ask(caller, as, 'POST', path`/rest/api/3/issue/bulkfetch`, { issueIdsOrKeys, fields: wanted(fields), properties: [MARK] }, { repeatable: true }));
  return pages.flatMap((page) => page.issues ?? []).map((issue) => readIssue(issue, fields));
}

/** Finds tasks by search. The index can lag by seconds, so use it to discover tasks, not to check their dates. */
export async function searchTasks(caller: Caller, as: As, jql: string, limit: number): Promise<{ tasks: Seen[]; more: boolean }> {
  const fields = await findFields(caller);
  const tasks: Seen[] = [];
  let nextPageToken: string | undefined;
  do {
    const page = await ask(caller, as, 'POST', path`/rest/api/3/search/jql`, { jql, maxResults: Math.min(100, limit - tasks.length), fields: wanted(fields), properties: [MARK], ...(nextPageToken ? { nextPageToken } : {}) }, { repeatable: true });
    tasks.push(...(page.issues ?? []).map((issue: any) => readIssue(issue, fields)));
    nextPageToken = page.nextPageToken ?? undefined;
  } while (nextPageToken && tasks.length < limit);
  return { tasks, more: Boolean(nextPageToken) };
}

export type Permission = 'BROWSE_PROJECTS' | 'CREATE_ISSUES' | 'EDIT_ISSUES' | 'SCHEDULE_ISSUES' | 'ASSIGN_ISSUES' | 'LINK_ISSUES' | 'DELETE_ISSUES' | 'TRANSITION_ISSUES' | 'ADD_COMMENTS';
export async function myPermissions(caller: Caller, projectKey: string, names: Permission[]): Promise<Set<Permission>> {
  try {
    const reply = await ask(caller, 'user', 'GET', `${path`/rest/api/3/mypermissions?projectKey=${projectKey}`}&permissions=${names.join(',')}` as Path);
    return new Set(names.filter((name) => reply.permissions?.[name]?.havePermission));
  } catch (error) {
    if (error instanceof JiraRefused && (error.status === 404 || error.status === 403 || error.status === 401)) return new Set();
    throw error;
  }
}

/** For each permission, the tasks (by numeric id) where the signed-in person does not have it. */
export async function lacking(caller: Caller, need: Map<Permission, Seen[]>): Promise<{ permission: Permission; tasks: Seen[] }[]> {
  const rows = [...need].filter(([, tasks]) => tasks.length);
  if (!rows.length) return [];
  const reply = await ask(caller, 'user', 'POST', path`/rest/api/3/permissions/check`, {
    projectPermissions: rows.map(([permission, tasks]) => ({ permissions: [permission], issues: tasks.map((t) => Number(t.id)) })),
  }, { repeatable: true });
  const granted = new Map<string, Set<string>>((reply.projectPermissions ?? []).map((g: any) => [g.permission, new Set((g.issues ?? []).map(String))]));
  return rows.map(([permission, tasks]) => ({ permission, tasks: tasks.filter((t) => !granted.get(permission)?.has(t.id)) })).filter((row) => row.tasks.length);
}

export async function blockType(caller: Caller): Promise<string> {
  const reply = await ask(caller, 'user', 'GET', path`/rest/api/3/issueLinkType`);
  const type = (reply.issueLinkTypes ?? []).find((t: any) => /^blocks$/i.test(t.name)) ?? (reply.issueLinkTypes ?? []).find(isBlocking);
  if (!type) throw new JiraRefused(404, ['This Jira has no "Blocks" link type.'], {});
  return String(type.id);
}

/** Says that `blocker` blocks `blocked`. Jira ignores a link that is already there. */
export const link = (caller: Caller, as: As, type: string, blocker: TaskId, blocked: TaskId) =>
  ask(caller, as, 'POST', path`/rest/api/3/issueLink`, { type: { id: type }, inwardIssue: { key: blocker }, outwardIssue: { key: blocked } }, { repeatable: true });
