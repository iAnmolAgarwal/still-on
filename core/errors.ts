import type { TaskId } from './types';

export type PlanErrorCode =
  | 'circular' | 'bad-date' | 'no-working-days' | 'empty-goal' | 'unknown-task' | 'bad-slip' | 'bad-options' | 'too-many-options';

/** The engine can't give an honest answer. `message` is a sentence for the user. */
export class PlanError extends Error {
  readonly code: PlanErrorCode;
  readonly tasks: TaskId[];
  constructor(code: PlanErrorCode, message: string, tasks: TaskId[] = []) {
    super(message);
    this.name = 'PlanError';
    this.code = code;
    this.tasks = tasks;
  }
}
