/** Everybody who was asked, in one list. A condition sits under the answer that hangs on it, joined by a line. */
import { useMemo } from 'react';
import type { Option, Plan, Rescue, Slip } from '../core';
import { whose, type Names } from '../words';
import { ifNo, keyOf, type Row } from './model';
import { curly, ifNoText, requestOf, statusWord } from './say';
import { Avatar, Badge, Card, Icon } from './ui';

export function Answers({ noticed, plan, rescue, rows, options, names }: { noticed: Slip[]; plan: Plan; rescue: Rescue; rows: Row[]; options: Option[]; names: Names }) {
  const without = useMemo(() => new Map(rows.filter((r) => r.status === 'waiting').map((r) => [keyOf(r), ifNoText(ifNo(plan, rescue, r, noticed), rescue, options, names)])), [rescue.version]);
  const mine = rescue.startedBy === names.me, inside = new Set(rows.map((r) => r.person)).size;
  // A no stays in the list with its reason, so everybody can see why the plan changed.
  const nos = rescue.answers.flatMap((a) => { const o = a.verdict === 'no' && options.find((x) => x.id === a.option); return a.verdict === 'no' && o && !rows.some((r) => r.ask.option.id === a.option && r.person === a.person) ? [{ a, o }] : []; });
  // A yes that hung on this no is gone with it.
  const hung = (id: string) => rescue.answers.find((x) => x.verdict === 'counter' && x.offer.onlyWith?.includes(id))?.person;
  return (
    <Card icon="people" title={`${mine ? 'Who you asked' : 'Who was asked'}, and what each answer gives you`} detail={rescue.chosen?.styles.includes('cheapest') && without.size ? 'After a no, you get the plan that hurts least.' : `${inside} people`} className="answers">
      <table>
        <thead><tr><th scope="col">Person</th><th scope="col">{mine ? 'What you asked' : 'The question'}</th><th scope="col">Answer</th><th scope="col">Wins back</th><th scope="col">If the answer is no</th></tr></thead>
        <tbody>{rows.map((r, i) => (
          <tr key={keyOf(r)} className={`${r.under ? 'under' : ''} ${rows[i + 1]?.under ? 'over' : ''}`}>
            <th scope="row"><span className="person"><Avatar name={names.person(r.person)} status={r.status} />{names.person(r.person)}</span></th>
            <td>{requestOf(r.ask.option, names, rescue.chosen)}</td>
            <td><Badge status={r.status}>{statusWord(r.status, r.ask, names)}</Badge></td>
            <td className="worth">{r.under ? <small>Settles {whose(r.under.people[0].id, names)} day</small> : <><b>{r.days}</b> {r.days === 1 ? 'day' : 'days'}</>}</td>
            <td className="ifno">{without.get(keyOf(r)) ?? ''}</td>
          </tr>))}
          {nos.map(({ a, o }) => (
          <tr key={`no ${a.option} ${a.person}`} className="declined">
            <th scope="row"><span className="person"><Avatar name={names.person(a.person)} status="idle" />{names.person(a.person)}</span></th>
            <td>{requestOf(o, names, rescue.chosen)}</td>
            <td><span className="badge idle"><Icon name="no" size={14} />Said no</span></td>
            <td className="worth">{hung(a.option) ? <small>Loses {whose(hung(a.option), names)} day</small> : 'No days'}</td>
            <td className="ifno">“{curly(a.reason)}”</td>
          </tr>))}</tbody>
      </table>
    </Card>
  );
}
