/** Why somebody is asked, and the three answers: yes, yes if, and no. The sample's window and the task panel both use it. */
import { useId, useState } from 'react';
import type { Answer, Option, PersonId, Plan, Rescue } from '../core';
import { conditions, reason } from '../story';
import { costs, howElse, inTitles, type Names } from '../words';
import { curly, digits } from './say';
import { Button } from './ui';

export function AnswerForm({ plan, rescue, option, person, names, busy, problem, send, own }: { plan: Plan; rescue: Rescue; option: Option; person: PersonId; names: Names; busy: boolean; problem: string | null; send: (a: Answer) => void; /** The person answers for themselves. */ own?: boolean }) {
  const who = names.person(person), id = useId(), how = howElse(option, names);
  const [pick, choose] = useState<'if' | 'no' | null>(null), [text, setText] = useState(''), [missing, setMissing] = useState(false);
  const list = conditions(option, rescue, plan, [rescue.slip], names), c = option.change;
  const fewer = c.kind === 'shorten' ? Array.from({ length: c.days - 1 }, (_, i) => c.days - 1 - i) : [];
  const [what, setWhat] = useState(list[0]?.id ?? (fewer.length ? `days:${fewer[0]}` : ''));
  const base = { option: option.id, person: person, at: '' };
  const submit = () => {
    if (pick === 'no') { if (!text.trim()) { setMissing(true); return; } send({ ...base, verdict: 'no', reason: text.trim() }); return; }
    const offer: Option = { ...option, id: '', source: 'counter', ask: [person], evidence: [] }, some = /^days:(\d+)$/.exec(what);
    send({ ...base, verdict: 'counter', offer: some && c.kind === 'shorten' ? { ...offer, how: undefined, change: { ...c, days: Number(some[1]) } } : { ...offer, onlyWith: [what] } });
  };
  return (<>
      <p>{curly(digits(reason(option, plan, rescue.slip, names, rescue.chosen!.schedule)))} {option.evidence.map((e) => curly(inTitles(e.text, names))).join(' ')}</p>
      {problem && <p className="said" role="alert">{problem}</p>}
      <div className="three" role="group" aria-label={own ? 'Your answer' : `${who}’s answer`}>
        <Button kind="main" off={busy} onClick={() => send({ ...base, verdict: 'yes' })}>Yes</Button>
        {(list.length > 0 || fewer.length > 0) && <Button kind="line" aria-pressed={pick === 'if'} onClick={() => choose('if')}>Yes, if…</Button>}
        <Button kind="line" aria-pressed={pick === 'no'} onClick={() => choose('no')}>No</Button>
      </div>
      {pick && <form noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) submit(); }}>
        {pick === 'if' ? <><label htmlFor={`${id}w`}>{own ? 'What do you need for a yes?' : `What does ${who} need for a yes?`}</label><select id={`${id}w`} value={what} onChange={(e) => setWhat(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{curly(x.text)}</option>)}{fewer.map((n) => <option key={n} value={`days:${n}`}>It is only {n} {n === 1 ? 'day' : 'days'} sooner</option>)}</select></>
          : <><label htmlFor={`${id}t`}>What stands in the way?</label><input id={`${id}t`} value={text} aria-invalid={missing || undefined} aria-describedby={`${id}m`} onChange={(e) => { setText(e.target.value); setMissing(false); }} />{missing && <p id={`${id}m`} role="alert">Please write a few words, so the others know why.</p>}</>}
        <button type="submit" className="btn main">{own ? 'Send your answer' : `Send ${who}’s answer`}</button></form>}
      <dl>{how && <><dt>How</dt><dd>{curly(how)}.</dd></>}<dt>What it takes</dt><dd>{curly(costs([option], names))}</dd></dl>
  </>);
}
