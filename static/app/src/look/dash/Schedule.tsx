/** Why one late task moves the date: a short list that needs no knowledge of planning charts. The chart opens on top for those who want it. */
import { useState, type CSSProperties, type ReactNode } from 'react';
import { capital, parts, type Names } from '../words';
import type { Bar, Chart, chainOf } from './model';
import { curly, dayMonth, daysOf, does, everyone, sameSpan } from './say';
import { Button, Card, Icon, Sheet } from './ui';

const span = (from: number, to: number, size: number) => ({ left: `${(from / size) * 100}%`, width: `${((to - from + 1) / size) * 100}%` }) as CSSProperties;
const short = (d: string) => `${parts(d).date} ${parts(d).month.slice(0, 3)}`;
/** The line from the end of a task down to the next one that is really done. */
function Link({ bars, i, size }: { bars: Bar[]; i: number; size: number }) {
  if (bars[i].skipped || !bars[i].waits) return null;
  const down = bars.slice(i + 1).findIndex((b) => !b.skipped && b.waits) + 1;
  return down > 0 ? <q style={{ left: `${((bars[i].to + 1) / size) * 100}%`, '--down': down } as CSSProperties} /> : null;
}
/** "4 days late" stands behind the bar, or before it when the bar ends near the edge. */
function Late({ b, size }: { b: Bar; size: number }) {
  const [from, to] = [b.from / size, (b.to + 1) / size];
  if (!b.late || (to > 0.68 && from < 0.35)) return null;
  return <em className="over" style={to > 0.68 ? { right: `${(1 - from) * 100}%` } : { left: `${to * 100}%` }}>{b.late} {b.late === 1 ? 'day' : 'days'} late</em>;
}
const Work = ({ b, size, late }: { b: Bar; size: number; late: boolean }) => <i className={`bar${b.last ? (late ? ' late' : ' yes') : ''}`} style={span(b.from, b.to, size)}>{b.late > 0 && <s style={{ width: `${(b.late / (b.to - b.from + 1)) * 100}%` }} />}</i>;

/** The chain as a list: the delay goes in at the top, everybody's days come off on the way, and what is left is the date. */
function Chain({ chain, late, names, change }: { chain: ReturnType<typeof chainOf>; late: number; names: Names; change?: () => void }) {
  const { steps, hidden, inLine } = chain;
  return (
    <ol className="chain">
      <li className="heads" aria-hidden="true"><span>{inLine ? 'Each task waits for the one above.' : 'These tasks wait for each other.'}</span><span>Finish date</span></li>
      {steps.map((s, i) => {
        const first = i === 0, last = i === steps.length - 1, moved = s.skipped || s.now !== s.was;
        // A skipped task has no dot: the arrow runs past it, from the task before to the one after, in the colour of what arrives there.
        const past = steps[i + 1]?.skipped, on = steps.slice(i).find((_, k) => !steps[i + k + 1]?.skipped) ?? s;
        return (
          <li key={s.task ?? 'date'} className={`${first ? 'first ' : ''}${last ? `last ${s.left ? 'late' : 'yes'}` : on.left ? 'late' : 'done'}${s.skipped ? ' skipped' : ''}${past ? ' past' : ''}`}>
            {s.skipped ? <span /> : <i aria-hidden="true" />}
            <b title={curly(s.title)}>{curly(s.title)}</b>
            <span className="was">{moved && <><span className="hear">was </span>{short(s.was)}</>}</span>
            {moved && !s.skipped ? <Icon name="send" size={14} /> : <span />}
            <span className="new"><span className="hear">{s.skipped ? '' : 'now '}</span>{s.skipped ? 'Skipped' : short(s.now)}</span>
            {(first || last || s.gains.length > 0) && <p>
              {first && <>{s.gains.length ? `It was ${daysOf(late)} late.` : `This task is ${daysOf(late)} late.`} {change && <Button kind="link" onClick={change}>Change</Button>}</>}
              {s.gains.map((g) => <em key={g.task}>{s.skipped && g.task === s.task ? `${capital(everyone(g.people, names))} ${does(g.people, names, 'skips', 'skip')} this, so you win back ${daysOf(g.days).replace(' ', '\u00a0')}.` : <>{capital(everyone(g.people, names))} won back {first ? g.days : daysOf(g.days)}.</>}</em>)}
              {last && (s.left ? `So your date moves by ${daysOf(s.left)}.` : 'So you keep your date.')}</p>}
          </li>);
      })}
      {hidden > 0 && <li className="more">{hidden} more {hidden === 1 ? 'task moves' : 'tasks move'} too.</li>}
    </ol>
  );
}

export function Schedule({ chain, full, names, delay, late, agreed, change, children }: { chain: ReturnType<typeof chainOf>; full: Chart; names: Names & { goal: string }; delay: number; late: number; agreed: boolean; change?: () => void; children?: ReactNode }) {
  const [open, setOpen] = useState(false), won = chain.steps.some((s) => s.gains.length);
  const line = (c: Chart) => ({ left: `${((c.goal + 0.5) / c.size) * 100}%` }) as CSSProperties;
  return (
    <Card icon="steps" title={late ? 'Why your date moves' : 'Why your date holds'} detail={<Button kind="link" onClick={() => setOpen(true)}>Full schedule</Button>} className="schedule">
      {children}
      <Chain chain={chain} late={delay} names={names} change={change} />
      {open && <Sheet label="The full schedule" wide close={() => setOpen(false)}>
        <p>{agreed ? 'The thick bars show your agreed plan.' : `The thick bars show each task with the delay${won ? ' and every yes so far' : ''}.`} The thin bars show your original plan.</p>
        <div className="fullchart">
          <div className="axis" aria-hidden="true"><span>Task</span><div>{full.weeks.map((w) => <span key={w.at} className={w.at ? '' : 'first'} style={{ left: `${(w.at / full.size) * 100}%` }}>{short(w.day)}</span>)}</div><span>{agreed ? 'Agreed plan' : 'With the delay'}</span><span>Original plan</span></div>
          <ul>{full.bars.map((b, i) => (
            <li key={b.task} className={b.skipped ? 'skipped' : ''}><b><span>{curly(b.title)}</span><small>{names.person(b.owner)}</small></b>
              <div className="lane" aria-hidden="true">{full.weeks.map((w) => <s className="week" key={w.at} style={{ left: `${(w.at / full.size) * 100}%` }} />)}<u style={line(full)} />
                <i className="planned" style={span(b.plannedFrom, b.plannedTo, full.size)} />
                {!b.skipped && <Work b={b} size={full.size} late={late > 0} />}
                <Late b={b} size={full.size} />
                <Link bars={full.bars} i={i} size={full.size} />
              </div>
              <span>{b.skipped ? 'Skipped' : sameSpan(b.start, b.end)}</span><span className="was">{sameSpan(b.plannedStart, b.plannedEnd)}</span></li>))}</ul>
        </div>
        <p className="foot">The dashed line is your date, {dayMonth(names.goal)}.{full.still > 0 && ` ${full.still} other ${full.still === 1 ? 'task leads' : 'tasks lead'} to it, and ${full.still === 1 ? 'it doesn’t' : 'they don’t'} move.`}</p>
      </Sheet>}
    </Card>
  );
}
