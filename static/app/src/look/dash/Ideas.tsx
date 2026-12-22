/** No plan yet: the questions that would make one, and the window where the first offer is written down. A project of your own starts here. */
import { useId, useState } from 'react';
import type { Option } from '../core';
import { capital, count, shortDay, sooner, type Names } from '../words';
import type { Idea } from './model';
import { bare, curly, dayMonth, sameSpan, workingDays } from './say';
import { Avatar, Card, Icon, Sheet } from './ui';

const nameOf = (i: Idea, names: Names) => (i.person ? names.person(i.person) : 'somebody');
export const ideaKey = (i: Idea) => `${i.task} ${i.days}`;
/** "Could Priya finish “Box artwork” four days sooner?" The late task is measured from where it stands now, not from the old plan. */
export const couldAsk = (i: Idea, days: number, names: Names) => curly(`Could ${nameOf(i, names)} finish ${names.task(i.task)} ${sooner(days)}${i.late ? ' than it looks now' : ''}?`);

export function Ideas({ ideas, goal, offers, asked, names }: { ideas: Idea[]; goal: string; /** People have answered already. */ asked?: boolean; /** What the offers so far would do together. */ offers: { from: string; to: string } | null; names: Names }) {
  return (
    <Card icon="people" title={ideas.length ? `One yes would keep ${dayMonth(goal)}.` : `No single change would keep ${dayMonth(goal)}.`} detail={ideas.length && !asked ? 'Nobody has been asked yet.' : null} className="answers ideas">
      {offers && <p className="lead">{offers.from} already offered changes. Together they bring the date to {shortDay(offers.to, names.today)}.</p>}
      {ideas.length > 0 && <table>
        <thead><tr><th scope="col">Person</th><th scope="col">What you could ask</th><th scope="col">What a yes changes</th><th scope="col">The date then</th></tr></thead>
        <tbody>{ideas.map((i) => (
          <tr key={ideaKey(i)}>
            <th scope="row"><span className="person"><Avatar name={capital(nameOf(i, names))} status="idle" />{capital(nameOf(i, names))}</span></th>
            <td>{couldAsk(i, i.days, names)}</td>
            <td>It would finish on {sameSpan(i.to, i.to)} instead of {sameSpan(i.from, i.from)}.</td>
            <td className="then"><Icon name="check" size={15} />{shortDay(goal, names.today)}</td>
          </tr>))}</tbody>
      </table>}
      <p className="reason"><b>{ideas.length > 1 ? 'One of these is enough.' : ideas.length ? 'This one is enough.' : 'Several people can help together.'}</b> Everybody can also write down what they can offer, on their own task in Jira.</p>
    </Card>
  );
}

const HURT: [Option['hurt'], string][] = [[1, 'Barely'], [3, 'Somewhat'], [5, 'Badly']];
export interface Offered { days: number; hurt: Option['hurt']; loses: string; money?: number }
export function OfferSheet({ idea, names, busy, problem, send, close }: { idea: Idea; names: Names; busy: boolean; problem: string | null; send: (o: Offered) => void; close: () => void }) {
  const [days, setDays] = useState(idea.days), [hurt, setHurt] = useState<Option['hurt']>(3), [loses, setLoses] = useState(''), [money, setMoney] = useState(''), id = useId(), short = idea.days - days;
  const who = nameOf(idea, names), amount = Number(money.replace(/[^\d.]/g, ''));
  return (
    <Sheet label={couldAsk(idea, days, names)} close={close} end="Close without writing it down">
      <p>Fill in what you know. {capital(who)} can still say no, or offer something else.</p>
      {problem && <p className="said" role="alert">{problem}</p>}
      <form noValidate className="offer" onSubmit={(e) => { e.preventDefault(); if (!busy) send({ days, hurt, loses: loses.trim(), ...(money.trim() && amount ? { money: amount } : {}) }); }}>
        <div className="pair">
          <div role="group" aria-label="Working days sooner"><span className="as-label">Working days sooner</span><div className="step"><button type="button" aria-label="One day less" disabled={days <= 1} onClick={() => setDays(days - 1)}><Icon name="dash" size={14} /></button><output>{days}</output><button type="button" aria-label="One day more" disabled={days >= idea.days} onClick={() => setDays(days + 1)}>+</button></div></div>
          <div><label htmlFor={`${id}m`}>Extra cost{names.currency === 'EUR' ? ' in €' : names.currency ? ` in ${names.currency}` : ''}</label><input id={`${id}m`} inputMode="decimal" value={money} placeholder="If you know it" onChange={(e) => setMoney(e.target.value)} /></div>
        </div>
        {short > 0 && <p className="short-by">{capital(workingDays(short))} would still be missing.</p>}
        <label htmlFor={`${id}l`}>What would be lost?</label><input id={`${id}l`} value={loses} maxLength={120} placeholder="One round of checks" onChange={(e) => setLoses(e.target.value)} />
        <fieldset className="hurt"><legend>How much would it hurt?</legend>{HURT.map(([n, t]) => <label key={n} className={hurt === n ? 'on' : ''}><input type="radio" name={`${id}h`} checked={hurt === n} onChange={() => setHurt(n)} />{t}</label>)}</fieldset>
        <button type="submit" className="btn main" disabled={busy}>{short > 0 ? 'Write it down' : 'See the plan'}<Icon name="send" size={18} /></button>
      </form>
    </Sheet>
  );
}
export const ideasTitle = (n: number) => (n > 1 ? `Choose one of ${count(n)} questions.` : 'Ask this one question.');
export function PickIdea({ ideas, chosen, names, choose }: { ideas: Idea[]; chosen: string; names: Names; choose: (k: string) => void }) {
  return <div className="pick" role="radiogroup" aria-label="Question">{ideas.map((i) => <label key={ideaKey(i)} className={ideaKey(i) === chosen ? 'on' : ''}><input type="radio" name="idea" checked={ideaKey(i) === chosen} onChange={() => choose(ideaKey(i))} /><span className="cut" title={curly(names.task(i.task))}>{capital(nameOf(i, names))} <small>{bare(names.task(i.task))}</small></span><b>{i.days} {i.days === 1 ? 'day' : 'days'}</b></label>)}</div>;
}
