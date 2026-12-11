import type { ProvisionAction, ServerStatus } from "@alchemy/shared/api";
import type { PowerState } from "@alchemy/shared/protocol";

/** Server status while a job of this action runs. */
export const RUNNING_STATUS: Record<ProvisionAction, ServerStatus> = {
	deploy: "provisioning",
	destroy: "deleting",
	hibernate: "hibernating",
	redeploy: "provisioning",
	wake: "waking",
};

const RUNNING_MESSAGE: Record<ProvisionAction, string> = {
	deploy: "Creating your server",
	destroy: "Deleting server and data",
	hibernate: "Hibernating (keeping your data)",
	redeploy: "Applying infrastructure changes",
	wake: "Waking up from hibernation",
};

export function runningMessage(
	action: ProvisionAction,
	attempt: number,
	maxAttempts: number
): string {
	return attempt > 1
		? `${RUNNING_MESSAGE[action]} (attempt ${attempt}/${maxAttempts})`
		: RUNNING_MESSAGE[action];
}

/** Actions that bring a VM up (GS_RUNNING=true). */
export function startsVm(action: ProvisionAction): boolean {
	return action === "deploy" || action === "wake" || action === "redeploy";
}

/** What the start hold reads of a job. */
export interface JobKind {
	action?: ProvisionAction;
	/** The job of a complimentary server: never held while starts are paused. */
	pauseExempt?: boolean | null;
	scope?: "network" | null;
}

/**
 * Whether a job starts a game: it brings a VM up, unless it is a redeploy
 * of scope "network" (DNS, firewall and ports only).
 */
export function startsGame(job: JobKind): boolean {
	return (
		job.action !== undefined && startsVm(job.action) && job.scope !== "network"
	);
}

/**
 * Whether the queue holds a server's oldest queued job while starts are
 * paused (`JobQueue.claimNext`): a job that starts a game, and the
 * hibernate half of a restart (a hibernate with a start job queued right
 * behind it: plan change, Static IP change), so a running game is never
 * stopped by a restart that could not start it again. Any other hibernate,
 * every destroy and every network redeploy run as always.
 */
export function heldWhileStartsPaused(
	head: JobKind,
	next: JobKind | null | undefined
): boolean {
	if (head.pauseExempt) {
		return false;
	}
	return (
		startsGame(head) ||
		(head.action === "hibernate" &&
			next !== null &&
			next !== undefined &&
			startsGame(next))
	);
}

export interface SuccessContext {
	agentConnected: boolean;
	powerState: PowerState | null;
	suspended: boolean;
}

export interface StatusUpdate {
	status: ServerStatus;
	statusMessage: string | null;
}

/** Server status after a job finished successfully. */
export function statusAfterSuccess(
	action: ProvisionAction,
	ctx: SuccessContext
): StatusUpdate {
	switch (action) {
		case "deploy":
		case "redeploy":
		case "wake":
			if (ctx.agentConnected) {
				return {
					status: ctx.powerState === "installing" ? "installing" : "active",
					statusMessage: null,
				};
			}
			return {
				status: action === "wake" ? "waking" : "provisioning",
				statusMessage: "VM is up, waiting for the agent to connect",
			};
		case "hibernate":
			return ctx.suspended
				? {
						status: "suspended",
						statusMessage:
							"Billing lapsed: server hibernated until payment is resolved",
					}
				: { status: "hibernated", statusMessage: null };
		case "destroy":
			return { status: "deleted", statusMessage: null };
		default:
			return {
				status: "error",
				statusMessage: `Unknown action ${String(action)}`,
			};
	}
}

/** Exponential backoff between attempts: 30s, 60s, 120s, … (max 10 min). */
export function retryDelayMs(attempt: number): number {
	return Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 10 * 60_000);
}

/** Server status after a failed attempt. */
export function statusAfterFailure(
	action: ProvisionAction,
	error: string,
	retry: {
		willRetry: boolean;
		delayMs: number;
		attempt: number;
		maxAttempts: number;
	}
): StatusUpdate {
	if (retry.willRetry) {
		return {
			status: RUNNING_STATUS[action],
			statusMessage: `Attempt ${retry.attempt}/${retry.maxAttempts} failed (${truncate(error, 200)}); retrying in ${Math.round(retry.delayMs / 1000)}s`,
		};
	}
	return {
		status: "error",
		statusMessage: `${capitalize(action)} failed: ${truncate(error, 500)}`,
	};
}

function truncate(text: string, max: number): string {
	const single = text.replace(/\s+/g, " ").trim();
	return single.length > max ? `${single.slice(0, max - 1)}…` : single;
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}
