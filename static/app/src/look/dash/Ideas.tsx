/** No plan yet: the questions that would make one, and the window where the first offer is written down. A project of your own starts here. */
import { useId, useState } from 'react';
import type { Option } from '../core';
import { called, capital, shortDay, sooner, type Names } from '../words';
import { amountOf, costLabel, Hurt, Step } from './Fields';
import type { Idea } from './model';
import { bare, curly, dayMonth, digits, sameSpan } from './say';
import { Avatar, Card, Icon, Sheet } from './ui';

/** In a table. In a sentence the reader is "you". */
const labelOf = (i: Idea, names: Names) => (i.person ? names.person(i.person) : 'Somebody');
const nameOf = (i: Idea, names: Names) => (i.person ? called(i.person, names) : 'somebody');
/** A date that never breaks at the end of a line. */
const whole = (d: string) => sameSpan(d, d).replace(' ', '\u00a0');
export const ideaKey = (i: Idea) => `${i.task} ${i.days}`;
/** "Could Priya finish “Box artwork” four days sooner?" The late task is measured from where it stands now, not from the old plan. */
export const couldAsk = (i: Idea, days: number, names: Names) => curly(`Could ${nameOf(i, names)} finish ${names.task(i.task)} ${digits(sooner(days))}${i.late ? ' than it looks now' : ''}?`);

export function Ideas({ ideas, goal, offers, asked, names }: { ideas: Idea[]; goal: string; /** People have answered already. */ asked?: boolean; /** What the offers so far would do together. */ offers: { from: string; has: string; one: boolean; to: string } | null; names: Names }) {
  return (
    <Card icon="people" title={ideas.length > 1 ? `Each of these ${ideas.length} questions could save ${dayMonth(goal)}.` : ideas.length ? `This question could save ${dayMonth(goal)}.` : `No single yes can save ${dayMonth(goal)}.`} detail={ideas.length && !asked ? 'You haven’t asked anybody yet.' : null} className="answers ideas">
      {offers && <p className="lead">{offers.one ? `${offers.from} ${offers.has} already offered a change. It brings` : `${offers.from} ${offers.has} already offered changes. Together they bring`} your date to {shortDay(offers.to, names.today)}.</p>}
      {ideas.length > 0 && <table>
        <thead><tr><th scope="col">Person</th><th scope="col">What you could ask</th><th scope="col">What a yes changes</th><th scope="col">Your date then</th></tr></thead>
        <tbody>{ideas.map((i) => (
          <tr key={ideaKey(i)}>
            <th scope="row"><span className="person"><Avatar name={labelOf(i, names)} status="idle" />{labelOf(i, names)}</span></th>
            <td>{couldAsk(i, i.days, names)}</td>
            <td>It would finish on {whole(i.to)} instead of {whole(i.from)}.</td>
            <td className="then"><Icon name="check" size={15} />{shortDay(goal, names.today)}</td>
          </tr>))}</tbody>
      </table>}
      <p className="reason">{!ideas.length && <b>You need several people to help. </b>}Everybody can also write down what they can offer, on their own task in Jira.</p>
    </Card>
  );
}

export interface Offered { days: number; hurt: Option['hurt']; loses: string; money?: number }
export function OfferSheet({ idea, names, busy, problem, send, close }: { idea: Idea; names: Names; busy: boolean; problem: string | null; send: (o: Offered) => void; close: () => void }) {
  const [days, setDays] = useState(idea.days), [hurt, setHurt] = useState<Option['hurt']>(3), [loses, setLoses] = useState(''), [money, setMoney] = useState(''), id = useId(), short = idea.days - days;
  const who = nameOf(idea, names);
  return (
    <Sheet label={couldAsk(idea, days, names)} close={close} end="Close without writing it down">
      <p>Fill in what you know. {capital(who)} can still say no, or offer something else.</p>
      {problem && <p className="said" role="alert">{problem}</p>}
      <form noValidate className="offer" onSubmit={(e) => { e.preventDefault(); if (!busy) send({ days, hurt, loses: loses.trim(), ...amountOf(money) }); }}>
        <div className="pair">
          <Step label="Working days sooner" value={days} max={idea.days} set={setDays} />
          <div><label htmlFor={`${id}m`}>{costLabel(names)}</label><input id={`${id}m`} inputMode="decimal" value={money} placeholder="If you know it" onChange={(e) => setMoney(e.target.value)} /></div>
        </div>
        {short > 0 && <p className="short-by">You’d still need {short} more {short === 1 ? 'day' : 'days'}.</p>}
        <label htmlFor={`${id}l`}>What would be lost?</label><input id={`${id}l`} value={loses} maxLength={120} placeholder="One round of checks" onChange={(e) => setLoses(e.target.value)} />
        <Hurt value={hurt} set={setHurt} name={`${id}h`} />
        <button type="submit" className="btn main" disabled={busy}>{short > 0 ? 'Write it down' : 'See the plan'}<Icon name="send" size={18} /></button>
      </form>
    </Sheet>
  );
}
export const ideasTitle = (ideas: Idea[], names: Names) => (new Set(ideas.map((i) => i.person)).size > 1 ? 'Choose who you want to ask.' : ideas[0].person && ideas[0].person === names.me ? (ideas.length > 1 ? 'Choose what you could finish sooner.' : 'Decide if you can finish sooner.') : ideas.length > 1 ? 'Choose what you want to ask.' : `Ask ${nameOf(ideas[0], names)} for help.`);
export function PickIdea({ ideas, chosen, names, choose }: { ideas: Idea[]; chosen: string; names: Names; choose: (k: string) => void }) {
  return <div className="pick" role="radiogroup" aria-label="Question">{ideas.map((i) => <label key={ideaKey(i)} className={ideaKey(i) === chosen ? 'on' : ''}><input type="radio" name="idea" checked={ideaKey(i) === chosen} onChange={() => choose(ideaKey(i))} /><span className="cut" title={curly(names.task(i.task))}>{capital(nameOf(i, names))} <small>{bare(names.task(i.task))}</small></span><b>{i.days} {i.days === 1 ? 'day' : 'days'}</b></label>)}</div>;
}
