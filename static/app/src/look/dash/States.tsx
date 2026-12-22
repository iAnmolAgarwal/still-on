/** What stands on the page before there is a plan, or when it cannot be read. */
import type { ReactNode } from 'react';
import { Look } from './Look';
import type { Status } from './model';
import { curly } from './say';
import { Button, Face, Icon, Logo } from './ui';

/** One card in the middle: the logo and the headline on the left, the face beside them in the corner, everything else below at full width. The look is changed in the corner of the page. */
export function Alone({ mood, say, children, busy, wide, look }: { mood: Status; say: string; children?: ReactNode; busy?: boolean; wide?: boolean; /** Where people stay for a while, they can change the look. */ look?: boolean }) {
  return <main className="dash alone" aria-busy={busy}>{look && <Look />}<section className={`card${wide ? ' roomy' : ''}`}>
    <header><div><div className="line1"><Logo /></div><h1 role={busy ? 'status' : undefined}>{say}</h1></div><div className="felt" aria-hidden="true"><Face mood={mood} /></div></header>
    {children}</section></main>;
}
export const Loading = () => <Alone mood="idle" busy say="Still On is reading your plan."><p>No task date changes while it reads.</p></Alone>;
export const Empty = ({ start }: { start: () => void }) => <Alone mood="waiting" say="Is one of your tasks late? You may still make your date.">
  <p>Still On finds the change that hurts least and asks the people it affects. Your dates in Jira change only after they all say yes and you save.</p>
  <Button kind="main" onClick={start}>Try it with a sample launch<Icon name="send" size={18} /></Button></Alone>;
export const Failed = ({ text, again }: { text: string; again: () => void }) => <Alone mood="if" say="Still On couldn’t read your plan.">
  <p role="alert">{text}</p><p>Nothing in Jira has changed.</p><Button kind="main" onClick={again}>Try again</Button></Alone>;
/** Dates from half a plan would be wrong, so they are left out. There is no link to the decision page either, because that page is about the whole plan. */
export const Partial = ({ text }: { text?: string }) => <Alone mood="idle" say="You can see only part of this plan.">
  <p>{curly(text ?? 'Part of this plan is somewhere you can’t see in Jira.')}</p><p>You don’t see any dates here, because they would be wrong without the hidden tasks. If you have a question to answer, it’s on your own task in Jira.</p></Alone>;
