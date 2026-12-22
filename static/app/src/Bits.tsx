/** Small parts around the designer's screens. They use the designer's own colours and classes, and wait for the designer's version. */
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import type { Call } from './look/core';
import type { Status } from './look/dash/model';
import { Look } from './look/dash/Look';
import { Face, Logo } from './look/dash/ui';

const DOING: Partial<Record<Call, string>> = {
  tryslip: 'Still On is working out your plans.', startRescue: 'Your questions are on their way to Jira.', answer: 'The answer is on its way.', remind: 'Your reminders are on their way.',
  save: 'Your new dates are on their way to Jira.', undo: 'Your old dates are on their way back to Jira.', createPlan: 'Still On is reading your tasks.', recordOption: 'The offer is being written down.',
};
/** Says what a long wait is for. Short ones pass without a word. */
export function Waiting({ call }: { call: Call | null }) {
  const [long, setLong] = useState(false), busy = !!call;
  useEffect(() => { setLong(false); if (!busy) return; const t = setTimeout(() => setLong(true), 1000); return () => clearTimeout(t); }, [busy]);
  return <p className="waiting-for" role="status">{busy && long && <span>{DOING[call] ?? 'Still On is reading Jira.'}</span>}</p>;
}

/** One card in the middle, the way the designer's empty and error pages look. */
export const Alone = ({ mood, say, wide, look, children }: { mood: Status; say: string; wide?: boolean; /** Where people stay for a while, they can change the look. */ look?: boolean; children: ReactNode }) => (
  <main className="dash alone"><section className={`card${wide ? ' roomy' : ''}`}><div className="line1"><Logo />{look && <Look />}</div><div className="felt" aria-hidden="true"><Face mood={mood} /></div><h1>{say}</h1>{children}</section></main>);

/** A screen that breaks shows something useful in its place, never an empty page. */
export class Safe extends Component<{ instead: ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Still On: this screen could not be shown', error, info.componentStack); }
  render() { return this.state.broken ? this.props.instead : this.props.children; }
}

export const steps = (value: string) => Math.min(60, Math.max(1, Math.round(Number(value)) || 1));
