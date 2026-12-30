import { isAdopted } from "@alchemy/db/adopted";
import type { AdminServerProvider } from "@alchemy/shared/admin-servers";

import { ADOPTED_JOB_REASON } from "../../lib/adopted";
import { realVmRefusal } from "../../lib/game-rules";
import { keepsVmDown } from "./alchemy";
import { PaidHostRoutedDriver } from "./paid-host-router";
import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "./types";

/** The drivers of complimentary servers, by provider (absent: not configured). */
export type AdminDrivers = Partial<
	Record<AdminServerProvider, ProvisionDriver>
>;

const providerOf = (
	server: Pick<DriverServer, "complimentary">
): AdminServerProvider | null => server.complimentary?.provider ?? null;

/**
 * Servers the platform's driver never touches: complimentary ones (their
 * own cloud) and adopted ones (a machine Alchemy did not create).
 */
export const offPlatform = (
	server: Pick<DriverServer, "adopted" | "complimentary">
): boolean => Boolean(providerOf(server)) || isAdopted(server);

/**
 * The provisioner's driver with complimentary servers routed to their own
 * cloud (`POST /api/admin/servers`): an Azure server to the Azure driver on
 * the credit subscription, a Hetzner one to the Hetzner game driver. Every
 * other server goes to `PROVISIONER_DRIVER` exactly as before; the worker
 * sees that driver's name, so its Hetzner backoff and the rest follow the
 * platform's driver only.
 */
export class AdminRoutedDriver implements ProvisionDriver {
	readonly halt?: (server: DriverServer) => Promise<void>;
	readonly name: ProvisionDriver["name"];
	readonly networkJobsRedeployAgent?: boolean;
	readonly recover?: ProvisionDriver["recover"];
	readonly shutdown?: () => Promise<void>;
	/** `PROVISIONER_DRIVER`'s driver. */
	readonly platform: ProvisionDriver;
	private readonly admin: AdminDrivers;

	constructor(platform: ProvisionDriver, admin: AdminDrivers) {
		this.platform = platform;
		this.admin = admin;
		this.name = platform.name;
		if (platform.networkJobsRedeployAgent !== undefined) {
			this.networkJobsRedeployAgent = platform.networkJobsRedeployAgent;
		}
		const { halt, recover, shutdown } = platform;
		if (halt) {
			this.halt = (server) =>
				offPlatform(server) ? Promise.resolve() : halt.call(platform, server);
		}
		if (recover) {
			// Complimentary servers run on their own VMs, adopted ones on
			// machines Alchemy did not create: nothing to re-attach.
			this.recover = (servers, tokenFor) =>
				recover.call(
					platform,
					servers.filter((server) => !offPlatform(server)),
					tokenFor
				);
		}
		if (shutdown) {
			this.shutdown = () => shutdown.call(platform);
		}
	}

	/** Complimentary and adopted servers have their own machine. */
	ownsProcess(server: DriverServer): boolean {
		return (
			!offPlatform(server) && (this.platform.ownsProcess?.(server) ?? true)
		);
	}

	/** The driver of a server: its provider's for a complimentary one. */
	driverFor(server: Pick<DriverServer, "complimentary">): ProvisionDriver {
		const provider = providerOf(server);
		if (!provider) {
			return this.platform;
		}
		const driver = this.admin[provider];
		if (!driver) {
			throw new Error(
				`This API has no ${provider} configuration for complimentary servers`
			);
		}
		return driver;
	}

	/** A complimentary server's driver; null for platform servers and unset providers. */
	adminDriverFor(
		server: Pick<DriverServer, "complimentary">
	): ProvisionDriver | null {
		const provider = providerOf(server);
		return provider ? (this.admin[provider] ?? null) : null;
	}

	/** Asks the server's own cloud; null when it is not configured (or adopted). */
	async machineExists(server: DriverServer): Promise<boolean | null> {
		if (isAdopted(server)) {
			return null;
		}
		const driver = providerOf(server)
			? this.adminDriverFor(server)
			: this.platform;
		return (await driver?.machineExists?.(server)) ?? null;
	}

	/**
	 * An unconfigured provider rejects (fails the job), never throws. So
	 * does a game that may not start on the driver's VMs
	 * ({@link refuseOnRealVm}).
	 */
	async run(ctx: DriverContext): Promise<DriverResult> {
		// The queue never runs a job of an adopted server; this is the last net.
		if (isAdopted(ctx.server)) {
			throw new Error(ADOPTED_JOB_REASON);
		}
		const driver = this.driverFor(ctx.server);
		refuseOnRealVm(ctx, driver.name);
		return await driver.run(ctx);
	}
}

/**
 * Throws before a job that would leave a VM running a game that must not
 * run on real VMs (`realVmRefusal`: off the passed list, or a placeholder
 * image). A destroy and a hibernate stay possible, so such a server can
 * always be put away.
 */
export function refuseOnRealVm(
	ctx: Pick<DriverContext, "action" | "scope" | "server">,
	driver: string
): void {
	if (ctx.action === "destroy" || keepsVmDown(ctx)) {
		return;
	}
	const refusal = realVmRefusal(ctx.server.gameId, driver);
	if (refusal) {
		throw new Error(refusal);
	}
}

/**
 * Whether a network job of this server re-applies its agent (and so takes a
 * new token): the complimentary drivers and the paid hosts' drivers
 * (issue #115) never do, whatever the platform's.
 */
export function serverDriverTraits(
	driver: ProvisionDriver,
	server: Pick<DriverServer, "complimentary" | "host">
): Pick<ProvisionDriver, "networkJobsRedeployAgent"> {
	if (driver instanceof AdminRoutedDriver && providerOf(server)) {
		return driver.adminDriverFor(server) ?? { networkJobsRedeployAgent: false };
	}
	const platform =
		driver instanceof AdminRoutedDriver ? driver.platform : driver;
	return platform instanceof PaidHostRoutedDriver
		? platform.traitsFor(server)
		: driver;
}
