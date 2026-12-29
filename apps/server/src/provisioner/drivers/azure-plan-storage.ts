import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import { azureServerDiskGb } from "@alchemy/shared/azure-sizes";
import { planStorageDiskGb } from "@alchemy/shared/plan-storage";
import type { Plan } from "@alchemy/shared/plans";

import type { NodeSpec } from "../../nodes/node-spec";
import type { DriverContext, DriverServer } from "./types";

/**
 * Extra storage of a monthly plan on Azure (issue #82): the paid GB are
 * part of the OS disk's floor, so every deploy, redeploy and wake adds what
 * is still missing. Growing is safe to repeat (a disk that is large enough
 * is left alone), so a resize that failed is made good by the next start.
 */

/** GiB of a customer server's OS disk: plan, usage add-on and paid extra. */
export function customerDiskGb(plan: Plan, server: DriverServer): number {
	return azureServerDiskGb(
		plan.volumeGb +
			(server.extraStorageGb ?? 0) +
			planStorageDiskGb(server.planStorage)
	);
}

/**
 * Record the extra GB the disk has now. From then on they count as in use:
 * a disk never shrinks, so the server runs only while they are paid.
 */
export async function recordPlanStorageDisk(
	ctx: Pick<DriverContext, "server" | "updateServer">,
	spec: Pick<NodeSpec, "diskGb">
): Promise<void> {
	const { complimentary, planStorage } = ctx.server;
	const diskGb = planStorageDiskGb(planStorage);
	if (
		complimentary ||
		spec.diskGb === undefined ||
		diskGb <= (planStorage?.diskGb ?? 0)
	) {
		return;
	}
	// One field by its path: a payment may change the others meanwhile.
	await ctx.updateServer({
		"planStorage.diskGb": diskGb,
	} as Partial<GameServerFields>);
}
