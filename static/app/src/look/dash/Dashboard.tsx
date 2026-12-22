/** The dashboard: does the date still hold, and what is the next step? Every part keeps its place while the answers come in. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { applyAnswers, repair as solve, workingDaysBetween, type Answer, type Api, type JiraEdit, type Reply, type Slip } from '../core';
import type { World } from '../preview/memory';
import { chain } from '../story';
import { called, capital, inTitles, list, longDay, namesOf, price, shortDay, whose } from '../words';
import { Answers } from './Answers';
import { Changes } from './Changes';
import { AnswerFor, DemoStrip } from './Demo';
import { Look } from './Look';
import { Ideas, ideaKey, ideasTitle, OfferSheet, PickIdea, type Offered } from './Ideas';
import { chainOf, chartOf, factsOf, ideasOf, keyOf, openRows, peopleOf, withOthers } from './model';
import { Pick, Plans } from './Plans';
import { Recovery } from './Recovery';
import { afterNo, answersNote, bare, clock, curly, dateNote, daysOf, dayMonth, does, editRows, everybody, everyone, goalName, happened, headline, launches, moneyNote, remindFrom, sinceWhen, unpriced, wonNote } from './say';
import { Schedule } from './Schedule';
import { Partial } from './States';
import { Button, Card, Icon, Logo, Tile, type IconName } from './ui';

export interface Start { world: Pick<World, 'call'>; open: Api['readPlan']['reply']; slip: Slip }
const arrow = <Icon name="send" size={18} />;
const KIND: Record<string, IconName> = { late: 'late', asked: 'send', yes: 'check', if: 'link', no: 'no', calc: 'sum', saved: 'save', waiting: 'clock', idle: 'dash' };

/** How many entries of the history fit when a long one takes two lines. */
const fitting = (texts: string[], lines: number) => { let used = 0, n = 0; while (n < texts.length && (used += texts[n].length > 36 ? 2 : 1) <= lines) n++; return Math.max(1, n); };
/** What asking leads to, so that nobody is afraid to press the button. */
const AFTER: [IconName, string][] = [['people', 'You see every answer here.'], ['compare', 'After a no, Still On looks for another plan.'], ['save', 'Once everyone says yes, you save to Jira.'], ['undo', 'You can undo it for 7 days.']];
const BEFORE: [IconName, string][] = [['compare', 'You see the plan and its cost.'], ['send', 'Your question goes out in Jira.'], ['save', 'Once everyone says yes, you save to Jira.'], ['undo', 'You can undo it for 7 days.']];

export function Dashboard({ world, open, slip: first, me, reply, passes, visit, demo }: Start & { /** The reader. */ me: string; /** Opens the reader's own question. */ reply?: () => void; /** The sample: its people are made up, so somebody answers for them. */ demo?: boolean; /** Opens an address outside this page. */ visit?: (url: string) => void; /** Only the sample uses this: its clock moves on around every answer. */ passes?: (when: 'before' | 'after') => void }) {
  const [{ plan, incomplete, noticed, asker }, setRead] = useState(open), [slip, setSlip] = useState(first), [rescue, setRescue] = useState(open.rescue), [picked, pick] = useState<string | null>(null);
  const [tried, setTried] = useState<({ for: string } & Api['tryslip']['reply']) | null>(null), [edits, setEdits] = useState<JiraEdit[]>([]);
  const [chosenRow, setRow] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState<string | null>(null), [sure, setSure] = useState(false), [all, setAll] = useState(false), [editing, setEditing] = useState(false), [undone, setUndone] = useState(false);
  const [idea, setIdea] = useState<string | null>(null), [writing, setWriting] = useState(false), [offers, setOffers] = useState<{ id: string; whose: string; days: number }[]>([]), [refused, setRefused] = useState<string[]>([]);
  const names = useMemo(() => { const n = namesOf(plan, rescue?.log, asker), everybody = asker && !plan.people.some((p) => p.id === asker.id) ? [...plan.people, asker] : plan.people, first = (s: string) => s.split(' ')[0];
    // First names, as long as only one of these people has it.
    const calls = (id: string | null | undefined) => { const all = n.person(id), short = first(all); return short.length > 1 && everybody.filter((p) => first(p.name) === short).length === 1 && everybody.some((p) => p.id === id) ? short : all; };
    return { ...n, me, myName: n.person(me), person: calls, task: (id: string) => curly(n.task(id)) }; }, [plan, rescue, asker, me]), key = `${slip.task}:${slip.days}:${offers.map((o) => o.id).join()}`, turn = useRef(0);

  useEffect(() => {
    if (rescue) return;
    const mine = ++turn.current;
    void world.call('tryslip', { plan: plan.id, slip }).then((r) => { if (mine !== turn.current) return; if (r.ok) { setTried({ for: key, ...r.data }); pick(null); setNote(null); } else setNote(r.problem.text); });
  }, [key, rescue, world]);
  useEffect(() => { if (rescue?.stage === 'agreed' || (rescue?.stage === 'saved' && !edits.length)) void world.call('preview', { rescue: rescue.id }).then((r) => { if (r.ok) setEdits(r.data.edits); else setNote(r.problem.text); }); }, [rescue]);

  const live = !!rescue || tried?.for === key, asked = !!rescue, stage = rescue?.stage;
  const result = useMemo(() => (rescue ? solve({ plan, slips: withOthers(rescue.slip, noticed), options: rescue.options, answers: rescue.answers }) : tried?.result ?? null), [rescue, tried]);
  const repairs = !rescue && result?.kind === 'plans' ? result.repairs : [];
  const repair = rescue ? rescue.chosen : repairs.find((r) => r.id === picked) ?? repairs[0] ?? (result?.kind === 'impossible' ? result.best : null);
  const options = rescue ? applyAnswers(rescue.options, rescue.answers).options : tried?.options ?? [];
  const at = rescue?.slip ?? (tried ? { task: tried.for.split(':')[0], days: Number(tried.for.split(':')[1]) } : slip);
  const seen = useMemo(() => { try { return factsOf(plan, withOthers(at, noticed), repair, rescue?.options ?? options, rescue?.answers ?? [], asked); } catch (e) { if (!incomplete) throw e; return null; } }, [plan, repair, rescue, tried]);
  // Somebody who sees only part of the plan gets its dates only when they match the ones worked out from the whole plan.
  const truth = rescue ? rescue.chosen?.finish : result?.kind === 'on-track' ? plan.goal.date : result?.without.finish;
  if (!seen || (incomplete && truth && truth !== (rescue ? seen.whole : seen.without.daysLate ? seen.without.finish : plan.goal.date))) return <Partial text={incomplete} />;
  const facts = seen;
  const rows = peopleOf(facts), row = rows.find((r) => keyOf(r) === chosenRow) ?? null, waiting = openRows(rows), late = facts.now.daysLate, saved = stage === 'saved';
  const people = [...new Set(rows.map((r) => r.person))], missing = [...new Set(waiting.map((r) => r.person))], possible = result?.kind !== 'impossible' && stage !== 'choosing';
  // The reader can be one of the people asked. Nobody waits for themselves, and nobody asks themselves.
  const others = people.filter((p) => p !== me), away = missing.filter((p) => p !== me), own = away.length < missing.length;
  const found = !rescue || stage === 'choosing' ? ideasOf(plan, at, result, options, [...refused, ...(rescue?.answers ?? []).flatMap((a) => (a.verdict === 'no' ? options.find((o) => o.id === a.option)?.change.task ?? [] : []))], 3, noticed) : [], ideas = possible ? [] : found;
  const asking = rescue ? undefined : ideas.find((i) => ideaKey(i) === idea) ?? ideas[0], nos = rescue ? [...new Set(rescue.answers.filter((a) => a.verdict === 'no' && !rows.some((r) => r.ask.option.id === a.option && r.person === a.person)).map((a) => capital(called(a.person, names))))] : [], no = rescue ? afterNo(rescue, rows, names) : null;
  const short = result?.kind === 'impossible' ? Math.max(0, workingDaysBetween(plan.calendar, plan.goal.date, result.earliest) - 1) : 0, offer = !rescue && repairs.length === 1 && offers.some((o) => repairs[0].options.includes(o.id)) ? `${everyone(people, names)} ${does(people, names, 'says', 'say')}` : null;
  const log = rescue ? happened(rescue, names, people) : [], room = waiting.length ? 5 : said ? 4 : incomplete ? 6 : 7, fits = fitting(log.map((l) => l.text), room), changes = repair ? editRows(edits, plan, repair, names) : [], task = names.task(at.task);

  async function act<T>(call: Promise<Reply<T>>, done: (data: T) => void | Promise<void>) {
    setBusy(true); const r = await call;
    if (r.ok) { setNote(null); await done(r.data); } else {
      setNote(curly(inTitles(r.problem.text, names)));
      // Something changed while the page was open. It goes on from how things stand now, and an open question stays open with the new facts.
      if (r.problem.latest) { const now = await world.call('readPlan', { plan: plan.id }); if (now.ok) setRead({ ...now.data, asker: now.data.asker ?? asker }); setRescue(r.problem.latest); }
    }
    setBusy(false);
  }
  const write = (o: Offered) => asking && act(world.call('recordOption', { task: asking.task, change: { kind: 'shorten', task: asking.task, days: o.days }, hurt: o.hurt, loses: o.loses, ...(o.money === undefined ? {} : { money: o.money }) }), (made) => { setWriting(false); setIdea(null); setOffers([...offers, { id: made.id, whose: asking.person ? capital(whose(asking.person, names)) : 'Somebody’s', days: o.days }]); });
  const ask = () => repair && act(world.call('startRescue', { plan: plan.id, slip, repair: repair.id }), (d) => { setUndone(false); setRescue(d.rescue); });
  const answer = (a: Answer) => { if (!rescue) return; passes?.('before'); void act(world.call('answer', { rescue: rescue.id, version: rescue.version, answer: a }), (d) => { passes?.('after'); setRescue(d.rescue); setRow(null); setSure(false); }); };
  const now = rescue && { rescue: rescue.id, version: rescue.version };
  const remind = () => now && act(world.call('remind', now), (d) => setRescue(d));
  const save = () => now && act(world.call('save', now), (d) => { setEdits(d.edits); setRescue(d.rescue); setSaid(d.note ? curly(inTitles(d.note, names)) : null); });
  const undo = () => now && act(world.call('undo', now), () => { setRescue(null); setEdits([]); setSaid(null); setUndone(true); });
  /** Back to the plans. An offer that was written down here and refused since is taken out, or the same plan would come up again. */
  const drop = () => now && act(world.call('drop', now), async () => {
    const nos = rescue.answers.filter((a) => a.verdict === 'no').map((a) => a.option), gone = rescue.options.filter((o) => nos.includes(o.id) && offers.some((x) => x.id === o.id));
    for (const o of gone) await world.call('forgetOption', { task: o.change.task, option: o.id });
    setRefused([...refused, ...gone.map((o) => o.change.task)]); setOffers(offers.filter((x) => !gone.some((o) => o.id === x.id))); setSlip(rescue.slip); setRescue(null); setEdits([]); setSure(false);
  });

  const again = rescue ? remindFrom(rescue) : 0, tooSoon = Date.now() < again, skipped = changes.filter((e) => e.skipped);
  const alone = people.length > 0 && !others.length;
  const next = (): ReactNode => {
    if (!rescue && ideas.length && asking) return <><h3>{ideasTitle(ideas, names)}</h3><p>Right now, your earliest date is {shortDay(result!.kind === 'impossible' ? result!.earliest : plan.goal.date, plan.today)}.</p>
      <PickIdea ideas={ideas} chosen={ideaKey(asking)} names={names} choose={setIdea} />
      <Button kind="main" off={busy || !live} onClick={() => { setNote(null); setWriting(true); }}>See the question{arrow}</Button><p>Nobody is asked until you send it.</p></>;
    if (!rescue && (!repair || !possible || !facts.without.daysLate)) return <><h3>{facts.without.daysLate ? 'Ask for more help, or for a later date.' : 'You don’t have to do anything.'}</h3><p>{facts.without.daysLate ? `Your earliest date is ${result?.kind === 'impossible' ? longDay(result.earliest, plan.today) : 'not known yet'}.` : 'Your other tasks leave enough room for this delay.'}</p></>;
    if (!rescue) return <><h3>{repairs.length > 1 ? `Choose one of these ${repairs.length} plans.` : alone ? 'You’re the only one this plan needs.' : `Ask ${everyone(others, names)}.`}</h3>
      {repairs.length > 1 && <Pick repairs={repairs} chosen={repair!.id} names={names} choose={pick} />}
      <Button kind="main" off={busy || !live} onClick={() => void ask()}>{alone ? 'Send yourself the question' : others.length > 3 ? `Ask these ${others.length} people` : repairs.length > 1 ? `Ask ${everyone(others, names)}` : 'Send the question'}{arrow}</Button>
      <p>{alone ? 'You get one question in Jira. No task date changes until you say yes.' : `${others.length > 1 ? 'Each of them gets' : `${everyone(others, names)} gets`} one question in Jira${others.length < people.length ? ', and so do you' : ''}. No task date changes until everyone says yes.`}</p></>;
    if (stage === 'choosing') return <><h3>{ideas.length ? 'Ask somebody else.' : 'Choose another plan.'}</h3><p>With the answers so far, no plan makes your date.{ideas.length > 0 && ' Go back and choose another question.'}</p><Button kind="main" off={busy} onClick={() => void drop()}>Go back to the plans{arrow}</Button></>;
    if (stage === 'agreed') return <><h3>Save {changes.length} {changes.length === 1 ? 'change' : 'changes'} to Jira.</h3>
      <p>{skipped.length > 0 && `${list(skipped.map((e) => `“${e.title}”`))} will be skipped, and `}{changes.length - skipped.length}{skipped.length ? ' other' : ''} {changes.length - skipped.length === 1 ? 'task gets' : 'tasks get'} new dates. Until you save, your team still sees the old ones.</p>
      <Button kind="main" off={busy || !edits.length} onClick={() => void save()}>Save to Jira{arrow}</Button><p>{sure ? <>Do you want to drop this plan? You’ll lose everyone’s answers. <Button kind="link" off={busy} onClick={() => void drop()}>Drop it</Button> <Button kind="link" onClick={() => setSure(false)}>Keep it</Button></> : <>You can undo it for 7 days. <Button kind="link" onClick={() => setSure(true)}>Drop this plan</Button></>}</p></>;
    if (saved) return <><h3>You’re done.</h3><p>Your team can see the new dates in Jira. {rescue.record?.pageUrl && visit && <Button kind="link" onClick={() => visit(rescue.record!.pageUrl!)}>Open the decision page</Button>}</p>
      {/* The sentence itself says when saving again can help. */ said && <p className="said" role="status">{said} {/Save again/.test(said) && <Button kind="link" off={busy} onClick={() => void save()}>Save again</Button>}</p>}
      <Button kind="ghost" off={busy} onClick={() => void undo()}>Undo in Jira</Button></>;
    const both = away.length > 2 ? `${away.length} people` : everyone(away, names);
    return <><h3>{!own ? `You’re waiting for ${both}.` : away.length ? `Your own answer and ${away.length > 1 ? `${away.length} others` : whose(away[0], names)} are still missing.` : 'Your own answer is still missing.'}</h3>
      <p>{sinceWhen(rescue, missing, names)}</p>
      {!away.length && reply ? <Button kind="main" off={busy} onClick={reply}>Answer the question{arrow}</Button>
        : <Button kind="main" off={busy || tooSoon} onClick={() => void remind()}>{tooSoon ? `You can send a reminder from ${clock(again)}` : <>Send {away.length === 1 ? names.person(away[0]) : 'them'} a reminder{arrow}</>}</Button>}
      <p>{sure ? <>You’ll lose the answers so far. <Button kind="link" onClick={() => void drop()}>Stop asking</Button> <Button kind="link" onClick={() => setSure(false)}>Keep going</Button></> : <>No task date changes until {everybody(rescue)} says yes. <Button kind="link" onClick={() => setSure(true)}>Choose another plan</Button></>}</p></>;
  };

  const kept = `${goalName(plan)} ${late === 0 ? 'stays on' : 'would be on'} ${shortDay(facts.now.finish, plan.today)}.`, all4 = facts.without.daysLate;
  const cheap = Math.min(...repairs.map((r) => r.money)), dear = Math.max(...repairs.map((r) => r.money)), cost = (n: number) => (n ? price(n, names.currency) : 'None');
  const tiles = asked || !all4 ? <>
    <Tile icon="days" label="Days won back" figure={String(facts.won)} of={`of ${all4}`} note={wonNote(facts, rows, names)} />
    {stage === 'choosing' ? <><Tile icon="people" label="Answers" figure={String(new Set(rescue!.answers.map((a) => a.person)).size)} note={nos.length === 1 ? `${nos[0]} said no.` : `${nos.length} people said no.`} />
      {ideas.length ? <Tile icon="people" label="Helpful questions" figure={String(ideas.length)} note="One yes is enough." /> : <Tile icon="flag" label="Earliest date" figure={result?.kind === 'impossible' ? shortDay(result.earliest, plan.today).replace(/^\w+ /, '') : 'Unknown'} note="With the answers so far." />}</> : <>
    <Tile icon="people" label="Answers" figure={String(asked ? people.length - missing.length : 0)} of={`of ${people.length}`} note={asked ? answersNote(rows, stage === 'asking' ? nos : []) : 'You don’t have to ask anybody.'} />
    <Tile icon="coin" label="Cost of this plan" figure={cost(repair?.money ?? 0)} note={moneyNote(repair, rescue?.options.concat(options) ?? options, names)} /></>}
  </> : <>
    <Tile icon="days" label={<><span className="wide">Days to win back</span><span className="slim">Days needed</span></>} figure={String(all4)} note="Working days only." />
    {ideas.length ? <Tile icon="people" label="Helpful questions" figure={String(ideas.length)} note="One yes is enough." /> : <Tile icon="compare" label={repairs.length > 1 ? 'Plans to compare' : 'Plans so far'} figure={String(repairs.length)} note={repairs.length > 1 && result && result.kind !== 'on-track' ? `From ${result.proof.possible.toLocaleString('en-GB')} combinations.` : 'More offers give you a choice.'} />}
    {possible ? <Tile icon="coin" label="Extra cost" figure={repair && repairs.length === 1 && unpriced(repair, options) ? 'Open' : cost(cheap)} of={dear > cheap ? `to ${cost(dear)}` : undefined} note={repairs.length > 1 ? `The ${cost(repairs[0].money)} plan hurts least.` : moneyNote(repair, options, names)} />
      : !rows.length ? <Tile icon="log" label="Offers so far" figure="0" note="Nobody has offered yet." /> : <Tile icon="flag" label="Earliest date" figure={result?.kind === 'impossible' ? shortDay(result.earliest, plan.today).replace(/^\w+ /, '') : 'Unknown'} note="With all offers so far." />}
  </>;
  const detail = !asked ? (repair && possible ? (repairs.length > 1 ? `This is what the ${cost(repair.money)} plan would win back.` : 'This is what the plan would win back.') : '') : facts.conditional || (facts.won < all4 && facts.won > 0) ? 'Only a yes moves your date.' : '';
  const head = headline(plan, facts, task, rescue, possible, { ideas, earliestShort: short, offer, no: no?.who ?? null }), on = launches(plan);
  const when = saved || !all4 ? `You ${on} on` : stage === 'agreed' ? `Once you save, you ${on} on` : <><span className="wide">If nothing else changes, you</span><span className="slim">For now, you</span> {on} on</>;
  return (
    <main className={`dash ${asked ? 'asked' : 'choose'}${ideas.length ? ' open' : ''}`} aria-busy={!live}>
      <div className="left">
        <section className="card head" aria-label="Where the date stands">
          <div className="line1"><Logo /><p className="name">{curly(plan.title)}{demo && <b>Sample</b>}</p>
            <p className={`jira${saved ? ' saved' : ''}`}><Icon name={saved ? 'check' : 'lock'} size={15} />{saved ? 'Jira has your new dates' : stage === 'agreed' ? 'Jira still has your old dates' : undone ? 'Jira has your old dates again' : 'Your dates in Jira haven’t changed'}</p><Look /></div>
          <h1>{head}</h1>
          {no && stage === 'asking' && <p className="partial news">{no.text}</p>}
          {incomplete && <p className="partial">{curly(incomplete)}</p>}
          <dl className="tiles"><Tile icon="flag" label={when} figure={shortDay(facts.now.finish, plan.today)} note={dateNote(late, head)} tone={late ? 'late' : 'yes'} />{tiles}</dl>
        </section>
        {all4 > 0 && <Recovery plan={plan} facts={facts} names={names} detail={detail} />}
        {repairs.length > 0 && repair && <Plans plan={plan} repairs={repairs} chosen={repair.id} options={options} names={names} choose={pick} made={offer ? `${offers.at(-1)!.whose} ${daysOf(offers.at(-1)!.days)} would make it possible.` : null} />}
        {!rescue && result?.kind === 'impossible' && <Ideas ideas={ideas} goal={plan.goal.date} offers={rows.length ? { from: capital(everyone(people, names)), has: does(people, names, 'has', 'have'), one: people.length === 1, to: result.earliest } : null} names={names} />}
        {stage === 'choosing' && <Ideas ideas={ideas} goal={plan.goal.date} offers={null} asked names={names} />}
        {rescue && repair && (stage === 'agreed' || saved ? <Changes edits={changes} saved={saved ? capital(called(rescue.log.findLast((l) => /^Saved /.test(l.text))?.who, names)) : null} kept={kept} /> : <Answers noticed={noticed} plan={plan} rescue={rescue} rows={rows} options={rescue.options.concat(options)} names={names} />)}
      </div>
      <div className="rail">
        <section className="card next" aria-label="Next step"><p className="eyebrow">Next step</p>{next()}{note && !row && !writing && <p className="problem" role="alert">{note}</p>}</section>
        <Schedule chain={chainOf(plan, at, facts, goalName(plan))} full={chartOf(plan, at, facts)} names={{ ...names, goal: plan.goal.date }} delay={at.days} late={late} agreed={stage === 'agreed' || saved} change={!rescue && !editing ? () => setEditing(true) : undefined}>
          {!rescue && editing && <div className="delay"><label>Late task<select value={slip.task} onChange={(e) => setSlip({ ...slip, task: e.target.value })}>{chain(plan).map((t) => <option key={t.id} value={t.id}>{bare(t.title)}</option>)}</select></label>
            <div role="group" aria-label="Working days late"><span>Working days late</span><div className="step"><button type="button" aria-label="One day less" disabled={slip.days <= 1} onClick={() => setSlip({ ...slip, days: slip.days - 1 })}><Icon name="dash" size={14} /></button><output>{slip.days}</output><button type="button" aria-label="One day more" disabled={slip.days >= 40} onClick={() => setSlip({ ...slip, days: slip.days + 1 })}>+</button></div></div></div>}
        </Schedule>
        {!rescue && (repairs.length > 0 || ideas.length > 0) && !editing && <Card icon="send" title="What happens next" className="log"><ol>{(offer || !ideas.length ? AFTER : BEFORE).map(([icon, text]) => <li key={icon}><i><Icon name={icon} size={13} /></i><p>{text}</p></li>)}</ol></Card>}
        {rescue && <Card icon="log" title="What has happened" detail={log.length > fits ? <Button kind="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${log.length}`}</Button> : dayMonth(plan.today)} className="log"><ol>{(all ? log : log.slice(0, fits)).map((l, i) => <li key={log.length - i} className={l.kind}><i><Icon name={KIND[l.kind]} size={13} /></i><p>{l.text}</p><time dateTime={l.at}>{clock(l.at)}</time></li>)}</ol></Card>}
      </div>
      {demo && rescue && waiting.length > 0 && stage === 'asking' && <DemoStrip open={waiting} names={names} pick={(r) => { setNote(null); setRow(keyOf(r)); }} />}
      {writing && asking && <OfferSheet key={ideaKey(asking)} idea={asking} names={names} busy={busy} problem={note} send={(o) => void write(o)} close={() => { setWriting(false); setNote(null); }} />}
      {row && rescue?.chosen && <AnswerFor plan={plan} rescue={rescue} row={row} names={names} busy={busy} problem={note} send={answer} close={() => { setRow(null); setNote(null); }} />}
    </main>
  );
}
