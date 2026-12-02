import { LocationIdSchema } from "@alchemy/shared/plans";
import { type CloudProvider, providerOf } from "@alchemy/shared/providers";

import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "./types";

/** Provider of a stored location; unknown values stay with the Hetzner driver. */
function providerOfLocation(location: string | undefined): CloudProvider {
	const parsed = LocationIdSchema.safeParse(location);
	return parsed.success ? providerOf(parsed.data) : "hetzner";
}

/**
 * v8: runs each job with the driver of the server's location provider.
 * Hetzner locations go to the configured driver (Alchemy stacks, or the
 * local simulator); OVH locations go to the OVH driver, and fail with a
 * clear error while OVH is off. The router reports the Hetzner driver's
 * name, so the worker's Hetzner-only behaviour (429 backoff, capacity
 * fallback wakes) is unchanged.
 */
export class ProviderRouter implements ProvisionDriver {
	readonly name: ProvisionDriver["name"];
	readonly networkJobsRedeployAgent?: boolean;
	/** Re-attach local simulator processes (Hetzner locations only). */
	readonly recover?: ProvisionDriver["recover"];
	private readonly hetzner: ProvisionDriver;
	private readonly ovh: ProvisionDriver | null;

	constructor(drivers: {
		hetzner: ProvisionDriver;
		ovh: ProvisionDriver | null;
	}) {
		this.hetzner = drivers.hetzner;
		this.ovh = drivers.ovh;
		this.name = drivers.hetzner.name;
		this.networkJobsRedeployAgent = drivers.hetzner.networkJobsRedeployAgent;
		const recover = drivers.hetzner.recover?.bind(drivers.hetzner);
		if (recover) {
			this.recover = (servers, tokenFor) =>
				recover(
					servers.filter(
						(server) => providerOfLocation(server.location) === "hetzner"
					),
					tokenFor
				);
		}
	}

	/** The driver of a location, or null for an OVH location while OVH is off. */
	driverFor(location: string | undefined): ProvisionDriver | null {
		return providerOfLocation(location) === "ovh" ? this.ovh : this.hetzner;
	}

	readonly redeploysAgentFor = (
		server: Partial<Pick<DriverServer, "location">>
	): boolean => {
		const driver = this.driverFor(server.location);
		return (
			driver?.redeploysAgentFor?.(server) ??
			driver?.networkJobsRedeployAgent === true
		);
	};

	run(ctx: DriverContext): Promise<DriverResult> {
		const driver = this.driverFor(ctx.server.location);
		if (!driver) {
			return Promise.reject(
				new Error(
					`OVH is not configured on this control plane, so the server in ${ctx.server.location} cannot be ${ctx.action === "destroy" ? "deleted" : "changed"} yet`
				)
			);
		}
		return driver.run(ctx);
	}

	async shutdown(): Promise<void> {
		await Promise.all([this.hetzner.shutdown?.(), this.ovh?.shutdown?.()]);
	}
}
