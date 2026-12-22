/** What stands on the page before there is a plan, or when it cannot be read. */
import type { ReactNode } from 'react';
import type { Status } from './model';
import { curly } from './say';
import { Button, Face, Icon, Logo } from './ui';

function Alone({ mood, say, children, busy }: { mood: Status; say: string; children?: ReactNode; busy?: boolean }) {
  return <main className="dash alone" aria-busy={busy}><section className="card"><Logo /><div className="felt" aria-hidden="true"><Face mood={mood} /></div><h1 role={busy ? 'status' : undefined}>{say}</h1>{children}</section></main>;
}
export const Loading = () => <Alone mood="idle" busy say="Still On is reading your plan."><p>It only reads Jira now. No task date changes.</p></Alone>;
export const Empty = ({ start }: { start: () => void }) => <Alone mood="waiting" say="A task is late. Is the date still on?">
  <p>Still On finds the smallest change that saves your date, asks the people it affects, and changes Jira only when they have all agreed.</p>
  <Button kind="main" onClick={start}>Try it with a sample launch<Icon name="send" size={18} /></Button></Alone>;
export const Failed = ({ text, again }: { text: string; again: () => void }) => <Alone mood="if" say="Still On could not read your plan.">
  <p role="alert">{text}</p><p>Nothing in Jira has changed.</p><Button kind="main" onClick={again}>Try again</Button></Alone>;
/** Dates from half a plan would be wrong, so they are left out. There is no link to the decision page either, because that page is about the whole plan. */
export const Partial = ({ text }: { text?: string }) => <Alone mood="idle" say="You can see only part of this plan.">
  <p>{curly(text ?? 'Part of this plan is somewhere you can’t see in Jira.')}</p><p>Still On shows no dates here, because they would be wrong without the hidden tasks. If you are asked something, the question is on your task in Jira.</p></Alone>;
