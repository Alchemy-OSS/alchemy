import { rm } from "node:fs/promises";
import { join } from "node:path";

import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "./types";

export interface NoneDriverOptions {
	/** Data root a `local` driver used before (LOCAL_DATA_ROOT). */
	dataRoot: string;
}

/** Whether a cloud driver recorded a machine, disk, address or firewall. */
const hasCloudResources = ({ hetzner }: DriverServer): boolean =>
	Boolean(
		hetzner?.serverId ||
			hetzner?.volumeId ||
			hetzner?.floatingIpId ||
			hetzner?.firewallId
	);

/**
 * `PROVISIONER_DRIVER=none`: a production API without a cloud for customer
 * servers (#96). It creates nothing, starts nothing and spawns no process.
 *
 * It boots only with `SERVER_STARTS_PAUSED=1` (`assertNoneDriver`), so the
 * routes, the tunnel and the queue already refuse or hold every start; the
 * error here is the last net. Complimentary servers have their own drivers
 * (`AdminRoutedDriver`) and adopted servers have no jobs, so both keep
 * working. A server the `local` driver ran before can still be hibernated
 * and deleted: its process ended with the API that ran it, only its files
 * are left. A server with cloud resources fails instead, so no machine is
 * forgotten while it still costs money.
 */
export class NoneDriver implements ProvisionDriver {
	readonly name = "none" as const;
	readonly networkJobsRedeployAgent = false;
	private readonly options: NoneDriverOptions;

	constructor(options: NoneDriverOptions) {
		this.options = options;
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const { action, scope, server } = ctx;
		if (action !== "destroy" && action !== "hibernate" && scope !== "network") {
			throw new Error(
				"This API has no cloud for customer servers (PROVISIONER_DRIVER=none): nothing was started"
			);
		}
		if (hasCloudResources(server)) {
			throw new Error(
				`This API has no cloud for customer servers (PROVISIONER_DRIVER=none), but this server has cloud resources: the ${action} job needs the driver that created them`
			);
		}
		if (scope === "network") {
			ctx.log("No provisioner driver: no firewall or DNS to reconcile.");
			return {};
		}
		if (action === "destroy") {
			await rm(join(this.options.dataRoot, server.slug), {
				force: true,
				recursive: true,
			});
			ctx.log("No provisioner driver: removed the server's local files.");
			return { hostname: null, ipv4: null, ipv6: null };
		}
		ctx.log("No provisioner driver: no process or machine to stop.");
		return { hostname: null, ipv4: null, ipv6: null, wakerServerId: null };
	}
}
