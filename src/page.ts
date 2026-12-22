/** Writes the decision down in Confluence. Confluence is optional: without it, the rescue's own log is the record. */
import type { Plan } from '../core/types';
import { ask } from './jira';
import type { View } from './plan';
import { path, type Caller } from './ports';
import type { RescueRecord } from './records';
import { agreements, everyOption, slipText } from './rescue';
import { JiraRefused } from './trouble';
import { changeText, clean, editText, escapeHtml, optionText, type Names } from './words';

const list = (lines: string[]) => (lines.length ? `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul>` : '<p>None.</p>');

export function pageBody(record: RescueRecord, plan: Plan, names: Names): string {
  const every = everyOption(record);
  const chosen = every.filter((o) => record.chosen?.options.includes(o.id));
  const refused = record.answers.flatMap((a) => (a.verdict === 'no' ? [`${names.person(a.person)} said no to "${changeText(every.find((o) => o.id === a.option)!.change, names)}": ${clean(a.reason)}`] : []));
  return [
    `<p>${escapeHtml(`${slipText(record.slip, names)}. The date to keep was ${plan.goal.date}.`)}</p>`,
    '<h2>What was agreed, and by whom</h2>', list(agreements(record, names)),
    '<h2>What it costs</h2>', list(chosen.map((o) => `${optionText(o, names)}: ${clean(o.loses) || 'nothing written down'}${o.money === undefined ? '' : ` (${[o.money, plan.currency].filter((x) => x !== undefined).join(' ')})`}`)),
    '<h2>What was turned down</h2>', list(refused),
    '<h2>What changed in Jira</h2>', list(record.edits.map((e) => `${names.task(e.task)}: ${editText(e, names)}`)),
    '<h2>How it went</h2>', list(record.log.map((l) => `${l.at.slice(0, 16).replace('T', ' ')} UTC, ${l.who === 'plan-b' ? 'Still On' : names.person(l.who)}: ${clean(l.text, 400)}`)),
  ].join('');
}

const NO_CONFLUENCE = 'No page was written, because Confluence is not connected to Still On or you can\'t add pages there. This log is the record.';

export async function recordPage(caller: Caller, view: View, record: RescueRecord, plan: Plan, names: Names): Promise<{ url: string } | { why: string }> {
  const confluence = <T,>(method: 'GET' | 'POST', to: ReturnType<typeof path>, body?: unknown): Promise<T> => ask(caller, 'user', method, to, body, { product: 'confluence' });
  try {
    // The space that carries the project's key is almost always the project's own. Otherwise the first shared one.
    const own = await confluence<any>('GET', path`/wiki/api/v2/spaces?keys=${view.record.project}&limit=1`);
    const space = own.results?.[0] ?? (await confluence<any>('GET', path`/wiki/api/v2/spaces?type=global&status=current&limit=1`)).results?.[0];
    if (!space) return { why: NO_CONFLUENCE };
    // Titles are unique in a space, so the rescue's id in it makes a repeated save fail here instead of writing a second page.
    const page = await confluence<any>('POST', path`/wiki/api/v2/pages`, {
      spaceId: space.id, status: 'current', title: `Decision: ${clean(plan.title, 80)}, ${plan.today} (${record.id.slice(0, 6)})`,
      body: { representation: 'storage', value: pageBody(record, plan, names) },
    });
    return { url: `${page._links?.base ?? ''}${page._links?.webui ?? ''}` };
  } catch (error) {
    if (error instanceof JiraRefused) return { why: error.busy ? "Confluence didn't answer, so no page was written. Save again to try once more; nothing in Jira is written twice." : NO_CONFLUENCE };
    throw error;
  }
}
