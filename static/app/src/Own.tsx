/** Still On for somebody's own tasks: name the date, choose the tasks, see what Jira is missing. */
import { useEffect, useRef, useState } from 'react';
import { Alone } from './look/dash/States';
import type { Backend } from './data';
import type { Api, Setup } from './look/core';
import { curly } from './look/dash/say';
import { Button } from './look/dash/ui';
import { shortDay } from './look/words';

type Found = Api['listTasks']['reply']['tasks'][number];
type Field = 'title' | 'date' | 'tasks' | 'all';
const today = () => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export function Own({ backend, setup, made, back }: { backend: Backend; setup: Setup; made: (plan: string) => void; back: () => void }) {
  const [title, setTitle] = useState(''), [date, setDate] = useState(''), [all, setAll] = useState(true), [query, setQuery] = useState('');
  const [found, setFound] = useState<{ tasks: Found[]; more: boolean } | null>(null), [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [wrong, setWrong] = useState<{ field: Field; text: string } | null>(null), [busy, setBusy] = useState(false), turn = useRef(0);
  useEffect(() => {
    if (all) return;
    const mine = ++turn.current;
    const t = setTimeout(async () => { const r = await backend.call('listTasks', { query }); if (mine !== turn.current) return; if (r.ok) setFound(r.data); else setWrong({ field: 'tasks', text: r.problem.text }); }, query ? 300 : 0);
    return () => clearTimeout(t);
  }, [all, query, backend]);

  const submit = async () => {
    const bad: { field: Field; text: string } | null = !title.trim() ? { field: 'title', text: 'Give your date a name, for example “Summer menu”.' } : !date ? { field: 'date', text: 'Pick the day you have to make.' }
      : !all && !ticked.size ? { field: 'tasks', text: 'Tick at least one task.' } : null;
    setWrong(bad);
    if (bad) { document.getElementById(`own-${bad.field}`)?.focus(); return; }
    setBusy(true);
    const r = await backend.call('createPlan', { title: title.trim(), date, ...(all ? {} : { jql: `key in (${[...ticked].join(', ')})` }) });
    setBusy(false);
    if (r.ok) made(r.data.id); else setWrong({ field: 'all', text: r.problem.text });
  };
  const say = (f: Field) => wrong?.field === f && <p className="problem" id={`own-${f}-wrong`} role="alert">{curly(wrong.text)}</p>;
  const told = (f: Field) => ({ 'aria-invalid': wrong?.field === f || undefined, 'aria-describedby': wrong?.field === f ? `own-${f}-wrong` : undefined });
  const tick = (id: string) => { setWrong(null); setTicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }); };
  const gaps = setup.missing.filter((m) => m.action !== 'pick-date');
  return (
    <Alone mood="waiting" say="Which date do you have to make?" wide>
      <p>Still On watches the tasks behind your date and shows you when one of them puts it at risk.</p>
      <form className="own" noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) void submit(); }}>
        <label htmlFor="own-title">What happens on that date?</label><input id="own-title" maxLength={80} placeholder="Summer menu opens" value={title} {...told('title')} onChange={(e) => { setTitle(e.target.value); setWrong(null); }} />{say('title')}
        <label htmlFor="own-date">When is it?</label><input id="own-date" type="date" min={today()} value={date} {...told('date')} onChange={(e) => { setDate(e.target.value); setWrong(null); }} />{say('date')}
        <fieldset><legend>Which tasks does it need?</legend>
          <label><input type="radio" name="which" checked={all} onChange={() => setAll(true)} />Everything in this project that is due by then</label>
          <label><input type="radio" name="which" checked={!all} onChange={() => setAll(false)} />Only the tasks you tick{ticked.size > 0 && <small> ({ticked.size} ticked)</small>}</label></fieldset>
        {!all && <div className="ticks">
          <label htmlFor="own-tasks" className="hear">Search the open tasks</label><input id="own-tasks" type="search" placeholder="Search by title or key" value={query} {...told('tasks')} onChange={(e) => setQuery(e.target.value)} />{say('tasks')}
          <ul aria-busy={!found}>{found?.tasks.map((t) => <li key={t.id}><label><input type="checkbox" checked={ticked.has(t.id)} onChange={() => tick(t.id)} /><span><b>{curly(t.title)}</b><small>{[t.id, t.owner ?? 'Nobody assigned', t.end ? `due ${shortDay(t.end, today())}` : t.start ? `starts ${shortDay(t.start, today())}` : 'no date yet'].join(', ')}</small></span></label></li>)}
            {found && !found.tasks.length && <li>{query ? `No open task matches “${query}”.` : 'This project has no open tasks yet.'}</li>}</ul>
          <p className="soft">{found?.more ? 'There are more tasks. Search to find them. ' : ''}The tasks they wait for are added automatically.</p></div>}
        {gaps.map((m) => <p className="soft" key={m.text}>{curly(m.text)} {m.action === 'add-dates' && <Button kind="link" onClick={() => backend.open(`/issues/?jql=${encodeURIComponent(`project = "${setup.projectKey}" AND statusCategory != Done AND duedate is EMPTY`)}`)}>Add dates in Jira</Button>}</p>)}
        {say('all')}
        <div className="acts"><button type="submit" className="btn main" disabled={busy || !setup.canEdit}>{busy ? 'Reading your tasks' : 'Watch this date'}</button><Button kind="link" onClick={back}>Go back</Button></div>
        {!setup.canEdit && <p className="soft">You need permission to edit tasks in this project before you can watch a date.</p>}
      </form>
    </Alone>
  );
}
