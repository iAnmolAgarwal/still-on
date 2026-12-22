/** The panel on a task in Jira: a colleague answers on their own task, without opening the dashboard. */
import { useCallback, useEffect, useState } from 'react';
import type { Answer, Api, Option, PersonId } from '../core';
import type { World } from '../preview/memory';
import { question } from '../story';
import { costs, days, howElse, inTitles, namesOf, shortDay } from '../words';
import { AnswerForm } from './AnswerForm';
import type { Status } from './model';
import { curly } from './say';
import { Button, Face, Logo, Sign } from './ui';

type Task = Api['readTask']['reply'];
const Block = ({ status, title, size, says }: { status: Status; title: string; size?: string; says: string }) => <div className={`block felt ${status}`}><div className="who"><b>{title}</b>{size && <span>{size}</span>}<Face mood={status} /></div><p>{status !== 'idle' && <Sign status={status} />}{says}</p></div>;

export function TaskPanel({ world, task, me }: { world: Pick<World, 'call'>; task: string; me: PersonId }) {
  const [data, setData] = useState<Task | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false), [sent, setSent] = useState<{ answer: Answer; option: Option; asked: string } | null>(null);
  const load = useCallback(async () => { const r = await world.call('readTask', { task }); if (r.ok) setData(r.data); else setProblem(r.problem.text); return r.ok; }, [world, task]);
  useEffect(() => { void load(); }, [load]);
  const frame = (title: string | null, body: React.ReactNode, waiting = false) => <main className="panel" aria-busy={waiting}><header><Logo />{title && <span>{title}</span>}</header>{body}</main>;

  if (!data) return problem ? frame(null, <><h1>Still On could not read this task.</h1><p role="alert">{curly(problem)}</p><Button kind="main" onClick={() => { setProblem(null); void load(); }}>Try again</Button></>) : frame(null, <h1 role="status">Still On is reading this task.</h1>, true);
  const { plan, question: q } = data;
  if (!plan) return frame(null, <><Block status="idle" title="Nothing to do" says="No date waits for this task" /><p>Open Still On in the project to watch a date.</p></>);
  const n = namesOf(plan, q?.rescue.log), names = { ...n, task: (id: string) => curly(n.task(id)) }, title = curly(plan.title);
  const size = (o: Option) => (o.change.kind === 'shorten' ? `${o.change.days} ${o.change.days === 1 ? 'day' : 'days'}` : undefined);

  if (sent) {
    const { answer, option } = sent, status: Status = answer.verdict === 'yes' ? 'yes' : answer.verdict === 'counter' ? 'if' : 'idle';
    return frame(title, <><Block status={status} title="Your answer" size={answer.verdict === 'no' ? undefined : size(option)} says={answer.verdict === 'yes' ? 'Agreed' : answer.verdict === 'no' ? 'You said no' : 'Yes, with a condition'} />
      <h1 role="status">{answer.verdict === 'yes' && option.change.kind === 'shorten' ? `Thank you. That helps by ${days(option.change.days)}.` : 'Thank you. The others can see your answer now.'}</h1><p>Dates in Jira change only when everyone has agreed.</p></>);
  }
  const person = q && (q.option.ask.includes(me) && q.repair.toAsk.includes(me) ? me : q.option.ask.find((p) => p.startsWith('demo:') && q.repair.toAsk.includes(p)));
  if (!q || !person) { const own = plan.tasks.find((t) => t.id === task); return frame(title, <><Block status="idle" title="Nothing is asked" says="You don’t have to do anything" /><p>{own ? `This task is planned to end on ${shortDay(own.end, plan.today)}. ` : ''}The date everybody works towards is {shortDay(plan.goal.date, plan.today)}.</p>{data.incomplete && <p className="said">{curly(data.incomplete)}</p>}</>); }

  async function send(answer: Answer) {
    if (!q) return;
    setBusy(true); const r = await world.call('answer', { rescue: q.rescue.id, version: q.rescue.version, answer });
    if (r.ok) { setProblem(null); setSent({ answer, option: q.option, asked: q.rescue.startedBy }); } else { setProblem(curly(inTitles(r.problem.text, names))); await load(); }
    setBusy(false);
  }
  const ask = question(q.option, person, plan, names, q.repair.schedule), how = howElse(q.option, names);
  return frame(title, <>
    <Block status="waiting" title="Your answer" size={size(q.option)} says="No answer yet" />
    <h1>{curly(`${ask.say} ${ask.key}`)}</h1>
    <AnswerForm key={q.option.id} plan={plan} rescue={q.rescue} option={q.option} person={person} names={names} busy={busy} problem={problem} send={(a) => void send(a)} own />
    <dl>{how && <><dt>How</dt><dd>{curly(how)}.</dd></>}<dt>What it takes</dt><dd>{curly(costs([q.option], names))}</dd></dl>
    {data.incomplete && <p className="said">{curly(data.incomplete)}</p>}
    <p className="foot">Dates in Jira change only when everyone has agreed.</p></>);
}
