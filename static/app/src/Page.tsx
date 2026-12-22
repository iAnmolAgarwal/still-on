/** The project page: what to show first, and everything around the dashboard that only exists in a real Jira. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Safe, Waiting } from './Bits';
import { watched, type Backend } from './data';
import { addSample, Desk, removeSample, shelf, type Opened } from './flow';
import { agreement, applyAnswers, type Answer, type Call, type Problem, type Rescue, type Setup } from './look/core';
import { AnswerForm } from './look/dash/AnswerForm';
import { Dashboard } from './look/dash/Dashboard';
import { curly, dayMonth, digits, together } from './look/dash/say';
import { Alone, Failed, Loading, Partial } from './look/dash/States';
import { Button, Sheet } from './look/dash/ui';
import { firstTry, question, rows } from './look/story';
import { inTitles, list, longDay, namesOf, shortDay, type Names } from './look/words';
import { Own } from './Own';

type Screen = Opened | { at: 'loading' } | { at: 'failed'; text: string; again: () => void } | { at: 'start'; problem?: Problem } | { at: 'adding' | 'removing'; done: number; total: number } | { at: 'own' };
/** Which plan was open, so that a reload doesn't jump to another one. */
const OPEN = 'still-on:open';
const remembered = { get: () => { try { return sessionStorage.getItem(OPEN); } catch { return null; } }, set: (id: string) => { try { sessionStorage.setItem(OPEN, id); } catch { /* Then the newest plan opens. */ } } };

const leftAlone = (tasks: string[], names: Names) => `Somebody changed ${list(tasks.map((t) => names.task(t)))} after you saved, so ${tasks.length === 1 ? 'it keeps that change' : 'they keep those changes'}. Everything else is back.`;

export function Page({ backend: raw }: { backend: Backend }) {
  const [screen, show] = useState<Screen>({ at: 'loading' }), [setup, setSetup] = useState<Setup | null>(null), [plan, setPlan] = useState<string | null>(null);
  const [pending, setPending] = useState<Call | null>(null), [note, setNote] = useState<string | null>(null), [rescue, setRescue] = useState<Rescue | null>(null), [round, setRound] = useState(0), [asked, setAsked] = useState(false), [leaving, setLeaving] = useState(false);
  const backend = useMemo<Backend>(() => ({ ...raw, call: watched(raw.call, setPending) }), [raw]);
  const [kept, setKept] = useState<string[]>([]);
  const desk = useMemo(() => new Desk(backend, shelf(() => sessionStorage), { rescue: setRescue, kept: setKept }), [backend]);
  const put = (s: Screen) => { setRound((n) => n + 1); setAsked(false); setLeaving(false); show(s); };

  const open = useCallback(async (id: string, demo: boolean, fresh = false) => {
    put({ at: 'loading' }); setPlan(id); setKept([]); remembered.set(id);
    const r = await desk.open(id, demo, { fresh });
    put(r.ok ? r.data : { at: 'failed', text: r.problem.text, again: () => void open(id, demo, fresh) });
  }, [desk]);
  const begin = useCallback(async (wanted?: string) => {
    put({ at: 'loading' });
    const r = await backend.call('setup', {});
    if (!r.ok) { put({ at: 'failed', text: r.problem.text, again: () => void begin(wanted) }); return; }
    setSetup(r.data);
    const { plans } = r.data, last = wanted ?? remembered.get(), found = plans.find((p) => p.id === last) ?? plans.at(-1);
    if (found) await open(found.id, found.demo); else { setPlan(null); setRescue(null); put({ at: 'start' }); }
  }, [backend, open]);
  useEffect(() => { void begin(); }, [begin]);

  const add = async () => {
    if (!setup) return;
    setNote(null); put({ at: 'adding', done: 0, total: 0 });
    const r = await addSample(backend, setup.projectKey, (done, total) => show({ at: 'adding', done, total }), { launch: raw.here.launch });
    if (r.ok) await begin(r.data.plan); else put({ at: 'start', problem: r.problem });
  };
  const remove = async () => {
    setNote(null); put({ at: 'removing', done: 0, total: 0 });
    let all = 0;
    const r = await removeSample(backend, (left) => { all = Math.max(all, left); show({ at: 'removing', done: all - left, total: all }); });
    setNote(r.ok ? r.data.note ?? null : r.problem.text);
    await begin();
  };

  const here = setup?.plans.find((p) => p.id === plan), demo = !!here?.demo, canEdit = !!setup?.canEdit;
  // Somebody who can't delete tasks hears it before they remove the sample, not only after.
  const more = setup && plan && (leaving && setup.cantRemove
    ? <div className="more"><p role="status">{curly(setup.cantRemove)} Do you want to remove the sample from Still On anyway? <Button kind="link" onClick={() => void remove()}>Remove it</Button> <Button kind="link" onClick={() => setLeaving(false)}>Keep it</Button></p></div>
    : <nav className="more" aria-label="More">
      {setup.plans.length > 1 && <label>Date <select value={plan} onChange={(e) => { const p = setup.plans.find((x) => x.id === e.target.value)!; setNote(null); void open(p.id, p.demo); }}>{setup.plans.map((p) => <option key={p.id} value={p.id}>{p.title}, {shortDay(p.date)}</option>)}</select></label>}
      {rescue?.stage === 'saved' && <Button kind="link" onClick={() => void open(plan, demo, true)}>Look at another delay</Button>}
      {canEdit && <Button kind="link" onClick={() => put({ at: 'own' })}>Watch another date</Button>}
      {canEdit && setup.plans.some((p) => p.demo) && <Button kind="link" onClick={() => { if (setup.cantRemove) setLeaving(true); else void remove(); }}>Remove the sample</Button>}
    </nav>);
  const notes = note && <p className="around" role="status">{curly(note)}</p>;
  const frame = (body: React.ReactNode) => <><Waiting call={pending} />{notes}{body}{more}</>;

  switch (screen.at) {
    case 'loading': return <Loading />;
    case 'failed': return frame(<Failed text={curly(screen.text)} again={screen.again} />);
    case 'adding': case 'removing': {
      const adding = screen.at === 'adding';
      return <Alone mood="waiting" say={adding ? 'Your sample launch is on its way.' : 'The sample is being removed.'}>
        <p>{adding ? `Still On is making real tasks in this project, about a made-up kettle launch with made-up people. ${curly(setup?.cantRemove ?? 'You can remove them again.')}` : setup?.cantRemove ? 'Still On forgets the sample. Its tasks stay in Jira.' : 'Still On deletes only the tasks that it made itself.'}</p>
        <progress aria-label={adding ? 'Adding the sample' : 'Removing the sample'} max={screen.total || 1} value={screen.total ? screen.done : undefined} />
        <p className="soft">{adding ? 'This takes a moment. If you leave this page, you can go on from here later.' : 'This takes a moment.'}</p></Alone>;
    }
    case 'own': return setup && <Own backend={backend} setup={setup} made={(id) => void begin(id)} back={() => void begin()} />;
    case 'start': return <>{notes}<Alone look mood="waiting" say="Find out if your date is still on.">
      <p>Pick the task that is late, and you see which changes could save your date. The people they affect get a question, and Jira changes only when all of them have said yes.</p>
      {screen.problem && <p className="problem" role="alert">{curly(screen.problem.text)}</p>}
      <div className="acts"><Button kind="main" off={!canEdit} onClick={() => void add()}>{screen.problem?.code === 'jira-down' ? 'Go on adding the sample' : 'Try it with a sample launch'}</Button>{canEdit && <Button kind="link" onClick={() => put({ at: 'own' })}>Use your own tasks</Button>}</div>
      {!canEdit && <p className="soft">You need permission to edit tasks in this project before you can add the sample or watch a date.</p>}
      {setup?.cantRemove && <p className="soft">{curly(setup.cantRemove)}</p>}</Alone></>;
    case 'calm': {
      const { plan: p } = screen.read, first = firstTry(p);
      return frame(<Alone look mood="yes" say={`You’re still on for ${dayMonth(p.goal.date)}.`}><p>None of the tasks behind “{curly(p.title)}” is late.</p>
        {screen.read.notes?.length ? <details><summary>What Still On had to assume</summary><ul>{screen.read.notes.map((n, i) => <li key={i}>{curly(inTitles(n.text, namesOf(p)))}</li>)}</ul></details> : null}
        {first && <Button kind="main" onClick={async () => { put({ at: 'loading' }); const r = await desk.look(screen.read, first); put(r.ok ? r.data : { at: 'failed', text: r.problem.text, again: () => void open(p.id, demo) }); }}>See what a delay would do</Button>}</Alone>);
    }
    case 'saved': return frame(<Saved screen={screen} busy={!!pending} visit={raw.open} undo={async () => {
      const r = await desk.call('undo', { rescue: screen.rescue.id, version: screen.rescue.version });
      if (r.ok) { const left = [...new Set(r.data.conflicts.map((c) => c.task))]; await open(screen.read.plan.id, demo); if (left.length) setNote(leftAlone(left, namesOf(screen.read.plan, screen.rescue.log))); } else setNote(inTitles(r.problem.text, namesOf(screen.read.plan, screen.rescue.log)));
    }} />);
    case 'dashboard': break;
  }

  const { read, slip } = screen, names = { ...namesOf(read.plan, rescue?.log, read.asker), me: setup?.me };
  const waits = !demo && rescue?.stage === 'asking' && rescue.chosen ? agreement(rescue.chosen, rescue.options, rescue.answers).waiting.find((w) => w.person === setup?.me) : undefined;
  const mine = waits && applyAnswers(rescue!.options, rescue!.answers).options.find((o) => o.id === waits.option);
  const answer = async (a: Answer) => {
    const r = await desk.call('answer', { rescue: rescue!.id, version: rescue!.version, answer: a }), now = r.ok ? r.data.rescue : 'latest' in r.problem ? r.problem.latest : undefined;
    setNote(r.ok ? null : inTitles(r.problem.text, names));
    // The dashboard starts again from how things stand now. Jira may have changed, too, if the answer was refused.
    if (!now) return;
    const again = r.ok ? null : await desk.call('readPlan', { plan: read.plan.id });
    put({ at: 'dashboard', read: { ...(again?.ok ? { ...again.data, asker: again.data.asker ?? read.asker } : read), rescue: now }, slip: now.slip });
  };
  const mineAsked = mine && rescue?.chosen ? question(mine, setup!.me, read.plan, names, rescue.chosen.schedule) : null, title = mineAsked && together(curly(digits(`${mineAsked.say} ${mineAsked.key}`)));
  const broken = read.incomplete ? <Partial text={read.incomplete} /> : <Failed text="Something in this plan is unusual, so Still On can’t draw it." again={() => void begin(read.plan.id)} />;
  return (
    <>
      <Waiting call={pending} />
      {notes}
      {kept.length > 0 && <p className="around" role="status">{leftAlone(kept, names)}</p>}
      {title && <aside className="around"><b>You have a question to answer.</b> {title} <Button kind="line" onClick={() => setAsked(true)}>Answer it</Button></aside>}
      <Safe key={round} instead={broken}><Dashboard world={desk} open={read} slip={slip} me={setup?.me ?? ''} reply={title ? () => setAsked(true) : undefined} visit={raw.open} demo={demo} /></Safe>
      {asked && title && <Sheet label={title} close={() => setAsked(false)} end="Close without answering"><AnswerForm plan={read.plan} rescue={rescue!} option={mine!} person={setup!.me} names={names} busy={!!pending} problem={null} send={(a) => void answer(a)} own /></Sheet>}
      {more}
    </>
  );
}

/** A saved plan that was opened again somewhere else. It says only what is certain: what was changed, and the way back. */
function Saved({ screen: { read, rescue, edits }, busy, visit, undo }: { screen: Extract<Opened, { at: 'saved' }>; busy: boolean; visit: (url: string) => void; undo: () => Promise<void> }) {
  const names = namesOf(read.plan, rescue.log), until = rescue.record?.undoUntil, open = !until || until > new Date().toISOString();
  return (
    <Alone look mood="yes" say={`You’re still on for ${dayMonth(read.plan.goal.date)}. The new dates are in Jira.`} wide>
      <table><thead><tr><th scope="col">Task</th><th scope="col">Before</th><th scope="col">Saved in Jira</th></tr></thead>
        <tbody>{rows(edits, read.plan, names).map((r) => <tr key={r.task}><th scope="row">{curly(r.title)}</th><td>{r.was}</td><td>{r.now}</td></tr>)}</tbody></table>
      {read.incomplete && <p className="soft">{curly(read.incomplete)}</p>}
      <div className="acts">{open && <Button kind="line" off={busy} onClick={() => void undo()}>Undo</Button>}{rescue.record?.pageUrl && <Button kind="link" onClick={() => visit(rescue.record!.pageUrl!)}>Open the decision page</Button>}</div>
      {until && <p className="soft">{open ? `You can undo it until ${longDay(until.slice(0, 10))}.` : 'It’s too late to undo this here. You can still change the dates in Jira.'}</p>}
    </Alone>
  );
}
