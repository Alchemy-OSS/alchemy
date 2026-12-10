import type { ServerStatus } from "@alchemy/shared/api";

/**
 * Money review #4: what an `error` server is billed at. `error` is the
 * status a job leaves after its last failed attempt, whatever it was doing
 * (deploy, wake, hibernate, plan change, destroy), so the status alone
 * does not say what exists at Hetzner. The provisioner records the
 * resources it created on the server (`hetzner.serverId` and `vmCreatedAt`
 * while a VM exists, `hetzner.volumeId` while the Volume exists), and the
 * meter bills what those say:
 *
 * - a VM exists: the running rate (the VM is billed by Hetzner per hour);
 * - only the Volume exists: the asleep rate;
 * - nothing exists: not billed.
 */

/** The billed meter state of a server (`running`, `hibernated`) or none. */
export type BilledUsageState = "running" | "hibernated";

/** What the error rule reads of a server. */
export interface ErrorServerResources {
	hetzner?: {
		serverId?: string | null;
		volumeId?: string | null;
	} | null;
	vmCreatedAt?: Date | null;
}

/** Statuses metered besides the running and asleep ones (money review #4). */
export const RESOURCE_BILLED_STATUSES: readonly ServerStatus[] = ["error"];

/** Fields the meter selects for {@link errorUsageState}. */
export const ERROR_STATE_SELECT = {
	"hetzner.serverId": 1,
	"hetzner.volumeId": 1,
	vmCreatedAt: 1,
} as const;

/** The billed state of an `error` server, from the resources it still has. */
export function errorUsageState(
	server: ErrorServerResources
): BilledUsageState | null {
	if (server.hetzner?.serverId || server.vmCreatedAt) {
		return "running";
	}
	if (server.hetzner?.volumeId) {
		return "hibernated";
	}
	return null;
}
