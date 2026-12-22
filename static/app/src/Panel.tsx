/** Still On on one task: the designer's panel with the question, and below it what this task could give before anything is late. */
import { useId, useMemo, useState } from 'react';
import { steps, Waiting } from './Bits';
import { watched, type Backend } from './data';
import type { Api, Call, Change, Option, Plan } from './look/core';
import { curly, requestOf } from './look/dash/say';
import { TaskPanel } from './look/dash/TaskPanel';
import { Button } from './look/dash/ui';
import { costs, inTitles, namesOf } from './look/words';

type Task = Api['readTask']['reply'];
export function Panel({ backend, task }: { backend: Backend; task: string }) {
  const [data, setData] = useState<Task | null>(null), [pending, setPending] = useState<Call | null>(null);
  // Both parts show the same reply, so the task is read once.
  const world = useMemo(() => {
    const call = watched(backend.call, setPending);
    return { call: (async (name, ask) => { const r = await call(name, ask); if (r.ok && name === 'readTask') setData(r.data as Task); return r; }) as Backend['call'] };
  }, [backend]);
  return <><Waiting call={pending} /><TaskPanel world={world} task={task} me={backend.here.me ?? ''} />{data?.plan && !data.question && <Could data={data} plan={data.plan} task={task} call={world.call} />}</>;
}

function Could({ data, plan, task, call }: { data: Task; plan: Plan; task: string; call: Backend['call'] }) {
  const [writing, setWriting] = useState<Option | true | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const names = namesOf(plan), own = plan.tasks.find((t) => t.id === task);
  const again = async () => { const r = await call('readTask', { task }); setProblem(r.ok ? null : r.problem.text); };
  const forget = async (option: string) => { setBusy(true); const r = await call('forgetOption', { task, option }); if (r.ok) await again(); else setProblem(r.problem.text); setBusy(false); };
  return (
    <section className="could" aria-label="What could change on this task">
      <h2>What could you change on this task?</h2>
      <p className="soft">Write it down before anything is late. Nothing changes until the people it affects have said yes.</p>
      {data.recorded.length > 0 && <ul>{data.recorded.map((o) => <li key={o.id}><div><b>{requestOf(o, names, null)}</b><small>{curly(costs([o], names))}</small></div><Button kind="link" off={busy} onClick={() => void forget(o.id)}>Remove<span className="hear"> “{requestOf(o, names, null)}”</span></Button></li>)}</ul>}
      {data.suggested.length > 0 && <><h3>Worth asking, from earlier work</h3><ul>{data.suggested.map((o) => <li key={o.id}><div><b>{requestOf(o, names, null)}?</b><small>{o.evidence.map((e) => curly(inTitles(e.text, names))).join(' ')}</small></div><Button kind="link" onClick={() => setWriting(o)}>Use this</Button></li>)}</ul></>}
      {problem && <p className="problem" role="alert">{curly(inTitles(problem, names))}</p>}
      {writing ? <Write key={writing === true ? 'new' : writing.id} from={writing === true ? null : writing} task={task} plan={plan} call={call} done={() => { setWriting(null); void again(); }} cancel={() => setWriting(null)} />
        : own && own.status !== 'done' && <Button kind="line" onClick={() => setWriting(true)}>Write down a change</Button>}
    </section>
  );
}

type Kind = Change['kind'];
function Write({ from, task, plan, call, done, cancel }: { from: Option | null; task: string; plan: Plan; call: Backend['call']; done: () => void; cancel: () => void }) {
  const id = useId(), own = plan.tasks.find((t) => t.id === task)!, c = from?.change;
  const others = plan.people.filter((p) => p.id !== own.owner), before = own.blockedBy.flatMap((b) => plan.tasks.find((t) => t.id === b && t.status !== 'done') ?? []);
  const kinds: [Kind, string][] = [['shorten', 'It takes fewer days'], ['skip', 'It is skipped'], ...(others.length ? [['handover', 'Somebody else does it'] as [Kind, string]] : []), ...(before.length ? [['overlap', 'It starts before the task ahead of it is done'] as [Kind, string]] : []), ...(own.status === 'todo' ? [['later', 'It is done later'] as [Kind, string]] : [])];
  const [kind, setKind] = useState<Kind>(c?.kind ?? 'shorten'), [days, setDays] = useState(c && 'days' in c ? c.days : 1), [to, setTo] = useState(c?.kind === 'handover' ? c.to : others[0]?.id ?? ''), [link, setLink] = useState(before[0]?.id ?? '');
  const [how, setHow] = useState(''), [loses, setLoses] = useState(from?.loses ?? ''), [hurt, setHurt] = useState<Option['hurt']>(from?.hurt ?? 2), [money, setMoney] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const change: Change = kind === 'shorten' || kind === 'later' ? { kind, task, days } : kind === 'handover' ? { kind, task, to } : kind === 'overlap' ? { kind, task, before: link } : { kind: 'skip', task };
  const save = async () => {
    // "1,200" is one thousand two hundred, "12,50" is twelve and a half.
    const amount = Number(money.replace(/[^\d.,]/g, '').replace(/[.,](?=\d{3}(\D|$))/g, '').replace(',', '.'));
    setBusy(true); setProblem(null);
    const r = await call('recordOption', { task, change, hurt, loses: loses.trim(), ...(amount > 0 ? { money: amount } : {}), ...(how.trim() ? { how: how.trim() } : {}) });
    setBusy(false);
    if (r.ok) done(); else setProblem(r.problem.text);
  };
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
      <label htmlFor={`${id}k`}>What could change?</label><select id={`${id}k`} value={kind} onChange={(e) => setKind(e.target.value as Kind)}>{kinds.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      {(kind === 'shorten' || kind === 'later') && <><label htmlFor={`${id}d`}>How many working days {kind === 'shorten' ? 'fewer' : 'later'}?</label><input id={`${id}d`} type="number" min={1} max={60} value={days} onChange={(e) => setDays(steps(e.target.value))} /></>}
      {kind === 'handover' && <><label htmlFor={`${id}p`}>Who could do it?</label><select id={`${id}p`} value={to} onChange={(e) => setTo(e.target.value)}>{others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></>}
      {kind === 'overlap' && before.length > 1 && <><label htmlFor={`${id}b`}>Which task is ahead of it?</label><select id={`${id}b`} value={link} onChange={(e) => setLink(e.target.value)}>{before.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></>}
      <label htmlFor={`${id}h`}>How would you do it?</label><input id={`${id}h`} maxLength={120} placeholder="Use a faster courier" value={how} onChange={(e) => setHow(e.target.value)} />
      <label htmlFor={`${id}l`}>What would be lost?</label><input id={`${id}l`} maxLength={120} placeholder="one round of checks" value={loses} onChange={(e) => setLoses(e.target.value)} />
      <label htmlFor={`${id}u`}>How much would it hurt?</label><select id={`${id}u`} value={hurt} onChange={(e) => setHurt(Number(e.target.value) as Option['hurt'])}>{['It would barely hurt', 'It would hurt a little', 'It would hurt', 'It would hurt a lot', 'It would hurt badly'].map((t, i) => <option key={t} value={i + 1}>{t}</option>)}</select>
      <label htmlFor={`${id}m`}>What would it cost{plan.currency ? ` in ${plan.currency}` : ''}?</label><input id={`${id}m`} inputMode="decimal" placeholder="Leave it empty if it costs nothing" value={money} onChange={(e) => setMoney(e.target.value)} />
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="acts"><button type="submit" className="btn main" disabled={busy}>Write it down</button><Button kind="link" onClick={cancel}>Cancel</Button></div>
    </form>
  );
}
