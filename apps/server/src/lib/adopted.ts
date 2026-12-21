import { isAdopted } from "@alchemy/db/adopted";
import { conflict } from "./errors";

/**
 * Server-side guards for adopted servers (see `@alchemy/db/adopted`): a
 * machine Alchemy did not create, so no job may touch it and no billing
 * applies. Console, power, files and backups go through its agent.
 */

/** Error code of every refusal for an adopted server. */
export const ADOPTED_SERVER_CODE = "adopted_server";

/** Why a queued job of an adopted server is canceled instead of run. */
export const ADOPTED_JOB_REASON =
	"This server is adopted: Alchemy runs no provisioning jobs on it";

/** 409 `adopted_server`: "Adopted servers cannot <action>". */
export const adoptedRefusal = (action: string) =>
	conflict(`Adopted servers cannot ${action}`, ADOPTED_SERVER_CODE);

/** Throws {@link adoptedRefusal} when `server` is adopted. */
export function assertNotAdopted(
	server: { adopted?: unknown } | null | undefined,
	action: string
): void {
	if (isAdopted(server)) {
		throw adoptedRefusal(action);
	}
}

/**
 * Whether an idle server may hibernate by itself (`onIdle`): a trial always,
 * others when auto-hibernate is on, an adopted server never.
 */
export function mayAutoHibernate(
	server:
		| {
				adopted?: unknown;
				autoHibernate?: { enabled?: boolean } | null;
				billing?: { flex?: unknown } | null;
		  }
		| null
		| undefined,
	trial: boolean
): boolean {
	if (isAdopted(server)) {
		return false;
	}
	// #117: a Flex server always sleeps when empty (it is paid by the hour).
	return (
		trial ||
		Boolean(server?.autoHibernate?.enabled) ||
		Boolean(server?.billing?.flex)
	);
}

/**
 * Whether a server is outside billing: complimentary (an operator's free
 * server) or adopted. Every complimentary billing exemption uses this.
 */
export function outsideBilling(
	server: { adopted?: unknown; complimentary?: unknown } | null | undefined
): boolean {
	return Boolean(server?.complimentary) || isAdopted(server);
}

/** "adopted" or "trial" for a server that may never change owner, or null. */
export function adoptedOrTrial(server: {
	adopted?: unknown;
	trial?: { active?: boolean } | null;
}): "adopted" | "trial" | null {
	if (isAdopted(server)) {
		return "adopted";
	}
	return server.trial?.active ? "trial" : null;
}

/**
 * 409 for a settings change that cannot apply to an adopted server (#94):
 * its game reads its own config files and system service, so startup
 * variables would only restart the game for nothing, and it never sleeps.
 */
export function assertAdoptedUpdate(
	server: { adopted?: unknown } | null | undefined,
	input: {
		autoHibernate?: { enabled?: boolean } | null;
		autoWake?: { enabled?: boolean } | null;
		variables?: Record<string, unknown> | null;
	}
): void {
	if (!isAdopted(server)) {
		return;
	}
	if (input.variables && Object.keys(input.variables).length > 0) {
		throw adoptedRefusal(
			"change startup variables: edit the game's config files instead"
		);
	}
	if (input.autoHibernate?.enabled || input.autoWake?.enabled) {
		throw adoptedRefusal("sleep or wake on connect");
	}
}
