/**
 * Two rows that answer two questions. The line says where the date is: orange is still late, green is won back.
 * The blocks below say who wins which days. They keep their places, so the marker never belongs to a person.
 */
import type { CSSProperties } from 'react';
import type { Plan } from '../core';
import { capital, count, parts, type Names } from '../words';
import type { Facts, Stretch } from './model';
import { everyone, needsOf, STATUS, workingDays } from './say';
import { Card, Face, Icon, Sign } from './ui';

const daysOf = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
function title(facts: Facts) {
  const all = facts.without.daysLate;
  if (facts.won <= 0) return `${capital(workingDays(all))} ${all === 1 ? 'has' : 'have'} to be won back.`;
  if (facts.won === all) return all === 1 ? 'The lost day is won back.' : `All ${workingDays(all)} are won back.`;
  return `${capital(count(facts.won))} of the ${workingDays(all)} ${facts.won === 1 ? 'is' : 'are'} won back.`;
}
function Block({ s, names }: { s: Stretch; names: Names }) {
  if (!s.asks.length) return <li className="block felt nobody"><p>Nobody has offered {s.days === 1 ? 'this day' : `these ${count(s.days)} days`} yet.</p></li>;
  const on = s.status === 'if' ? s.asks.map((a) => needsOf(a, names)).find(Boolean) : null;
  return (
    <li className={`block felt ${s.status}`}>
      <div className="who"><b>{everyone(s.asks.flatMap((a) => a.option.ask), names)}</b><span>{daysOf(s.days)}</span><Face mood={s.status} /></div>
      {on ? <p><Sign status="if" />Yes, if <em>{on}</em> agrees</p> : <p>{s.status !== 'idle' && <Sign status={s.status} />}{STATUS[s.status]}</p>}
    </li>);
}

export function Recovery({ plan, facts, names, detail }: { plan: Plan; facts: Facts; names: Names; detail: string }) {
  const { stops } = facts, n = stops.length - 1, at = facts.now.daysLate, every = Math.ceil(n / 6);
  // Labels that would touch the marker or the first date are left out. The first date shortens when the marker comes close.
  const near = at > 0 ? at / n : 1, crowded = (i: number) => n > 4 && (i === 1 || (i === n - 1 && at === n) || (i === 2 && at === 1));
  const place = (i: number) => ({ left: `${(i / n) * 100}%`, '--shift': i === 0 ? '0%' : i === n ? '-100%' : '-50%', '--tail': i === 0 ? '23px' : i === n ? 'calc(100% - 23px)' : '50%' }) as CSSProperties;
  const say = (d: string) => { const p = parts(d); return n > 8 ? `${p.date} ${p.month.slice(0, 3)}` : `${p.week.slice(0, 3)} ${p.date} ${p.month.slice(0, 3)}`; };
  return (
    <Card icon="days" title={title(facts)} detail={detail} className={`recovery${facts.without.daysLate > 0 && facts.won === facts.without.daysLate ? ' settled' : ''}`}>
      <div className="rows">
        <h3>The date</h3>
        <div className="track">
          <span className="hear">Your date is {say(plan.goal.date)}. Right now it would be {say(stops[at])}.</span>
          <ol aria-hidden="true">
            {stops.map((d, i) => i !== at && (i === 0 || i === n || (i % every === 0 && Math.abs(i - at) >= every && n - i >= every && !crowded(i))) && <li key={d} className={i === 0 ? 'goal' : i > at ? 'past' : ''} style={place(i)}>{i === 0 && <Icon name="flag" size={14} />}{i > 0 ? say(d) : near < 0.155 ? '' : <>{near >= 0.24 && <span>Your date, </span>}{say(d).replace(/^\D+ /, '')}</>}</li>)}
            <li className={`marker ${at ? 'late' : 'yes'}`} style={place(at)}>{!at && <Icon name="flag" size={14} />}<span>Now: </span>{say(stops[at])}</li>
          </ol>
          <div className="line" aria-hidden="true">{stops.slice(1).map((d, i) => <i key={d} className={i < at ? 'late' : 'yes'} />)}<b className={at ? 'late' : 'yes'} style={place(at)} /></div>
        </div>
        <h3>Who helps</h3>
        <ol className={`blocks${n > 6 ? ' dense' : ''}`} style={{ gridTemplateColumns: facts.stretches.map((s) => `minmax(0, ${s.days}fr)`).join(' ') }}>{facts.stretches.map((s) => <Block key={s.asks[0]?.option.change.task ?? 'nobody'} s={s} names={names} />)}</ol>
      </div>
    </Card>
  );
}
