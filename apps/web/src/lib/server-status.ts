import type { GameServerDto, ServerStatus } from "@alchemy/shared/api";
import type { PowerState } from "@alchemy/shared/protocol";

export type StatusTone = "success" | "warning" | "danger" | "info" | "muted";

export interface StatusView {
	label: string;
	/** Whether the state is transient (shows a pulsing dot). */
	pulse: boolean;
	tone: StatusTone;
}

export const STATUS_VIEWS: Record<ServerStatus, StatusView> = {
	active: { label: "Online", pulse: false, tone: "success" },
	deleted: { label: "Deleted", pulse: false, tone: "muted" },
	deleting: { label: "Deleting", pulse: true, tone: "danger" },
	error: { label: "Error", pulse: false, tone: "danger" },
	hibernated: { label: "Hibernated", pulse: false, tone: "info" },
	hibernating: { label: "Hibernating", pulse: true, tone: "info" },
	installing: { label: "Installing", pulse: true, tone: "warning" },
	pending_payment: { label: "Awaiting payment", pulse: false, tone: "muted" },
	provisioning: { label: "Provisioning", pulse: true, tone: "warning" },
	queued: { label: "Queued", pulse: true, tone: "warning" },
	suspended: { label: "Suspended", pulse: false, tone: "danger" },
	unreachable: { label: "Unreachable", pulse: true, tone: "danger" },
	waking: { label: "Waking", pulse: true, tone: "warning" },
};

export const POWER_VIEWS: Record<PowerState, StatusView> = {
	crashed: { label: "Crashed", pulse: false, tone: "danger" },
	installing: { label: "Installing", pulse: true, tone: "warning" },
	running: { label: "Running", pulse: false, tone: "success" },
	starting: { label: "Starting", pulse: true, tone: "warning" },
	stopped: { label: "Stopped", pulse: false, tone: "muted" },
	stopping: { label: "Stopping", pulse: true, tone: "warning" },
};

/** Combined human status: infra status, refined by the game power state when the VM is up. */
export function getStatusView(
	status: ServerStatus,
	powerState: PowerState | null
): StatusView {
	if (status === "active" && powerState) {
		return POWER_VIEWS[powerState];
	}
	return STATUS_VIEWS[status];
}

/**
 * Whether "Retry deployment" can work. The API refuses it on an adopted
 * server (Alchemy never created its machine) and while the server should not
 * be running. `desiredState` isn't part of GameServerDto yet; when absent,
 * offer the action and let the API answer (409, shown as a toast).
 */
export function canRedeploy(server: Pick<GameServerDto, "adopted">): boolean {
	const { desiredState } = server as { desiredState?: string };
	return (
		server.adopted !== true &&
		(desiredState === undefined || desiredState === "running")
	);
}

/** Who can use "Retry deployment": the person looking, others on the team, or nobody. */
export type DeployRetry = "nobody" | "others" | "you";

/** The API only takes a retry from someone with the Power permission (#258). */
export function deployRetry(
	server: Parameters<typeof canRedeploy>[0],
	canPower: boolean
): DeployRetry {
	if (!canRedeploy(server)) {
		return "nobody";
	}
	return canPower ? "you" : "others";
}

const ASK_FOR_RETRY =
	"ask the server owner, or a member with the Power permission, to retry the deployment.";

/** What to do about a server that could not finish starting up. */
export const FAILED_START_ADVICE: Record<DeployRetry, string> = {
	nobody: "Contact support and send them the technical details below.",
	others: `To get it going again, ${ASK_FOR_RETRY}`,
	you: "Retry the deployment first. If it fails again, contact support and send them the technical details below.",
};

/** Statuses where infra work is in flight; UIs should poll faster and disable actions. */
export const TRANSITIONAL_STATUSES: ReadonlySet<ServerStatus> = new Set([
	"queued",
	"provisioning",
	"installing",
	"hibernating",
	"waking",
	"deleting",
]);

export function isTransitional(server: Pick<GameServerDto, "status">) {
	return TRANSITIONAL_STATUSES.has(server.status);
}

/** Ordered provisioning milestones used by progress views. */
export const PROVISION_STEPS: { status: ServerStatus; label: string }[] = [
	{ label: "Payment confirmed", status: "queued" },
	{ label: "Creating your server, disk and firewall", status: "provisioning" },
	{ label: "Installing game files", status: "installing" },
	{ label: "Server online", status: "active" },
];

/**
 * Index of the current provisioning step (0..PROVISION_STEPS.length), -1
 * while unpaid: before the first payment, or suspended until the next one.
 */
export function provisionStepIndex(status: ServerStatus): number {
	switch (status) {
		case "pending_payment":
		case "suspended":
			return -1;
		case "queued":
			return 0;
		case "provisioning":
			return 1;
		case "installing":
			return 2;
		default:
			return PROVISION_STEPS.length;
	}
}

/** Dashboard refresh while something is changing (v3 U10 adaptive polling). */
export const DASHBOARD_FAST_POLL_MS = 5000;
/** Dashboard refresh while every server is settled. */
export const DASHBOARD_IDLE_POLL_MS = 60_000;

/**
 * Whether a server is mid-change from the dashboard's point of view: infra
 * work in flight, an unconfirmed payment, or the game starting / stopping.
 */
export function isServerChanging(
	server: Pick<GameServerDto, "status" | "powerState" | "pendingPlanId">
): boolean {
	if (TRANSITIONAL_STATUSES.has(server.status)) {
		return true;
	}
	if (server.status === "pending_payment" || server.pendingPlanId) {
		return true;
	}
	return (
		server.status === "active" &&
		(server.powerState === "starting" ||
			server.powerState === "stopping" ||
			server.powerState === "installing")
	);
}

/**
 * Whether completing a payment brings the server back: it waits for its
 * first one, or it is suspended. An extra server follows its main server's
 * payment and a complimentary one has none.
 */
export function awaitsPayment(
	server: Pick<GameServerDto, "billing" | "complimentary" | "status">
): boolean {
	return (
		server.status === "pending_payment" ||
		(server.status === "suspended" &&
			server.billing.mode !== "free" &&
			!server.complimentary)
	);
}

/** Longer than any restart or network drop: such a silence does not end by itself. */
const LONG_SILENCE_MS = 60 * 60 * 1000;

/** What to do about a server that stopped answering, by how long it is silent (#133). */
export function unreachableAdvice(
	server: Pick<GameServerDto, "adopted" | "lastSeenAt">,
	canPower: boolean,
	now = Date.now()
): string {
	const retry = canPower ? "retry the deployment." : ASK_FOR_RETRY;
	const action = server.adopted
		? "check that the machine is on, or contact support."
		: retry;
	const silentSince = server.lastSeenAt ? Date.parse(server.lastSeenAt) : now;
	return now - silentSince > LONG_SILENCE_MS
		? `It has been silent for too long to come back by itself: ${action}`
		: `This usually fixes itself within a few minutes, for example after a restart or a short network drop. If it does not, ${action}`;
}

/** 5 s while any server is changing, otherwise 60 s. */
export function dashboardPollInterval(
	servers:
		| readonly Pick<GameServerDto, "status" | "powerState" | "pendingPlanId">[]
		| undefined
): number {
	return servers?.some(isServerChanging)
		? DASHBOARD_FAST_POLL_MS
		: DASHBOARD_IDLE_POLL_MS;
}
