import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerHost } from "@alchemy/db/models/game-server-host";
import type { FetchLike } from "@alchemy/infra/hetzner-api";

import type { PaidHetznerConfig } from "../config-paid-hosts";
import { createHetznerReader } from "../lib/hetzner-api";
import { createLogger } from "../lib/logger";
import { HetznerNodes } from "../nodes/hetzner-nodes";
import { HetznerGameDriver } from "../provisioner/drivers/hetzner-game";
import {
	type PaidHostDrivers,
	PaidHostRoutedDriver,
} from "../provisioner/drivers/paid-host-router";
import type { ProvisionDriver } from "../provisioner/drivers/types";
import type { AgentBundleSource } from "./agent-bundle-host";
import { HetznerCloudStock, PaidHostPlacer } from "./paid-host-placement";

const log = createLogger("paid-hosts");

/** Paid hosts of this API (issue #115); `placer` null: off. */
export interface PaidHosts {
	hetznerCloud: HetznerNodes | null;
	placer: PaidHostPlacer | null;
}

/** What the paid hosts read of the config. */
export interface PaidHostsConfig {
	adminServers: { agentApiUrl: string | null };
	paidHetzner?: PaidHetznerConfig | null;
}

/** Test seams: the Hetzner API faked at HTTP. */
export interface PaidHostsTestOptions {
	baseUrl?: string;
	fetch?: FetchLike;
	sleep?: (ms: number) => Promise<void>;
}

const OFF: PaidHosts = { hetznerCloud: null, placer: null };

/**
 * The paid hosts configured: Hetzner Cloud with `PAID_HETZNER_TOKEN`, and
 * an HTTPS URL the agents of its servers reach (the one complimentary
 * servers use). Without either it is off, and every paid server runs on
 * the platform's own cloud exactly as before.
 */
export function paidHostsFor(
	config: PaidHostsConfig,
	test: PaidHostsTestOptions = {}
): PaidHosts {
	const hetzner = config.paidHetzner ?? null;
	if (!hetzner) {
		return OFF;
	}
	if (!config.adminServers.agentApiUrl) {
		log.warn(
			"PAID_HETZNER_TOKEN is set but no HTTPS agent URL (ADMIN_SERVERS_AGENT_API_URL / PUBLIC_API_URL): paid hosts are off"
		);
		return OFF;
	}
	const { sleep, ...http } = test;
	const client = { token: hetzner.token, ...http };
	const stock = new HetznerCloudStock({
		locations: hetzner.locations,
		reader: createHetznerReader({
			...client,
			fetch: http.fetch as typeof fetch | undefined,
		}),
	});
	return {
		hetznerCloud: new HetznerNodes({ client, ...(sleep ? { sleep } : {}) }),
		placer: new PaidHostPlacer([stock]),
	};
}

/** `BillingService`'s `placeHost`: null when paid hosts are off. */
export const placeHostFor =
	(hosts: PaidHosts) =>
	(server: GameServerDoc): Promise<GameServerHost | null> =>
		hosts.placer?.placePaid(server) ?? Promise.resolve(null);

/**
 * The platform's driver with paid servers routed to their host's driver;
 * the platform's driver itself when paid hosts are off.
 */
export function withPaidHosts(
	platform: ProvisionDriver,
	hosts: PaidHosts | undefined,
	config: PaidHostsConfig & { sshKeys: string | null; startsPaused: boolean },
	admin: { agentApiUrl: string; bundle: AgentBundleSource } | null
): ProvisionDriver {
	const drivers: PaidHostDrivers = {};
	if (!hosts?.placer) {
		return platform;
	}
	if (hosts.hetznerCloud && config.paidHetzner && admin) {
		drivers["hetzner-cloud"] = new HetznerGameDriver({
			bundle: admin.bundle,
			cloud: hosts.hetznerCloud,
			controlPlaneUrl: admin.agentApiUrl,
			image: config.paidHetzner.image,
			sshKeys: config.sshKeys,
			startsPaused: config.startsPaused,
		});
	}
	return new PaidHostRoutedDriver(platform, drivers, hosts.placer);
}
