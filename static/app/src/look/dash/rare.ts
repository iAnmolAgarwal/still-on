/**
 * Answers the real app can give and the sample never does, so that they can be looked at and checked: Dashboard-new.html?show=note
 *   note    saving worked, but Confluence did not answer            page    the decision page was written
 *   stale   the task changed in Jira while somebody was answering   part    the person sees only a part of the plan
 *   hidden  the person can't even see the task that is late
 */
import type { Api, Call, Reply } from '../core';
import type { World } from '../preview/memory';

const NOTE = "Confluence didn't answer, so no page was written there. Save again to try once more; nothing in Jira is written twice.";
export const INCOMPLETE = "This picture is incomplete. Part of this plan is somewhere you can't see in Jira.";

export function rare(world: World, show: string | null, plan: string): Pick<World, 'call'> {
  let told = false, saved: Api['save']['reply'] | null = null;
  const withPage = (s: Api['save']['reply']) => ({ ...s, rescue: { ...s.rescue, record: { ...s.rescue.record, pageUrl: 'https://example.atlassian.net/wiki/decision' } } });
  return {
    async call<C extends Call>(name: C, ask: Api[C]['ask']): Promise<Reply<Api[C]['reply']>> {
      const give = (r: Reply<unknown>) => r as Reply<Api[C]['reply']>;
      if (name === 'answer' && show === 'stale' && !told) {
        told = true;
        const now = await world.call('readPlan', { plan }), about = (ask as Api['answer']['ask']).answer.option;
        const latest = now.ok ? now.data.rescue : null, task = latest?.options.find((o) => o.id === about)?.change.task;
        if (latest) return give({ ok: false, problem: { code: 'stale', text: `${task} changed in Jira since you were asked. Have a look at how it stands now, then answer again.`, latest } });
      }
      if (name === 'save' && saved) return give({ ok: true, data: withPage(saved) });
      const r = await world.call(name, ask);
      if (r.ok && name === 'readPlan' && show === 'part') return give({ ok: true, data: { ...r.data, incomplete: INCOMPLETE } });
      if (r.ok && name === 'save' && show === 'page') return give({ ok: true, data: withPage(r.data as Api['save']['reply']) });
      if (r.ok && name === 'save' && show === 'note') { saved = r.data as Api['save']['reply']; return give({ ok: true, data: { ...saved, note: NOTE } }); }
      return r;
    },
  };
}
