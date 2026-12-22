/** Jira, through the Forge bridge. Import this only inside Jira: the bridge package refuses to load anywhere else. */
import { invoke, router, view } from '@forge/bridge';
import { inside, launchIn, steady, type Backend } from './data';

export async function connect(): Promise<Backend> {
  // Jira's own light or dark theme is left out on purpose: Still On is black unless somebody switches it.
  const context = await view.getContext(), { extension = {}, siteUrl } = context;
  return {
    call: steady((name, ask) => invoke(name, ask as Record<string, unknown>)),
    // Somebody who decides to stay on the page is not a failure.
    open: (address) => { router.open(inside(address, siteUrl)).catch(() => undefined); },
    here: { me: context.accountId ?? null, task: extension.type === 'jira:projectPage' ? null : extension.issue?.key ?? null, launch: launchIn(extension.location) },
  };
}
