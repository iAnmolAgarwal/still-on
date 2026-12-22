/** The small label next to "Still On" on a task, so an owner sees that there is a question before opening it. */
import type { World } from './ports';
import { plansIn, plansWatching, readActive, readRescue } from './records';
import { everyOption, waitingFor } from './rescue';

type Status = { status: { type: 'lozenge'; value: { label: string; type: 'default' | 'inprogress' | 'moved' | 'success' } } } | Record<string, never>;

/** Reads only Still On's own storage: this runs on every task somebody opens. */
export async function panelStatus({ store }: World, extension: any): Promise<Status> {
  const task = extension?.issue?.key;
  const project = extension?.project?.key;
  if (!task || !project) return {};
  const [living, watching] = await Promise.all([store.get<string[]>(plansIn(project)), store.get<string[]>(plansWatching(project))]);
  for (const plan of new Set([...(living ?? []), ...(watching ?? [])])) {
    const active = await readActive(store, plan);
    const rescue = active ? await readRescue(store, active) : undefined;
    if (!rescue) continue;
    const open = new Set(waitingFor(rescue).map((w) => w.option));
    if (rescue.stage === 'asking' && everyOption(rescue).some((o) => o.change.task === task && open.has(o.id))) return { status: { type: 'lozenge', value: { label: 'Question', type: 'moved' } } };
    if (rescue.stage === 'saved' && rescue.edits.some((e) => e.task === task)) return { status: { type: 'lozenge', value: { label: 'Agreed', type: 'success' } } };
  }
  return {};
}
