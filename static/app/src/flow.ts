/** What happens between the calls: opening a plan, adding and removing the sample, and what the dashboard needs to stay calm. No screens here. */
import type { Backend } from './data';
import { sleep } from './data';
import { sampleLaunch, scheduleFor, type Api, type Call, type Conflict, type JiraEdit, type Plan, type Problem, type Reply, type Rescue, type Slip } from './look/core';
import { chain, firstTry } from './look/story';

export type Read = Api['readPlan']['reply'];
type Wait = (ms: number) => Promise<void>;
type Done<T> = { ok: true; data: T } | { ok: false; problem: Problem };
const refuse = (text: string): { ok: false; problem: Problem } => ({ ok: false, problem: { code: 'jira-down', text } });

/** Another tab may be doing the same step. Waiting for it is right, but not for ever. */
const PATIENCE = 20;

/**
 * Presses "add the sample" until it is all there. The app keeps what was made, so after an interruption the same button goes on
 * from there. A sample whose removal was interrupted has to be gone before a new one can be made, so that is finished first.
 */
export async function addSample({ call }: Pick<Backend, 'call'>, projectKey: string, tell: (made: number, total: number) => void, { launch, wait = sleep }: { launch?: string; wait?: Wait } = {}): Promise<Done<{ plan: string }>> {
  for (let last = -1, still = 0, failed = 0, cleared = false; ;) {
    const r = await call('addSample', { projectKey, ...(launch ? { launch } : {}) });
    if (!r.ok) {
      if (!cleared && /is being removed right now/.test(r.problem.text)) {
        cleared = true;
        const gone = await removeSample({ call }, () => undefined, { wait });
        if (!gone.ok) return gone;
        continue;
      }
      if (r.problem.code !== 'jira-down' || ++failed > 2) return r;
      await wait(2000);
      continue;
    }
    const { plan, made, total } = r.data;
    failed = 0;
    tell(made, total);
    if (made >= total) return { ok: true, data: { plan } };
    still = made === last ? still + 1 : 0;
    last = made;
    if (still > PATIENCE) return refuse('Adding the sample has stopped. Try again, and it goes on where it stopped.');
    if (still) await wait(1500);
  }
}

/** Presses "remove the sample" until it is gone. `note` names what Still On left in Jira on purpose. */
export async function removeSample({ call }: Pick<Backend, 'call'>, tell: (left: number) => void, { wait = sleep }: { wait?: Wait } = {}): Promise<Done<{ note?: string }>> {
  for (let still = 0, failed = 0; ;) {
    const r = await call('removeSample', {});
    if (!r.ok) {
      if (/^The sample is gone/.test(r.problem.text)) return { ok: true, data: { note: r.problem.text } };
      if (r.problem.code !== 'jira-down' || ++failed > 2) return r;
      await wait(2000);
      continue;
    }
    failed = 0;
    tell(r.data.left);
    if (r.data.left === 0) return { ok: true, data: {} };
    still = r.data.removed ? 0 : still + 1;
    if (still > PATIENCE) return refuse('Removing the sample has stopped. Try again, and it goes on where it stopped.');
    if (still) await wait(1500);
  }
}

/** The delay the sample is about, whatever its launch day and however far its tasks are in Jira. The keys are Jira's own, so the title says which task it is. */
function story(plan: Plan): Slip | null {
  const { plan: told, slip } = sampleLaunch(plan.today), title = told.tasks.find((t) => t.id === slip.task)?.title, task = chain(plan).find((t) => t.title === title);
  return task ? { task: task.id, days: slip.days } : null;
}

/** The delay to show first: what people are being asked about, or else the noticed one that moves the date the most. */
export function firstSlip(read: Read, demo: boolean, fresh = false): Slip | null {
  if (read.rescue) return read.rescue.slip;
  const effect = (s: Slip) => { try { return scheduleFor(read.plan, [s]).daysLate; } catch { return 0; } };
  const [worst] = read.noticed.map((slip) => ({ slip, late: effect(slip) })).sort((a, b) => b.late - a.late);
  // The sample starts with its story. In a real project nobody is told that something is late when nothing is.
  if (worst && (worst.late > 0 || !demo)) return worst.slip;
  // Somebody who asks for another delay has seen the story already.
  return demo ? (fresh ? null : story(read.plan)) ?? firstTry(read.plan) : null;
}

/** A saved plan can't be drawn from Jira any more: the dates are new, and a skipped task has left. So this tab keeps the picture people agreed to. */
interface Picture { rescue: string; read: Read; slip: Slip }
export interface Shelf { put(p: Picture): void; get(rescue: string): Picture | null; drop(): void }
const KEY = 'still-on:saved';
export const shelf = (store: () => Storage): Shelf => {
  // A browser can forbid storage altogether. Then a saved plan opens as a list of its changes.
  const quietly = <T,>(work: () => T): T | null => { try { return work(); } catch { return null; } };
  return {
    put: (p) => { quietly(() => store().setItem(KEY, JSON.stringify(p))); },
    get: (rescue) => { const p = quietly(() => JSON.parse(store().getItem(KEY) ?? 'null') as Picture | null); return p?.rescue === rescue ? p : null; },
    drop: () => { quietly(() => store().removeItem(KEY)); },
  };
};

export type Opened =
  /** `read` is what the dashboard starts from. */
  | { at: 'dashboard'; read: Read; slip: Slip }
  /** Saved earlier, or in another tab: what changed, and the way back. */
  | { at: 'saved'; read: Read; rescue: Rescue; edits: JiraEdit[] }
  | { at: 'calm'; read: Read };

const KEPT_BY_OTHERS = (c: Conflict[]) => [...new Set(c.map((x) => x.task))];

/**
 * What stands between the dashboard and the calls. In the sample every answer is there at once. In Jira one takes seconds, so
 * this has the first plans ready before the dashboard appears, waits until somebody has finished clicking, and keeps the picture of a saved plan.
 */
export class Desk {
  /** Plans that are worked out already, for the first time the dashboard asks. */
  private ready = new Map<string, Reply<Api['tryslip']['reply']>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: ((r: Reply<Api['tryslip']['reply']>) => void)[] = [];
  private read: Read | null = null;
  /** The rescue as the last reply left it. */
  rescue: Rescue | null = null;

  constructor(private readonly backend: Pick<Backend, 'call'>, private readonly kept: Shelf, private readonly on: { rescue?: (r: Rescue | null) => void; kept?: (tasks: string[]) => void } = {}, private readonly calm = 300) {}

  async open(plan: string, demo: boolean, { fresh = false } = {}): Promise<Done<Opened>> {
    const r = await this.backend.call('readPlan', { plan });
    if (!r.ok) return r;
    // `fresh` looks past what was saved, at what is late now.
    const read = fresh && r.data.rescue?.stage === 'saved' ? { ...r.data, rescue: null } : r.data;
    if (read.rescue?.stage === 'saved') {
      const picture = this.kept.get(read.rescue.id);
      if (picture) return { ok: true, data: this.start({ ...picture.read, rescue: read.rescue, asker: read.asker ?? picture.read.asker }, picture.slip) };
      const p = await this.backend.call('preview', { rescue: read.rescue.id });
      this.see(read.rescue);
      return p.ok ? { ok: true, data: { at: 'saved', read, rescue: read.rescue, edits: p.data.edits } } : p;
    }
    const slip = firstSlip(read, demo, fresh) ?? (fresh ? firstTry(read.plan) : null);
    if (!slip) { this.see(null); return { ok: true, data: { at: 'calm', read } }; }
    return this.look(read, slip);
  }
  /** Opens the dashboard on this delay, with the plans for it worked out. */
  async look(read: Read, slip: Slip): Promise<Done<Opened>> {
    if (!read.rescue) {
      const r = await this.prepare(read.plan.id, slip);
      // Without plans the dashboard has nothing to show, and it would say that there are none.
      if (!r.ok) return r;
    }
    return { ok: true, data: this.start(read, slip) };
  }
  private start(read: Read, slip: Slip): Opened { this.read = read; this.see(read.rescue); return { at: 'dashboard', read, slip }; }
  private see(r: Rescue | null) { this.rescue = r; this.on.rescue?.(r); }

  private async prepare(plan: string, slip: Slip) {
    const r = await this.backend.call('tryslip', { plan, slip });
    this.ready.clear();
    if (r.ok) this.ready.set(`${plan} ${slip.task}:${slip.days}`, r);
    return r;
  }
  private tryslip(ask: Api['tryslip']['ask']): Promise<Reply<Api['tryslip']['reply']>> {
    const key = `${ask.plan} ${ask.slip.task}:${ask.slip.days}`, known = this.ready.get(key);
    clearTimeout(this.timer);
    this.ready.clear();
    return new Promise((done) => {
      // Whoever asked before is no longer interested in an answer of their own.
      this.queue.push(done);
      const settle = (r: Reply<Api['tryslip']['reply']>) => { const all = this.queue; this.queue = []; all.forEach((f) => f(r)); };
      if (known) { settle(known); return; }
      this.timer = setTimeout(() => { const mine = this.queue; this.queue = []; void this.backend.call('tryslip', ask).then((r) => mine.forEach((f) => f(r))); }, this.calm);
    });
  }

  call: Backend['call'] = async <C extends Call>(name: C, ask: Api[C]['ask']): Promise<Reply<Api[C]['reply']>> => {
    if (name === 'tryslip') return this.tryslip(ask as Api['tryslip']['ask']) as Promise<Reply<Api[C]['reply']>>;
    const before = this.rescue, r = await this.backend.call(name, ask);
    if (!r.ok) { if ('latest' in r.problem && r.problem.latest) this.see(r.problem.latest); return r; }
    const data = r.data as object;
    if (name === 'readPlan') this.read = data as Read;
    if (name === 'recordOption' || name === 'forgetOption') this.ready.clear();
    if (name === 'startRescue' || name === 'answer' || name === 'save') this.see((data as { rescue: Rescue }).rescue);
    if (name === 'remind') this.see(data as Rescue);
    if (name === 'save' && this.read && before) this.kept.put({ rescue: before.id, read: { ...this.read, rescue: null }, slip: before.slip });
    if (name === 'undo' || name === 'drop') {
      const conflicts = name === 'undo' ? KEPT_BY_OTHERS((data as Api['undo']['reply']).conflicts) : [];
      if (name === 'undo') this.kept.drop();
      // The dashboard goes straight back to choosing a plan, so those are ready when it does.
      if (before && this.read) await this.prepare(before.plan, before.slip);
      this.see(null);
      this.on.kept?.(conflicts);
    }
    return r;
  };
}
