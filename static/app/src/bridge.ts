/** Jira, through the Forge bridge. Import this only inside Jira: the bridge package refuses to load anywhere else. */
import { invoke, router, view } from '@forge/bridge';
import { inside, launchIn, sleep, steady, type Backend } from './data';

const root = document.documentElement;
/**
 * Forge writes Jira's look on the page as data-color-mode, and keeps it in step. It can say "auto", which means:
 * like the computer. The screens only know light and dark, so that one is translated.
 */
function plainColours() {
  const night = matchMedia('(prefers-color-scheme: dark)');
  let auto = false, mine = '';
  const settle = () => {
    const mode = root.dataset.colorMode;
    if (mode === 'auto') auto = true; else if (mode !== mine) auto = false;
    if (!auto) return;
    mine = night.matches ? 'dark' : 'light';
    if (mode !== mine) root.dataset.colorMode = mine;
  };
  new MutationObserver(settle).observe(root, { attributeFilter: ['data-color-mode'] });
  night.addEventListener('change', settle);
  settle();
}

export async function connect(): Promise<Backend> {
  plainColours();
  const [context] = await Promise.all([
    view.getContext(),
    // Before the first picture, so a dark Jira doesn't flash. It isn't worth waiting long for.
    Promise.race([view.theme.enable().catch((error: unknown) => { console.error('Still On: no theme from Jira', error); }), sleep(1500)]),
  ]);
  const { extension = {}, siteUrl } = context;
  return {
    call: steady((name, ask) => invoke(name, ask as Record<string, unknown>)),
    // Somebody who decides to stay on the page is not a failure.
    open: (address) => { router.open(inside(address, siteUrl)).catch(() => undefined); },
    here: { me: context.accountId ?? null, task: extension.type === 'jira:projectPage' ? null : extension.issue?.key ?? null, launch: launchIn(extension.location) },
  };
}
