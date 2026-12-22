/** The panel on a task in Jira: a colleague answers on their own task, without opening the dashboard. What the task could give is written down below it, by the app. */
import { useCallback, useEffect, useState } from 'react';
import type { Answer, Api, Option, PersonId } from '../core';
import type { World } from '../preview/memory';
import { question } from '../story';
import { costs, howElse, inTitles, namesOf, shortDay } from '../words';
import { AnswerForm } from './AnswerForm';
import type { Status } from './model';
import { curly, daysOf, digits, everybody, everyone, requestOf } from './say';
import { Button, Face, Logo, Sign } from './ui';

type Task = Api['readTask']['reply'];
const Block = ({ status, title, size, says }: { status: Status; title: string; size?: string; says: string }) => <div className={`block felt ${status}`}><div className="who"><b>{title}</b>{size && <span>{size}</span>}<Face mood={status} /></div><p>{status !== 'idle' && <Sign status={status} />}{says}</p></div>;

export function TaskPanel({ world, task, me }: { world: Pick<World, 'call'>; task: string; me: PersonId }) {
  const [data, setData] = useState<Task | null>(null), [problem, setProblem] = useState<string | null>(null), [busy, setBusy] = useState(false), [sent, setSent] = useState<{ answer: Answer; option: Option } | null>(null);
  const load = useCallback(async () => { const r = await world.call('readTask', { task }); if (r.ok) setData(r.data); else setProblem(r.problem.text); return r.ok; }, [world, task]);
  useEffect(() => { void load(); }, [load]);
  const frame = (title: string | null, body: React.ReactNode, waiting = false) => <main className="panel" aria-busy={waiting}><header><Logo />{title && <span>{title}</span>}</header>{body}</main>;

  if (!data) return problem ? frame(null, <><h1>Still On couldn’t read this task.</h1><p role="alert">{curly(problem)}</p><Button kind="main" onClick={() => { setProblem(null); void load(); }}>Try again</Button></>) : frame(null, <h1 role="status">Still On is reading this task.</h1>, true);
  const { plan, question: q } = data;
  if (!plan) return frame(null, <><Block status="idle" title="This task" says="Not in a plan yet" /><h1>You don’t have to do anything here.</h1><p>To watch over a date, open Still On in your project.</p></>);
  const n = namesOf(plan, q?.rescue.log), names = { ...n, task: (id: string) => curly(n.task(id)) }, title = curly(plan.title);
  const size = (o: Option) => (o.change.kind === 'shorten' ? `${o.change.days} ${o.change.days === 1 ? 'day' : 'days'}` : undefined);

  if (sent) {
    const { answer, option } = sent, status: Status = answer.verdict === 'yes' ? 'yes' : answer.verdict === 'counter' ? 'if' : 'idle';
    return frame(title, <><Block status={status} title={answer.person === me ? 'Your answer' : `${names.person(answer.person)}’s answer`} size={answer.verdict === 'no' ? undefined : size(option)} says={answer.verdict === 'yes' ? 'The answer is yes' : answer.verdict === 'no' ? 'The answer is no' : 'Yes, with a condition'} />
      <h1 role="status">{answer.verdict === 'yes' && option.change.kind === 'shorten' ? `Thank you. That helps by ${daysOf(option.change.days)}.` : 'Thank you. The others can see your answer now.'}</h1><p>You don’t have to do anything else for now. Dates in Jira change only after {everybody(q?.rescue ?? null)} says yes.</p><Button kind="line" onClick={() => { setSent(null); void load(); }}>Done</Button></>);
  }
  const open = q ? q.option.ask.filter((p) => q.repair.toAsk.includes(p)) : [], waiting = open.length ? open : q?.option.ask.includes(me) ? [me] : [], person = waiting.find((p) => p === me) ?? waiting.find((p) => p.startsWith('demo:'));
  const own = plan.tasks.find((t) => t.id === task), part = data.incomplete && <p className="said">{curly(data.incomplete)}</p>;
  if (!q || !person) return frame(title, <>
    {q ? <><Block status="waiting" title={everyone(waiting, names)} size={size(q.option)} says="No answer yet" /><h1>{everyone(waiting, names)} {waiting.length === 1 ? 'has' : 'have'} a question to answer.</h1><p>{requestOf(q.option, names, q.repair)}.</p></>
      : <><Block status="idle" title={own ? curly(own.title) : 'This task'} says="Nothing is asked" /><h1>You don’t have to do anything here.</h1><p>{own ? `This task is planned to end on ${shortDay(own.end, plan.today)}. ` : ''}Your team’s date is {shortDay(plan.goal.date, plan.today)}.</p></>}
    {part}</>);

  async function send(answer: Answer) {
    if (!q) return;
    setBusy(true); const r = await world.call('answer', { rescue: q.rescue.id, version: q.rescue.version, answer });
    if (r.ok) { setProblem(null); setSent({ answer, option: q.option }); } else { setProblem(curly(inTitles(r.problem.text, names))); await load(); }
    setBusy(false);
  }
  const ask = question(q.option, person, plan, names, q.repair.schedule), how = howElse(q.option, names);
  const by = names.person(q.rescue.startedBy), starter = q.rescue.startedBy !== person && !/^(some|no)(one|body)$/i.test(by) ? by : null;
  const mine = person === me, who = names.person(person);
  return frame(title, <>
    <Block status="waiting" title={mine ? 'Your answer' : `${who}’s answer`} size={size(q.option)} says="No answer yet" />
    {mine && starter && <p>{starter} needs your answer to make {shortDay(plan.goal.date, plan.today)}.</p>}
    <h1>{curly(digits(`${ask.say} ${ask.key}`))}</h1>
    {!mine && <p className="as"><b>Demo only</b>{who} is made up, so you can answer here.</p>}
    <AnswerForm key={q.option.id} plan={plan} rescue={q.rescue} option={q.option} person={person} names={names} busy={busy} problem={problem} send={(a) => void send(a)} own={mine} />
    <dl>{how && <><dt>How</dt><dd>{curly(how)}.</dd></>}<dt>What it takes</dt><dd>{curly(costs([q.option], names))}</dd></dl>
    {part}
    <p className="foot">Dates in Jira change only after {everybody(q?.rescue ?? null)} says yes.</p></>);
}
