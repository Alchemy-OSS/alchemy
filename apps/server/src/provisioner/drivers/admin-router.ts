import type { AdminServerProvider } from "@alchemy/shared/admin-servers";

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
				providerOf(server) ? Promise.resolve() : halt.call(platform, server);
		}
		if (recover) {
			// Complimentary servers run on their own VMs; nothing to re-attach.
			this.recover = (servers, tokenFor) =>
				recover.call(
					platform,
					servers.filter((server) => !providerOf(server)),
					tokenFor
				);
		}
		if (shutdown) {
			this.shutdown = () => shutdown.call(platform);
		}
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

	/** An unconfigured provider rejects (fails the job), never throws. */
	async run(ctx: DriverContext): Promise<DriverResult> {
		return await this.driverFor(ctx.server).run(ctx);
	}
}

/**
 * Whether a network job of this server re-applies its agent (and so takes a
 * new token): the complimentary drivers never do, whatever the platform's.
 */
export function serverDriverTraits(
	driver: ProvisionDriver,
	server: Pick<DriverServer, "complimentary">
): Pick<ProvisionDriver, "networkJobsRedeployAgent"> {
	if (!(driver instanceof AdminRoutedDriver && providerOf(server))) {
		return driver;
	}
	return driver.adminDriverFor(server) ?? { networkJobsRedeployAgent: false };
}
