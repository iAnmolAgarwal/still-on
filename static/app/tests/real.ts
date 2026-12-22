/** The app's own functions on a made-up Jira, behind the same door the page uses in the real one. */
import { steady, type Backend } from '../src/data';
import type { Api, Call } from '../src/look/core';
import { callNames, handle } from '../../../src/calls';
import type { HttpRequest } from '../../../src/ports';
import { site, type Site } from '../../../tests/forge/fake';

export const TODAY = '2027-01-04';
export interface Jira extends Site { calls: Call[]; /** Somebody signed in, on the project page or on a task. */ at(person: string, here?: { project?: string; task?: string }): Backend; /** The next call of this name never comes back, though it does its work with `after`. */ lose(name: Call, after?: boolean): void; ask(person: string, name: string, payload: unknown, here?: { project?: string; task?: string }): Promise<unknown> }

export function jira(prepare: (s: Site) => void = () => {}, today = TODAY): Jira {
  const s = site(today), calls: Call[] = [], lost: { name: Call; after: boolean }[] = [];
  s.jira.project('KET').person('boss', 'Bo');
  prepare(s);
  // What src/index.ts does with a call. Everything goes through text, like on the way through Forge.
  const ask: Jira['ask'] = async (person, name, payload, { project = 'KET', task } = {}) => {
    if (!callNames.includes(name as Call)) throw new Error(`Resolver has no definition for '${name}'.`);
    calls.push(name as Call);
    const i = lost.findIndex((l) => l.name === name), fault = i < 0 ? null : lost.splice(i, 1)[0];
    if (fault && !fault.after) throw new Error('The connection was lost.');
    // Jira takes about this long for one request, so the sample needs several calls, as it does in real life.
    const caller = s.as(person, project), world = { ...caller.world, http: (r: HttpRequest) => { s.clock.now += 300; return caller.world.http(r); } };
    const reply = await handle(name as Call, { ...caller, world, issueKey: task ?? null }, JSON.parse(JSON.stringify(payload ?? {})) as never);
    if (fault) throw new Error('The connection was lost.');
    return JSON.parse(JSON.stringify(reply));
  };
  return {
    ...s, calls, ask, lose: (name, after = false) => { lost.push({ name, after }); },
    at: (person, here) => ({ call: steady((name, payload) => ask(person, name, payload, here), { pause: 0 }), open: () => undefined, here: { me: person, task: here?.task ?? null } }),
  };
}

export async function ok<C extends Call>(b: Pick<Backend, 'call'>, name: C, ask: Api[C]['ask']): Promise<Api[C]['reply']> {
  const r = await b.call(name, ask);
  if (!r.ok) throw new Error(`${name}: ${r.problem.code}: ${r.problem.text}`);
  return r.data;
}

/** The project of somebody who tries the app on their own work: five tasks in a row, and nobody has written anything down. */
export const five = ({ jira: j }: Site, owner: string | null = 'boss') => {
  const rows: [string, string, string][] = [['Choose the dishes', '2027-01-05', '2027-01-07'], ['Agree the prices', '2027-01-08', '2027-01-12'], ['Print the menus', '2027-01-13', '2027-01-15'], ['Train the waiters', '2027-01-18', '2027-01-19'], ['Open with the new menu', '2027-01-20', '2027-01-20']];
  rows.forEach(([summary, start, due], i) => j.task(`KET-${i + 1}`, { summary, start, due, assignee: owner, blockedBy: i ? [`KET-${i}`] : [] }));
};
