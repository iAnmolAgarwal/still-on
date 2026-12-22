/** The small label next to "Still On" on a task, so an owner sees that there is a question before opening it. */
import type { World } from './ports';
import { plansIn, plansWatching, readCurrents } from './records';
import { questionOn } from './rescue';

type Status = { status: { type: 'lozenge'; value: { label: string; type: 'default' | 'inprogress' | 'moved' | 'success' } } } | Record<string, never>;

/** Reads only Still On's own storage: this runs on every task somebody opens. */
export async function panelStatus({ store }: World, extension: any): Promise<Status> {
  const task = extension?.issue?.key;
  const project = extension?.project?.key;
  if (!task || !project) return {};
  const lists = await store.getMany<string[]>([plansIn(project), plansWatching(project)]);
  const rescues = [...(await readCurrents(store, [...new Set([...lists.values()].flat())])).values()];
  if (rescues.some((r) => questionOn(r, task))) return { status: { type: 'lozenge', value: { label: 'Question', type: 'moved' } } };
  if (rescues.some((r) => r.stage === 'saved' && r.edits.some((e) => e.task === task))) return { status: { type: 'lozenge', value: { label: 'Agreed', type: 'success' } } };
  return {};
}
