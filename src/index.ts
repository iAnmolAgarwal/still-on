/** Entry points named in manifest.yml. */
import Resolver from '@forge/resolver';
import * as ai from './ai';
import { callNames, handle } from './calls';
import { world } from './forge';
import type { Caller } from './ports';
import { panelStatus } from './panel';
import { daily, onIssueChange } from './watch';

/** Calls from the page and Rovo end after 25 seconds. The rest is room to put things back. */
const PAGE_MS = 15_000;

const resolver = new Resolver();
for (const call of callNames) {
  resolver.define(call, ({ payload, context }: { payload: unknown; context: any }) => {
    const extension = context.extension ?? {};
    const caller: Caller = {
      world, person: context.accountId, via: 'page',
      projectKey: extension.project?.key ?? null, issueKey: extension.issue?.key ?? null,
      deadline: Date.now() + PAGE_MS,
    };
    return handle(call, caller, payload as never);
  });
}
export const handler = resolver.getDefinitions();

/** Rovo and MCP. The person comes from the platform, never from what the AI passes in. */
const tool = (run: (caller: Caller, asked: any) => Promise<ai.Said>) => async (payload: any, context: any) => {
  const person = context?.principal?.accountId ?? payload?.context?.accountId;
  if (!person) return { ok: false, problem: 'Still On does not know who is asking.', next: 'Ask the person to sign in to Jira and try again.' };
  const jira = payload?.context?.jira ?? {};
  const given = typeof payload?.projectKey === 'string' ? payload.projectKey.trim().toUpperCase() : '';
  return run({ world, person, via: 'ai', projectKey: given || jira.projectKey || null, issueKey: null, deadline: Date.now() + PAGE_MS }, payload ?? {});
};
export const checkSlip = tool(ai.checkSlip);
export const listRepairs = tool(ai.listRepairs);
export const whatIf = tool(ai.whatIf);
export const startAsking = tool(ai.startAsking);
export const readRescue = tool(ai.readRescue);

export const issueChanged = (event: unknown) => onIssueChange(world, event);
export const everyDay = () => daily(world);
export const status = (payload: any) => panelStatus(world, payload?.extension);
