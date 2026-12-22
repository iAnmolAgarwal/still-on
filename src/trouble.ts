import type { Problem } from '../core/api';

/** Ends a call with a message a person can act on. Anything else that is thrown is a bug. */
export class Stop extends Error {
  constructor(readonly problem: Problem) { super(problem.text); }
}
type Plain = 'not-allowed' | 'not-found' | 'too-big' | 'jira-down' | 'bad-input';
export const stop = (code: Plain, text: string) => new Stop({ code, text });

/** Jira's own refusal, kept whole so callers can decide what it means. */
export class JiraRefused extends Error {
  constructor(readonly status: number, readonly messages: string[], readonly fields: Record<string, string>) {
    super(`Jira answered ${status}: ${[...messages, ...Object.values(fields)].join(' ')}`);
  }
  /** Jira never processed it, or it can't tell. Worth trying again later. */
  get busy() { return this.status === 429 || this.status === 0 || this.status >= 500; }
}

/** Turns a refusal into words. `doing` completes "Still On couldn't ...". */
export function explain(error: unknown, doing: string): Stop {
  if (error instanceof Stop) return error;
  if (!(error instanceof JiraRefused)) throw error;
  if (error.status === 429) return stop('jira-down', `Jira is getting too many requests right now, so Still On couldn't ${doing}. Wait a minute, then try again.`);
  if (error.busy) return stop('jira-down', `Jira didn't answer, so Still On couldn't ${doing}. Try again in a moment.`);
  if (error.status === 401 || error.status === 403) return stop('not-allowed', `You don't have permission in Jira to ${doing}. A project admin can give it to you.`);
  if (error.status === 404) return stop('not-found', `Still On couldn't ${doing}, because Jira can't find it or you can't see it.`);
  const said = [...error.messages, ...Object.values(error.fields)].join(' ');
  return stop('bad-input', `Jira wouldn't let Still On ${doing}${said ? `: ${said}` : '.'}`);
}
