/**
 * The one data layer. Screens get a `Backend` and never know what answers: Jira through the Forge bridge (bridge.ts)
 * or the stand-in that works from memory (preview.tsx).
 */
import type { Api, Call, PersonId, Problem, Reply, TaskId } from './look/core';

export interface Backend {
  /** Always answers. A lost connection comes back as a problem in words, like every other failure. */
  call<C extends Call>(name: C, ask: Api[C]['ask']): Promise<Reply<Api[C]['reply']>>;
  /** Opens an address in a new tab. "/browse/KET-1" is an address in this Jira. */
  open(address: string): void;
  /** The task whose panel this is, or null on the project page. `launch` is a launch day somebody put in the page's address. */
  here: { me: PersonId | null; task: TaskId | null; launch?: string };
}
export type Raw = (name: Call, ask: unknown) => Promise<unknown>;

/** These change nothing, so asking once more is always fine. */
const READS: ReadonlySet<Call> = new Set<Call>(['setup', 'listTasks', 'readPlan', 'tryslip', 'preview', 'readTask']);
/** Forge stops a call after 25 seconds, so after this nothing is coming any more. */
const LONGEST = 32_000;
/** A call that failed fast was probably never made. One that took longer would only make the person wait twice. */
const FAST = 6_000;

const LOST = {
  read: 'Still On couldn’t reach Jira. Check your connection, then try again.',
  // True for every call that writes: each one recognises that it was asked before.
  write: 'Jira took too long to answer, so Still On doesn’t know whether that went through. Try again. Nothing is done twice.',
};
const lost = (name: Call): Reply<never> => ({ ok: false, problem: { code: 'jira-down', text: READS.has(name) ? LOST.read : LOST.write } });
const isReply = (r: unknown): r is Reply<never> => { const x = r as { ok?: unknown; problem?: Problem } | null; return typeof x === 'object' && !!x && (x.ok === true ? 'data' in x : typeof x.problem?.text === 'string'); };

export const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

/** Turns whatever carries the calls into something that always answers in time. */
export function steady(raw: Raw, { longest = LONGEST, fast = FAST, pause = 800 } = {}): Backend['call'] {
  const once = async (name: Call, ask: unknown): Promise<Reply<never> | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([raw(name, ask), new Promise<null>((done) => { timer = setTimeout(() => done(null), longest); })]);
      return isReply(reply) ? reply : null;
    } catch (error) { console.error(`Still On: ${name} failed`, error); return null; } finally { clearTimeout(timer); }
  };
  return async (name, ask) => {
    const began = Date.now();
    let reply = await once(name, ask);
    if (!reply && READS.has(name) && Date.now() - began < fast) { await sleep(pause); reply = await once(name, ask); }
    return (reply ?? lost(name)) as Reply<never>;
  };
}

/** Says which call is under way, so the page can tell people what a long wait is for. */
export function watched(call: Backend['call'], tell: (name: Call | null) => void): Backend['call'] {
  const open: Call[] = [];
  return async (name, ask) => {
    open.push(name); tell(name);
    try { return await call(name, ask); } finally { open.splice(open.indexOf(name), 1); tell(open.at(-1) ?? null); }
  };
}

/** A page of this Jira gets a relative address. For a full one Jira would ask first whether to leave the site. */
export const inside = (address: string, site: string | undefined) => (site && address.startsWith(`${site}/`) ? address.slice(site.length) : address);
/** Lets somebody choose the sample's launch day: ...?launch=2027-03-18 */
export const launchIn = (location: unknown) => /[?&]launch=(\d{4}-\d{2}-\d{2})\b/.exec(String(location ?? ''))?.[1];
