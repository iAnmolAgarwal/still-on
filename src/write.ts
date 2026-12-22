/** Writes agreed edits to Jira, all or nothing, and puts them back. Knows nothing about rescues. */
import type { Conflict, Problem } from '../core/api';
import type { TaskId } from '../core/types';
import { ask, blockType, fetchTasks, few, findFields, lacking, link, MARK, SKIPPED_LABEL, type Mark, type Permission, type Seen } from './jira';
import { path, type Caller } from './ports';
import { flip, valueNow, type TaskEdit } from './records';
import { same } from './same';
import { explain, JiraRefused, Stop, stop } from './trouble';

const readNow = async (caller: Caller, edits: TaskEdit[]) =>
  new Map((await fetchTasks(caller, 'user', [...new Set(edits.map((e) => e.task))])).map((t) => [t.key, t]));
const conflictOf = (edit: TaskEdit, now: string | null | undefined): Conflict => ({ task: edit.task, field: edit.field, expected: edit.from, now: now ?? null });

/** Says who can't make which change, before anything is written. */
export async function checkPermissions(caller: Caller, edits: TaskEdit[], tasks: Map<TaskId, Seen>, done: 'saved' | 'undone' = 'saved') {
  const need = new Map<Permission, Seen[]>();
  const add = (permission: Permission, key: TaskId) => {
    const task = tasks.get(key);
    if (task && !need.get(permission)?.includes(task)) need.set(permission, [...(need.get(permission) ?? []), task]);
  };
  for (const edit of edits) {
    add(edit.field === 'link' ? 'LINK_ISSUES' : 'EDIT_ISSUES', edit.task);
    if (edit.field === 'end') add('SCHEDULE_ISSUES', edit.task);
    if (edit.field === 'owner' && ![edit.from, edit.to].some((p) => p?.startsWith('demo:'))) add('ASSIGN_ISSUES', edit.task);
  }
  const missing = await lacking(caller, need);
  if (!missing.length) return;
  const words = { EDIT_ISSUES: 'edit', SCHEDULE_ISSUES: 'change the due date of', ASSIGN_ISSUES: 'reassign', LINK_ISSUES: 'change the links of' } as Record<Permission, string>;
  const list = missing.map((m) => `${words[m.permission]} ${m.tasks.map((t) => t.key).join(', ')}`).join('; ');
  throw stop('not-allowed', `Nothing was ${done}. In Jira you aren't allowed to ${list}. Somebody who is can do this instead.`);
}

async function writeTask(caller: Caller, task: Seen, edits: TaskEdit[]) {
  const fields: Record<string, unknown> = {};
  const mark: Mark = { ...task.mark };
  const labels: { add?: string; remove?: string }[] = [];
  const startField = task.startField ?? (await findFields(caller)).start[0];
  for (const { field, to } of edits) {
    if (field === 'start') { if (startField && task.mark.start === undefined) fields[startField] = to; else mark.start = to ?? undefined; }
    if (field === 'end') { if (task.mark.end === undefined) fields.duedate = to; else mark.end = to ?? undefined; }
    if (field === 'owner') {
      if (to?.startsWith('demo:')) mark.owner = to;
      else { delete mark.owner; fields.assignee = to ? { accountId: to } : null; }
    }
    if (field === 'skip') { mark.skipped = Boolean(to); labels.push(to ? { add: SKIPPED_LABEL } : { remove: SKIPPED_LABEL }); }
  }
  // Somebody can edit the task during the pause before another try. Theirs stays, and ours isn't sent again if Jira did it after all.
  const again = async () => {
    const now = (await readNow(caller, edits)).get(task.key);
    const theirs = edits.filter((e) => valueNow(now, e) !== e.from && valueNow(now, e) !== e.to);
    if (theirs.length) throw new Stop({ code: 'conflict', text: `${task.key} changed in Jira at the same moment, so Still On left it alone.`, conflicts: theirs.map((e) => conflictOf(e, valueNow(now, e))) });
    return edits.some((e) => valueNow(now, e) !== e.to);
  };
  const send = () => ask(caller, 'user', 'PUT', path`/rest/api/3/issue/${task.key}`, {
    fields,
    ...(labels.length ? { update: { labels } } : {}),
    ...(!same(mark, task.mark) ? { properties: [{ key: MARK, value: mark }] } : {}),
  }, { again });
  try { await send(); } catch (error) {
    // The project has no such field on its tasks. An empty field can be kept by Still On instead; a filled one can't.
    if (!(error instanceof JiraRefused) || error.status !== 400) throw error;
    const refused = Object.keys(error.fields);
    const movable = refused.length > 0 && refused.every((f) => (f === startField && !task.startField) || (f === 'duedate' && task.end === null) || f === 'labels');
    if (!movable) throw error;
    if (startField && refused.includes(startField)) { mark.start = (fields[startField] as string) ?? undefined; delete fields[startField]; }
    if (refused.includes('duedate')) { mark.end = (fields.duedate as string) ?? undefined; delete fields.duedate; }
    if (refused.includes('labels')) labels.length = 0;
    await send();
  }
}

async function writeLink(caller: Caller, task: Seen, edit: TaskEdit) {
  if (edit.to) return link(caller, 'user', await blockType(caller), edit.to, edit.task);
  const id = task.blockers.find((b) => b.key === edit.from)?.link;
  if (!id) return;
  try { await ask(caller, 'user', 'DELETE', path`/rest/api/3/issueLink/${id}`); } catch (error) {
    if (!(error instanceof JiraRefused && error.status === 404)) throw error;
  }
}

/** All edits of one task go in one request, so a single task is never half changed. `sent` collects what was tried. */
async function send(caller: Caller, edits: TaskEdit[], tasks: Map<TaskId, Seen>, sent = new Set<TaskEdit>()) {
  const byTask = new Map<TaskId, TaskEdit[]>();
  edits.filter((e) => e.field !== 'link').forEach((e) => byTask.set(e.task, [...(byTask.get(e.task) ?? []), e]));
  await few([...byTask], ([key, own]) => { own.forEach((e) => sent.add(e)); return writeTask(caller, tasks.get(key)!, own); });
  await few(edits.filter((e) => e.field === 'link'), (e) => { sent.add(e); return writeLink(caller, tasks.get(e.task)!, e); });
}

/** Takes only edits of ours. Returns the ones that are still in Jira and could not be put back. Never touches a value somebody else changed. */
export async function putBack(caller: Caller, edits: TaskEdit[]): Promise<TaskEdit[]> {
  const patient = { ...caller, deadline: caller.deadline + 8000 };
  try {
    const now = await readNow(patient, edits);
    const written = edits.filter((e) => valueNow(now.get(e.task), e) === e.to);
    if (!written.length) return [];
    const byTask = [...new Set(written.map((e) => e.task))];
    // One failure doesn't stop the others, and Jira isn't asked everything at once when it has trouble already.
    await few(byTask, (key) => send(patient, written.filter((e) => e.task === key).map(flip), now).catch(() => undefined));
    const after = await readNow(patient, written);
    return written.filter((e) => valueNow(after.get(e.task), e) === e.to);
  } catch {
    return edits;
  }
}

export type Written =
  | { ok: true }
  | { ok: false; why: Problem; left: TaskEdit[]; /** Something was sent to Jira before it failed. */ began: boolean };

/**
 * Brings every edit to its new value, or none. Reads first, so running it again after a crash or a lost
 * reply only does what is still missing. A value that is there already counts as done only if `isOurs` says it can
 * be ours. Otherwise a person set it, and taking it back later would undo their work.
 */
export async function writeAll(caller: Caller, edits: TaskEdit[], isOurs: (edit: TaskEdit) => boolean): Promise<Written> {
  const ours = new Set(edits.filter(isOurs));
  const before = ours.size;
  let why: Stop;
  try {
    const now = await readNow(caller, edits);
    const values = edits.map((e) => ({ e, v: valueNow(now.get(e.task), e) }));
    const changed = values.filter(({ e, v }) => v !== e.from && !(v === e.to && ours.has(e)));
    if (!changed.length) {
      await send(caller, values.filter(({ e, v }) => v !== e.to).map(({ e }) => e), now, ours);
      return { ok: true };
    }
    const conflicts = changed.map(({ e, v }) => conflictOf(e, v));
    const left = values.some(({ e, v }) => v === e.to && ours.has(e)) ? await putBack(caller, [...ours]) : [];
    return { ok: false, left, began: false, why: { code: 'conflict', text: conflictText(conflicts), conflicts } };
  } catch (error) {
    why = explain(error, 'save all the changes');
  }
  return { ok: false, left: ours.size ? await putBack(caller, [...ours]) : [], began: ours.size > before, why: why.problem };
}

export const conflictText = (conflicts: Conflict[]) => {
  const keys = [...new Set(conflicts.map((c) => c.task))];
  return `Nothing was saved, because ${keys.slice(0, 5).join(', ')}${keys.length > 5 ? ` and ${keys.length - 5} more` : ''} changed in Jira since people agreed. Look at the new plan first.`;
};

/** Undo leaves alone whatever a person changed after the save, and reports it. Repeating it is safe. */
export async function undoAll(caller: Caller, edits: TaskEdit[]): Promise<Conflict[]> {
  const now = await readNow(caller, edits);
  const back = edits.map(flip);
  const linked = back.flatMap((e) => (e.field === 'link' && e.to ? [e.to] : []));
  const there = new Set((await fetchTasks(caller, 'user', linked)).map((t) => t.key));
  // A link to a task that is gone can't come back. That is reported like an edit somebody made.
  const gone = (e: TaskEdit) => e.field === 'link' && !!e.to && !there.has(e.to);
  const all = back.map((e) => ({ e, v: valueNow(now.get(e.task), e) }));
  const state = all.filter(({ e }) => !gone(e));
  await checkPermissions(caller, state.filter(({ e, v }) => v === e.from).map(({ e }) => e), now, 'undone');
  await send(caller, state.filter(({ e, v }) => v === e.from).map(({ e }) => e), now);
  return [...state.filter(({ e, v }) => v !== e.from && v !== e.to), ...all.filter(({ e, v }) => gone(e) && v !== e.to)].map(({ e, v }) => conflictOf(e, v));
}
