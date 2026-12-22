/** Only for the sample. Its people are made up, so somebody has to answer for them. In a real project each person answers in Jira. */
import type { Answer, Plan, Rescue } from '../core';
import { question } from '../story';
import type { Names } from '../words';
import type { Row } from './model';
import { AnswerForm } from './AnswerForm';
import { curly, digits, together } from './say';
import { Button, Sheet } from './ui';

export function DemoStrip({ open, names, pick }: { open: Row[]; names: Names; pick: (r: Row) => void }) {
  return <aside className="demo" aria-label="Demo controls"><b>Demo only</b><p>The people in this sample are made up, so you can answer for them.</p>
    <div>{open.map((r) => <Button kind="line" key={r.ask.option.id + r.person} onClick={() => pick(r)}>Answer as {names.person(r.person)}</Button>)}</div></aside>;
}

export function AnswerFor({ plan, rescue, row, names, busy, problem, send, close }: { plan: Plan; rescue: Rescue; row: Row; names: Names; busy: boolean; problem: string | null; send: (a: Answer) => void; close: () => void }) {
  const { option } = row.ask, ask = question(option, row.person, plan, names, rescue.chosen!.schedule);
  return (
    <Sheet label={together(curly(digits(`${ask.say} ${ask.key}`)))} close={close} end="Close without answering">
      <AnswerForm plan={plan} rescue={rescue} option={option} person={row.person} names={names} busy={busy} problem={problem} send={send} />
      <p className="as"><b>Demo only</b>This is the question {names.person(row.person)} gets in Jira.</p>
    </Sheet>
  );
}
