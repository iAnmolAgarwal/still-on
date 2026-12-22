/** Writes the decision down in Confluence. That is optional: without a space for the project, the rescue's own log is the record. */
import type { Plan, TaskId } from '../core/types';
import { tasksIn } from './hide';
import { ask } from './jira';
import type { View } from './plan';
import { path, type Caller } from './ports';
import type { RescueRecord } from './records';
import { agreements, everyOption, slipText } from './rescue';
import { JiraRefused } from './trouble';
import { changeText, clean, editText, escapeHtml, longDay, longDays, optionText, type Names } from './words';

const list = (lines: string[]) => (lines.length ? `<ul>${lines.map((l) => `<li>${escapeHtml(longDays(l))}</li>`).join('')}</ul>` : '<p>None.</p>');

export function pageBody(record: RescueRecord, plan: Plan, names: Names): string {
  const every = everyOption(record);
  const chosen = every.filter((o) => record.chosen?.options.includes(o.id));
  const refused = record.answers.flatMap((a) => (a.verdict === 'no' ? [`${names.person(a.person)} said no to "${changeText(every.find((o) => o.id === a.option)!.change, names)}": ${clean(a.reason)}`] : []));
  return [
    `<p>${escapeHtml(`${longDays(slipText(record.slip, names))}. The date to keep is ${longDay(plan.goal.date)}.`)}</p>`,
    '<h2>Who agreed to what</h2>', list(agreements(record, names)),
    '<h2>What it costs</h2>', list(chosen.map((o) => `${optionText(o, names)}: ${clean(o.loses) || 'nothing written down'}${o.money === undefined ? '' : ` (${[o.money, plan.currency].filter((x) => x !== undefined).join(' ')})`}`)),
    '<h2>What people said no to</h2>', list(refused),
    '<h2>What changed in Jira</h2>', list(record.edits.map((e) => `${names.task(e.task)}: ${editText(e, names)}`)),
    '<h2>How it went</h2>', list(record.log.map((l) => `${l.at.slice(0, 16).replace('T', ' ')} UTC, ${l.who === 'plan-b' ? 'Still On' : names.person(l.who)}: ${clean(l.text, 400)}`)),
  ].join('');
}

const why = (reason: string) => ({ why: `There is no page in Confluence, because ${reason}. You can read the whole history in Still On.` });

/** Every task the page would name. */
const named = (record: RescueRecord): TaskId[] => [
  record.slip.task, ...record.edits.map((e) => e.task), ...record.log.flatMap((l) => l.tasks ?? []),
  ...everyOption(record).filter((o) => record.chosen?.options.includes(o.id) || record.answers.some((a) => a.option === o.id)).flatMap((o) => tasksIn(o.change)),
];

export async function recordPage(caller: Caller, view: View, record: RescueRecord, plan: Plan, names: Names): Promise<{ url: string } | { why: string } | null> {
  const confluence = <T,>(method: 'GET' | 'POST', to: ReturnType<typeof path>, body?: unknown): Promise<T> => ask(caller, 'user', method, to, body, { product: 'confluence' });
  const { project } = view.record;
  // Only a space with the project's own key. Any other one can have readers who were never meant to see this.
  // Without one nobody expects a page, so nothing is said about it.
  const spaces = await confluence<any>('GET', path`/wiki/api/v2/spaces?keys=${project}&limit=1`).catch((error) => { if (!(error instanceof JiraRefused)) console.error('Confluence could not be asked', error); return null; });
  const space = (spaces?.results ?? []).find((s: any) => s.key === project);
  if (!space) return null;
  // The space is for people of this project. They may not be allowed to see the other one.
  if (named(record).some((k) => (view.tasks.get(k)?.projectKey ?? k.replace(/-\d+$/, '')) !== project)) return why('this plan also changes work in another project, which not everybody in that space may be allowed to see');
  try {
    // Titles are unique in a space, so the rescue's id in it makes a repeated save fail here instead of writing a second page.
    const page = await confluence<any>('POST', path`/wiki/api/v2/pages`, {
      spaceId: space.id, status: 'current', title: `Decision: ${clean(plan.title, 80)}, ${plan.today} (${record.id.slice(0, 6)})`,
      body: { representation: 'storage', value: pageBody(record, plan, names) },
    });
    return { url: `${page._links?.base ?? ''}${page._links?.webui ?? ''}` };
  } catch (error) {
    if (error instanceof JiraRefused) return error.busy ? { why: "Confluence didn't answer, so no page was written there. Save again to try once more; nothing in Jira is written twice." } : why([401, 403, 404].includes(error.status) ? `you can't add pages to the space with this project's key, ${project}` : 'Confluence refused to add one');
    throw error;
  }
}
