/**
 * A Jira that behaves like the real one where it hurts: fields that aren't on a screen, projects a person can't
 * see, permissions, rate limits, a search index that lags, and requests that fail halfway.
 */
import type { Caller, HttpReply, HttpRequest, Store, World } from '../../src/ports';

export const START = 'customfield_10015';
type Status = 'todo' | 'doing' | 'done';
const STATUS = { todo: { id: '1', name: 'To Do', key: 'new' }, doing: { id: '2', name: 'In Progress', key: 'indeterminate' }, done: { id: '3', name: 'Done', key: 'done' } } as const;
const KEY_RULE = /^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/;
const copy = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export interface Issue {
  id: string; key: string; project: string; summary: string; status: Status; assignee: string | null; due: string | null; start: string | null;
  labels: string[]; components: string[]; type: string; resolved: string | null; properties: Record<string, any>; comments: { author: string; body: any; properties: any[] }[];
  history: { at: string; to: string }[]; indexed: boolean; subtasks: boolean;
  /** A security level: these people can open the project, but not this task. */
  hiddenFrom?: Set<string>;
  /** Nobody has touched it in the last 60 days. */
  forgotten?: boolean;
}
export interface Project { key: string; name: string; /** What its workflow has. Jira's own "Task tracking" template has no "In Progress". */ steps: Status[]; startField: boolean; dueField: boolean; labelsField: boolean; required: string[]; /** Real Jira's edit call ignores screens. With this it refuses fields that aren't on one. */ strictEdit: boolean; lead: string | null; hiddenFrom: Set<string>; cant: Map<string, Set<string>> }
export interface Seed { summary?: string; status?: Status; assignee?: string | null; due?: string | null; start?: string | null; blockedBy?: string[]; components?: string[]; type?: string; resolved?: string; startedAt?: string; properties?: Record<string, any> }

const ALL = ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'EDIT_ISSUES', 'SCHEDULE_ISSUES', 'ASSIGN_ISSUES', 'LINK_ISSUES', 'DELETE_ISSUES', 'TRANSITION_ISSUES', 'ADD_COMMENTS'];

export class FakeJira {
  issues = new Map<string, Issue>();
  links: { id: string; blocker: string; blocked: string }[] = [];
  projects = new Map<string, Project>();
  people = new Map<string, string>();
  today = () => '2027-01-04';
  pages: { title: string; body: string; spaceId: string }[] = [];
  confluence = true;
  /** Only a space with the project's key belongs to the project. The first one is for the whole company. */
  spaces = [{ id: '55', key: 'TEAM' }];
  linking = true;
  /** New tasks reach the search index only after this many searches, like the real one after some seconds. */
  indexLag = false;
  log: (HttpRequest & { person: string; status: number })[] = [];
  private faults: { match: (r: HttpRequest) => boolean; reply?: Partial<HttpReply>; then?: () => void; after?: boolean; times: number }[] = [];
  private next = 10001;

  project(key: string, options: Partial<Omit<Project, 'key'>> = {}) {
    this.projects.set(key, { key, name: `${key} project`, steps: ['todo', 'doing', 'done'], startField: true, dueField: true, labelsField: true, required: [], strictEdit: false, lead: null, hiddenFrom: new Set(), cant: new Map(), ...options });
    return this;
  }
  person(id: string, name: string) { this.people.set(id, name); return this; }
  task(key: string, seed: Seed = {}): Issue {
    const status = seed.status ?? 'todo';
    const issue: Issue = {
      id: String(this.next++), key, project: key.split('-')[0]!, summary: seed.summary ?? `Task ${key}`, status, assignee: seed.assignee ?? null, due: seed.due ?? null, start: seed.start ?? null,
      labels: [], components: seed.components ?? [], type: seed.type ?? 'Task', resolved: seed.resolved ?? null, properties: seed.properties ?? {}, comments: [],
      history: [...(seed.startedAt ? [{ at: `${seed.startedAt}T09:00:00.000+0000`, to: '2' }] : []), ...(seed.resolved ? [{ at: `${seed.resolved}T15:00:00.000+0000`, to: '3' }] : [])], indexed: true, subtasks: false,
    };
    this.issues.set(key, issue);
    for (const b of seed.blockedBy ?? []) this.links.push({ id: String(this.next++), blocker: b, blocked: key });
    return issue;
  }
  get(key: string) { return this.issues.get(key)!; }
  blockers(key: string) { return this.links.filter((l) => l.blocked === key).map((l) => l.blocker).sort(); }
  /** What a person would compare: everything about the tasks except comments and Still On's own notes. */
  snapshot() { return copy([...this.issues.values()].map((i) => [i.key, i.summary, i.status, i.assignee, i.start, i.due, [...i.labels].sort(), this.blockers(i.key)])); }
  writes() { return this.log.filter((r) => r.method !== 'GET' && !/search|bulkfetch|permissions\/check/.test(r.path)); }
  comments(key: string) { return this.get(key).comments.map((c) => JSON.stringify(c.body)); }

  /** The next `times` matching requests get this reply instead. With `after`, Jira does the work and the reply is lost. */
  fail(match: (r: HttpRequest) => boolean, reply: Partial<HttpReply>, times = 1, after = false) { this.faults.push({ match, reply, times, after }); }
  /** The outage is over. */
  heal() { this.faults = []; }
  /** Runs once, right before the next matching request. */
  before(match: (r: HttpRequest) => boolean, then: () => void) { this.faults.push({ match, then, times: 1 }); }

  request(r: HttpRequest, person: string): HttpReply {
    const who = r.as === 'app' ? 'app' : person;
    let reply: HttpReply | undefined;
    for (const fault of this.faults) {
      if (fault.times <= 0 || !fault.match(r)) continue;
      fault.times -= 1;
      if (fault.then) { fault.then(); continue; }
      if (fault.after) this.answer(r, who);
      reply = { status: 500, retryAfter: null, body: null, ...fault.reply };
      break;
    }
    reply ??= this.answer(r, who);
    this.log.push({ ...copy(r), person: who, status: reply.status });
    return copy(reply);
  }

  private seesTask(who: string, i: Issue) { return this.sees(who, i.project) && !i.hiddenFrom?.has(who); }
  private sees(who: string, project: string) { const p = this.projects.get(project); return !!p && !p.hiddenFrom.has(who); }
  private may(who: string, project: string, permission: string) { return this.sees(who, project) && !this.projects.get(project)!.cant.get(who)?.has(permission); }

  private view(i: Issue, who: string, asked: any) {
    const other = (key: string) => { const o = this.get(key); return { id: o.id, key, fields: { summary: o.summary } }; };
    const type = { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };
    const p = this.projects.get(i.project)!;
    return {
      id: i.id, key: i.key,
      fields: {
        summary: i.summary, project: { key: i.project, name: p.name }, labels: i.labels, components: i.components.map((name) => ({ name })), issuetype: { name: i.type },
        status: { ...STATUS[i.status], statusCategory: { key: STATUS[i.status].key } }, resolutiondate: i.resolved && `${i.resolved}T15:00:00.000+0000`,
        assignee: i.assignee ? { accountId: i.assignee, displayName: this.people.get(i.assignee) ?? i.assignee } : null,
        duedate: i.due, [START]: i.start,
        // Jira leaves out links to tasks the person can't see, without a word.
        issuelinks: this.links.flatMap((l): object[] => (l.blocked === i.key && this.issues.has(l.blocker) && this.seesTask(who, this.get(l.blocker)) ? [{ id: l.id, type, inwardIssue: other(l.blocker) }] : l.blocker === i.key && this.issues.has(l.blocked) && this.seesTask(who, this.get(l.blocked)) ? [{ id: l.id, type, outwardIssue: other(l.blocked) }] : [])),
      },
      properties: Object.fromEntries((asked.properties ?? []).filter((k: string) => k in i.properties).map((k: string) => [k, i.properties[k]])),
    };
  }

  private search(jql: string, who: string): Issue[] {
    const [where] = jql.split(/ ORDER BY /i);
    const found = [...this.issues.values()].filter((i) => this.seesTask(who, i) && i.indexed && where!.split(' AND ').every((raw) => {
      const c = raw.trim();
      const quoted = [...c.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
      if (/^project =/.test(c)) return i.project === quoted[0];
      if (/^project !=/.test(c)) return i.project !== quoted[0];
      if (/^\(statusCategory != Done OR/.test(c)) return i.status !== 'done' || !i.forgotten;
      if (/^statusCategory != Done/.test(c)) return i.status !== 'done';
      if (/^statusCategory = Done/.test(c)) return i.status === 'done';
      if (/^assignee in/.test(c)) return !!i.assignee && quoted.includes(i.assignee);
      if (/^summary ~/.test(c)) return i.summary.toLowerCase().split(/\W+/).some((w) => w.startsWith(quoted[0]!.replace('*', '').toLowerCase()));
      if (/^duedate >=/.test(c)) return !!i.due && i.due >= quoted[0]!;
      if (/^labels =/.test(c)) return i.labels.includes(quoted[0]!);
      if (/^(created|resolutiondate) >=/.test(c)) return true;
      throw new Error(`The fake Jira can't read this part of a search: ${c}`);
    }));
    if (this.indexLag) this.issues.forEach((i) => { i.indexed = true; });
    return found;
  }

  private answer(r: HttpRequest, who: string): HttpReply {
    const ok = (body: unknown, status = 200): HttpReply => ({ status, retryAfter: null, body });
    const no = (status: number, errorMessages: string[] = [], errors: Record<string, string> = {}): HttpReply => ({ status, retryAfter: null, body: { errorMessages, errors } });
    const url = new URL(r.path, 'https://x.test');
    const body = r.body as any;
    const parts = url.pathname.split('/').map(decodeURIComponent);
    const visible = (key: string) => { const i = [...this.issues.values()].find((x) => x.key === key || x.id === key); return i && this.seesTask(who, i) ? i : undefined; };

    if (r.product === 'confluence') {
      if (!this.confluence) return no(404);
      if (url.pathname === '/wiki/api/v2/spaces') return ok({ results: this.spaces.filter((s) => !url.searchParams.has('keys') || url.searchParams.get('keys')!.split(',').includes(s.key)) });
      if (this.pages.some((p) => p.title === body.title)) return { status: 400, retryAfter: null, body: { errors: [{ status: 400, title: 'A page with this title already exists' }] } };
      this.pages.push({ title: body.title, body: body.body.value, spaceId: body.spaceId });
      return ok({ id: '9', _links: { base: 'https://x.test/wiki', webui: `/spaces/${this.spaces.find((s) => s.id === body.spaceId)!.key}/pages/9` } });
    }
    const at = url.pathname.replace('/rest/api/3/', '');
    if (at === 'field') return ok([{ id: 'duedate', name: 'Due date', custom: false, schema: { type: 'date' } }, { id: 'customfield_10999', name: 'Start date', custom: true, scope: { type: 'PROJECT' }, schema: { type: 'date' } }, { id: START, name: 'Startdatum', untranslatedName: 'Start date', custom: true, schema: { type: 'date' } }]);
    if (at === 'serverInfo') return ok({ baseUrl: 'https://kettle.example.com', deploymentType: 'Cloud' });
    if (at === 'myself') return ok({ accountId: who, timeZone: 'Europe/Berlin', displayName: this.people.get(who) });
    if (at === 'user') { const id = url.searchParams.get('accountId')!; return this.people.has(id) ? ok({ accountId: id, displayName: this.people.get(id) }) : no(404); }
    if (at === 'status') return ok(Object.values(STATUS).map((s) => ({ id: s.id, name: s.name, statusCategory: { key: s.key } })));
    if (at === 'issueLinkType') return this.linking ? ok({ issueLinkTypes: [{ id: '10003', name: 'Relates', inward: 'relates to', outward: 'relates to' }, { id: '10000', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }] }) : no(404, ['Issue linking is currently disabled.']);
    if (at === 'mypermissions') {
      const project = url.searchParams.get('projectKey')!;
      if (!this.sees(who, project)) return no(404, [`No project could be found with key '${project}'.`]);
      return ok({ permissions: Object.fromEntries(url.searchParams.get('permissions')!.split(',').map((p) => { if (!ALL.includes(p)) throw new Error(`Unknown permission ${p}`); return [p, { havePermission: this.may(who, project, p) }]; })) });
    }
    if (at === 'permissions/check') return ok({ projectPermissions: body.projectPermissions.flatMap((g: any) => g.permissions.map((permission: string) => ({ permission, issues: g.issues.filter((id: number) => { const i = visible(String(id)); return i && this.may(who, i.project, permission); }) }))) });
    if (at === 'search/jql') {
      if (/nonsense/.test(body.jql)) return no(400, ["Error in the JQL Query: Expecting operator but got 'nonsense'."]);
      const hidden = [...body.jql.matchAll(/project !?= "([^"]+)"/g)].map((m: any) => m[1]).find((p: string) => !this.sees(who, p));
      if (hidden) return no(400, [`The value '${hidden}' does not exist for the field 'project'.`]);
      const all = this.search(body.jql, who);
      const from = Number(body.nextPageToken ?? 0);
      const size = Math.min(body.maxResults, 50);
      return ok({ issues: all.slice(from, from + size).map((i) => this.view(i, who, body)), ...(from + size < all.length ? { nextPageToken: String(from + size), isLast: false } : { isLast: true }) });
    }
    if (at === 'issue/bulkfetch') {
      if (body.issueIdsOrKeys.length > 100) return no(400, ['Too many issues']);
      return ok({ issues: body.issueIdsOrKeys.map(visible).filter(Boolean).map((i: Issue) => this.view(i, who, body)), issueErrors: [] });
    }
    if (at === 'changelog/bulkfetch') return ok({ issueChangeLogs: body.issueIdsOrKeys.map(visible).filter(Boolean).map((i: Issue) => ({ issueId: i.id, changeHistories: i.history.map((h) => ({ created: Date.parse(h.at), items: [{ fieldId: 'status', to: h.to }] })) })) });
    if (at === 'issueLink') {
      const [blocker, blocked] = [visible(body.inwardIssue.key), visible(body.outwardIssue.key)];
      if (!blocker || !blocked) return no(404, ['Issue does not exist']);
      if (!this.may(who, blocked.project, 'LINK_ISSUES')) return no(401, ['No Link Issue Permission']);
      if (!this.links.some((l) => l.blocker === blocker.key && l.blocked === blocked.key)) this.links.push({ id: String(this.next++), blocker: blocker.key, blocked: blocked.key });
      return ok(null, 201);
    }
    if (parts[4] === 'issueLink' && r.method === 'DELETE') {
      const had = this.links.length;
      this.links = this.links.filter((l) => l.id !== parts[5]);
      return had === this.links.length ? no(404, ['No issue link']) : ok(null, 204);
    }
    if (parts[4] === 'project') { const p = this.projects.get(parts[5]!); return p && this.sees(who, p.key) ? ok({ key: p.key, name: p.name, projectTypeKey: 'software' }) : no(404); }
    if (at === 'issue/bulk') return this.bulkCreate(body, who);
    if (parts[4] === 'issue' && parts[5] === 'createmeta') {
      const p = this.projects.get(parts[6]!)!;
      if (parts.length === 8) return ok({ issueTypes: [{ id: '5', name: 'Subtask', subtask: true, hierarchyLevel: -1 }, { id: '7', name: 'Idea', subtask: false, hierarchyLevel: 0 }, { id: '6', name: 'Task', subtask: false, hierarchyLevel: 0 }] });
      return ok({ fields: ['summary', 'project', 'issuetype', 'assignee', ...(p.labelsField ? ['labels'] : []), ...(p.dueField ? ['duedate'] : []), ...(p.startField ? [START] : []), ...p.required].map((id) => ({ fieldId: id, key: id, name: id, required: ['summary', 'project', 'issuetype', ...p.required].includes(id), hasDefaultValue: false })) });
    }
    if (parts[4] === 'issue') return this.oneIssue(r, who, parts, body, visible, ok, no);
    throw new Error(`The fake Jira doesn't know ${r.method} ${r.path}`);
  }

  private bulkCreate(body: any, who: string): HttpReply {
    const issues: any[] = [];
    const errors: any[] = [];
    body.issueUpdates.forEach((u: any, n: number) => {
      const project = this.projects.get(u.fields.project.key)!;
      const missing = project.required.filter((f) => !(f in u.fields));
      const off = [...(START in u.fields && !project.startField ? [START] : []), ...('duedate' in u.fields && !project.dueField ? ['duedate'] : []), ...('labels' in u.fields && !project.labelsField ? ['labels'] : [])];
      if (off.length) { errors.push({ status: 400, failedElementNumber: n, elementErrors: { errorMessages: [], errors: Object.fromEntries(off.map((x) => [x, `Field '${x}' cannot be set. It is not on the appropriate screen, or unknown.`])) } }); return; }
      if (missing.length || !this.may(who, project.key, 'CREATE_ISSUES')) { errors.push({ status: 400, failedElementNumber: n, elementErrors: { errorMessages: [], errors: Object.fromEntries(missing.map((f) => [f, `${f} is required.`])) } }); return; }
      const number = Math.max(0, ...[...this.issues.values()].filter((i) => i.project === project.key).map((i) => Number(i.key.split('-')[1]))) + 1;
      const issue = this.task(`${project.key}-${number}`, { summary: u.fields.summary, assignee: 'assignee' in u.fields ? u.fields.assignee?.accountId ?? null : project.lead, due: u.fields.duedate ?? null, start: u.fields[START] ?? null, properties: Object.fromEntries((u.properties ?? []).map((p: any) => [p.key, p.value])) });
      issue.labels = u.fields.labels ?? [];
      issue.indexed = !this.indexLag;
      issues.push({ id: issue.id, key: issue.key });
    });
    return { status: issues.length ? 201 : 400, retryAfter: null, body: { issues, errors } };
  }

  private oneIssue(r: HttpRequest, who: string, parts: string[], body: any, visible: (k: string) => Issue | undefined, ok: (b: unknown, s?: number) => HttpReply, no: (s: number, m?: string[], e?: Record<string, string>) => HttpReply): HttpReply {
    const i = visible(parts[5]!);
    if (!i) return no(404, ['Issue does not exist or you do not have permission to see it.']);
    const p = this.projects.get(i.project)!;
    if (parts[6] === 'comment') {
      if (r.method === 'GET') return ok({ comments: i.comments });
      i.comments.push({ author: who, body: body.body, properties: body.properties ?? [] });
      return ok({ id: '1' }, 201);
    }
    if (parts[6] === 'transitions') {
      // One step at a time, in the order of the project's workflow.
      const { steps } = this.projects.get(i.project)!;
      const next = steps[steps.indexOf(i.status) + 1] ?? null;
      if (r.method === 'GET') return ok({ transitions: next ? [{ id: STATUS[next].id, to: { id: STATUS[next].id, statusCategory: { key: STATUS[next].key } }, fields: {} }] : [] });
      if (!next || body.transition.id !== STATUS[next].id) return no(400, ['It seems that you have tried to perform an illegal workflow operation.']);
      i.status = next;
      i.history.push({ at: `${this.today()}T09:00:00.000+0000`, to: STATUS[next].id });
      i.resolved = next === 'done' ? this.today() : null;
      return ok(null, 204);
    }
    if (r.method === 'DELETE') {
      if (!this.may(who, i.project, 'DELETE_ISSUES')) return no(403);
      if (i.subtasks) return no(400, [`The issue '${i.key}' has subtasks. You must specify the 'deleteSubtasks' parameter to delete this issue and all its subtasks.`]);
      this.issues.delete(i.key);
      this.links = this.links.filter((l) => l.blocker !== i.key && l.blocked !== i.key);
      return ok(null, 204);
    }
    if (r.method !== 'PUT') throw new Error(`The fake Jira doesn't know ${r.method} ${r.path}`);
    if (!this.may(who, i.project, 'EDIT_ISSUES')) return no(403, ['You do not have permission to edit issues in this project.']);
    const f = body.fields ?? {};
    const offScreen = (id: string) => ({ [id]: `Field '${id}' cannot be set. It is not on the appropriate screen, or unknown.` });
    const refused = { ...(START in f && !p.startField && p.strictEdit ? offScreen(START) : {}), ...('duedate' in f && ((!p.dueField && p.strictEdit) || !this.may(who, i.project, 'SCHEDULE_ISSUES')) ? offScreen('duedate') : {}), ...('assignee' in f && !this.may(who, i.project, 'ASSIGN_ISSUES') ? offScreen('assignee') : {}), ...(body.update?.labels && !p.labelsField && p.strictEdit ? offScreen('labels') : {}) };
    if (Object.keys(refused).length) return no(400, [], refused);
    if (f.assignee && !this.people.has(f.assignee.accountId)) return no(400, [], { assignee: `User '${f.assignee.accountId}' cannot be assigned issues.` });
    if (START in f) i.start = f[START];
    if ('duedate' in f) i.due = f.duedate;
    if ('assignee' in f) i.assignee = f.assignee?.accountId ?? null;
    for (const op of body.update?.labels ?? []) i.labels = op.add ? [...new Set([...i.labels, op.add])] : i.labels.filter((l) => l !== op.remove);
    for (const { key, value } of body.properties ?? []) i.properties[key] = value;
    return ok(null, 204);
  }
}

/** The real storage gives objects back with their keys in another order than they were written in. */
const reordered = (v: unknown): unknown => (Array.isArray(v) ? v.map(reordered) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reordered(x)])) : v);

/** Storage with the real one's rules about keys and sizes, and a count of what would be billed. */
export class MemoryStore implements Store {
  data = new Map<string, string>();
  bytesRead = 0; bytesWritten = 0;
  /** Requests as the real adapter in forge.ts makes them: 25 keys go in one. */
  requests = 0;
  private static batches = (keys: string[]) => Math.ceil(new Set(keys).size / 25);
  private check(key: string) { if (!KEY_RULE.test(key) || key.length > 500) throw new Error(`Storage refuses the key ${key}`); }
  async get<T>(key: string) { this.requests += 1; return this.read<T>(key); }
  private read<T>(key: string) { this.check(key); const text = this.data.get(key); this.bytesRead += text?.length ?? 1024; return text === undefined ? undefined : reordered(JSON.parse(text)) as T; }
  async getMany<T>(keys: string[]) { const found = new Map<string, T>(); this.requests += MemoryStore.batches(keys); for (const k of keys) { const v = this.read<T>(k); if (v !== undefined) found.set(k, v); } return found; }
  async set(key: string, value: unknown) { this.requests += 1; this.write(key, value); }
  private write(key: string, value: unknown) { this.check(key); const text = JSON.stringify(value); if (text === undefined || text === 'null') throw new Error('Storage refuses empty values'); if (Buffer.byteLength(text) > 240 * 1024) throw new Error('Storage refuses values over 240 KiB'); this.bytesWritten += text.length; this.data.set(key, text); }
  /** The real one looks again when the first write is refused, to tell "already there" from a failure. */
  async claim(key: string, value: unknown) { this.requests += 1; if (this.data.has(key)) { this.requests += 1; return false; } this.write(key, value); return true; }
  async remove(keys: string[]) { this.requests += MemoryStore.batches(keys); keys.forEach((k) => this.data.delete(k)); }
  async list(prefix: string) { this.requests += 1; return [...this.data.keys()].filter((k) => k.startsWith(prefix)); }
}

export interface Site { jira: FakeJira; store: MemoryStore; world(person: string): World; as(person: string, project?: string | null, via?: Caller['via']): Caller; clock: { now: number }; slept: number[] }
export function site(today: string): Site {
  const jira = new FakeJira();
  const store = new MemoryStore();
  const clock = { now: Date.parse(`${today}T09:00:00Z`) };
  const slept: number[] = [];
  let ids = 0;
  const world = (person: string): World => ({
    http: async (r) => { await null; clock.now += 5; return jira.request(r, person); },
    store, now: () => new Date(clock.now), sleep: async (ms) => { slept.push(ms); clock.now += ms; }, id: () => `id${String(++ids).padStart(4, '0')}`, app: () => ({ id: 'still-on', environment: 'test' }),
  });
  jira.today = () => new Date(clock.now).toISOString().slice(0, 10);
  return { jira, store, world, clock, slept, as: (person, project = 'KET', via = 'page') => ({ world: world(person), person, via, projectKey: project, issueKey: null, deadline: clock.now + 15_000 }) };
}
