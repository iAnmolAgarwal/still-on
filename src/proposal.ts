/** Ties "go ahead" to what the person was shown: the plan, the delay, every change with its price, and who is asked. */
import { createHash } from 'node:crypto';
import type { Option, Repair, Slip } from '../core/types';

/** The same proposal always gives the same value. Any change to it gives another one. It says nothing about who agreed. */
export function proposalOf(plan: string, slip: Slip, repair: Repair, options: Option[]): string {
  const changes = options.filter((o) => repair.options.includes(o.id)).sort((a, b) => (a.id < b.id ? -1 : 1))
    // Storage gives an object's keys back in another order, so they are sorted.
    .map((o) => [o.id, Object.entries(o.change).sort(([a], [b]) => (a < b ? -1 : 1)), [...o.ask].sort(), o.hurt, o.loses, o.money ?? null, o.how ?? null]);
  return createHash('sha256').update(JSON.stringify([plan, slip.task, slip.days, repair.id, repair.finish, [...repair.toAsk].sort(), changes])).digest('hex').slice(0, 12);
}
