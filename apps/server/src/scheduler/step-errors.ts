/** A schedule step failed: the run ends as `failed` with this message. */
export class StepFailure extends Error {}

/** v8: ends the run as `skipped` (no failure alert) instead of failed. */
export class StepSkipped extends Error {}
