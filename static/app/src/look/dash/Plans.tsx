/** The plans side by side, so each line can be compared across. The same choice also stands in the next-step card. */
import type { Option, Plan, Repair } from '../core';
import { count, price, shortDay, type Names } from '../words';
import { allWritten, dayMonth, everyone, gives, planName, requestOf, unpriced, whyFirst } from './say';
import { Card, Icon } from './ui';

interface Props { plan: Plan; repairs: Repair[]; chosen: string; options: Option[]; names: Names; choose: (id: string) => void; /** What just made this plan possible. */ made?: string | null }
export function Plans({ plan, repairs, chosen, options, names, choose, made }: Props) {
  const asks = (r: Repair) => [...new Set(r.options.flatMap((id) => options.find((o) => o.id === id)?.ask ?? []))];
  const why = whyFirst(repairs, options, names, !!made), on = (r: Repair) => (r.id === chosen ? 'on' : ''), n = repairs.length;
  return (
    <Card icon="compare" title={n === 1 ? `This plan keeps ${dayMonth(plan.goal.date)}.` : `These ${count(n)} plans keep ${dayMonth(plan.goal.date)}. Compare what each one costs you.`} detail={made ?? (allWritten(repairs, options) ? 'People wrote these changes down earlier.' : null)} className="plans">
      <table>
        <thead><tr><td />{repairs.map((r) => <th scope="col" key={r.id} className={on(r)}>{n === 1 ? <span className="only">{r.options.flatMap((id) => options.find((o) => o.id === id) ?? []).map((o) => requestOf(o, names, r)).join('. ')}</span> : <label><input type="radio" name="plan" checked={r.id === chosen} onChange={() => choose(r.id)} /><span>{planName(r)}</span></label>}</th>)}</tr></thead>
        <tbody>
          <tr className="money"><th scope="row">Extra cost</th>{repairs.map((r, i) => <td key={r.id} className={on(r)}><div>{r.money ? price(r.money, names.currency) : unpriced(r, options) ? 'Not named yet' : 'None'}{i === 0 && n > 1 && <em>Suggested</em>}</div></td>)}</tr>
          <tr><th scope="row">You give up</th>{repairs.map((r) => { const g = gives(r, options, names); return <td key={r.id} className={on(r)}><b>{g.what}</b><small className={g.big ? 'big' : ''}>{g.size}</small></td>; })}</tr>
          <tr><th scope="row">People to ask</th>{repairs.map((r) => <td key={r.id} className={on(r)}>{everyone(asks(r), names)}</td>)}</tr>
          <tr><th scope="row">Resulting date</th>{repairs.map((r) => <td key={r.id} className={on(r)}>{r.finish <= plan.goal.date && <Icon name="check" size={15} />}{shortDay(r.finish, names.today)}</td>)}</tr>
        </tbody>
      </table>
      <p className="reason"><b>{why[0]}</b> {why[1]}</p>
    </Card>
  );
}
/** The choice inside the next-step card: nobody can send the questions without seeing that there are other plans. */
export function Pick({ repairs, chosen, names, choose }: Omit<Props, 'plan' | 'options'>) {
  return <div className="pick" role="radiogroup" aria-label="Plan">{repairs.map((r) => (
    <label key={r.id} className={r.id === chosen ? 'on' : ''}><input type="radio" name="pick" checked={r.id === chosen} onChange={() => choose(r.id)} /><span>{planName(r)}</span><b>{r.money ? price(r.money, names.currency) : 'No cost'}</b></label>))}</div>;
}
