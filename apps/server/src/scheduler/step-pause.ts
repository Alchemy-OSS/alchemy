import { sleep } from "./step-sleep";
import type { RunOutcome, StepContext } from "./steps";

/** Pause between two permission checks during a wait step. */
const RIGHTS_CHECK_MS = 30_000;

/** Where a run stopped by a restart goes on (stored as `parked`). */
export interface ResumePoint {
	/** End of the interrupted wait, or the moment of the stop. */
	resumeAt: Date;
	skippedBackups: number;
	stepIndex: number;
	/** Stopped inside the wait step at `stepIndex`. */
	waiting: boolean;
}

type StepPosition = Pick<ResumePoint, "skippedBackups" | "stepIndex">;

const LOST_RIGHTS: RunOutcome = { lostRights: true, status: "skipped" };

/** A check that cannot be made (database away) does not end a wait. */
async function mayKeepWaiting(ctx: StepContext): Promise<boolean> {
	try {
		return (await ctx.mayGoOn?.()) ?? true;
	} catch {
		return true;
	}
}

/**
 * Wait until `end` in short slices. "lost": the run's user lost the
 * permissions during the wait; "stopped": the control plane shuts down.
 */
async function waitUntil(
	end: Date,
	ctx: StepContext
): Promise<"done" | "lost" | "stopped"> {
	const slice = ctx.timings.rightsCheckMs ?? RIGHTS_CHECK_MS;
	let left = end.getTime() - Date.now();
	while (left > 0) {
		try {
			await sleep(Math.min(left, slice), ctx.signal);
		} catch {
			return "stopped";
		}
		left = end.getTime() - Date.now();
		if (left > 0 && !(await mayKeepWaiting(ctx))) {
			return "lost";
		}
	}
	return "done";
}

/**
 * Before a step: the outcome that ends the run here, or null to go ahead.
 * A shutdown parks the run; every step after the first needs the user of
 * the run to still hold the permissions. `from` is set on the step an
 * earlier run stopped at.
 */
export async function stopBeforeStep(
	ctx: StepContext,
	at: StepPosition,
	from: ResumePoint | undefined
): Promise<RunOutcome | null> {
	if (ctx.signal.aborted) {
		const parked = from ?? { ...at, resumeAt: new Date(), waiting: false };
		return { parked, status: "failed" };
	}
	if (at.stepIndex > 0 && ctx.mayGoOn && !(await ctx.mayGoOn())) {
		return LOST_RIGHTS;
	}
	return null;
}

/** A wait step: the outcome that ends the run here, or null when it is over. */
export async function runWait(
	ctx: StepContext,
	seconds: number,
	at: StepPosition,
	from: ResumePoint | undefined
): Promise<RunOutcome | null> {
	const end = from?.waiting
		? from.resumeAt
		: new Date(Date.now() + seconds * 1000);
	const waited = await waitUntil(end, ctx);
	if (waited === "stopped") {
		return {
			parked: { ...at, resumeAt: end, waiting: true },
			status: "failed",
		};
	}
	return waited === "lost" ? LOST_RIGHTS : null;
}
