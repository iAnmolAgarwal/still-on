/** The public surface of the engine. Pure functions: same input, same answer, nothing stored. */
export * from './types';
export { PlanError, type PlanErrorCode } from './errors';
export { repair, scheduleFor, type Dates, type Question } from './repair';
export { agreement, applyAnswers, type Agreement, type Standing } from './answers';
export { sayChange } from './options';
export { suggestOptions, type EvidenceInput, type FinishedTask } from './evidence';
export { tidyPlan, type LoosePlan, type LooseTask, type PlanNote } from './tidy';
export { addWorkingDays, workingDaysBetween } from './calendar';
export { firstLaunchDay, sampleLaunch, type Sample } from './sample';
