import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { GameServerHost } from "@alchemy/db/models/game-server-host";
import type { FetchLike } from "@alchemy/infra/hetzner-api";

import type { SshRunner } from "@alchemy/infra/ssh-run";

import { OVH_API_URLS } from "../config-ovh";
import type { PaidHetznerConfig, PaidOvhConfig } from "../config-paid-hosts";
import { FlexDnsDriver, type FlexDnsOptions } from "../flex/driver";
import { createHetznerReader } from "../lib/hetzner-api";
import { createLogger, errorMessage } from "../lib/logger";
import { HetznerNodes } from "../nodes/hetzner-nodes";
import type { OvhFetch } from "../nodes/ovh-api";
import type { OvhClock } from "../nodes/ovh-nodes";
import { OvhVpsApi } from "../nodes/ovh-vps-api";
import { HetznerGameDriver } from "../provisioner/drivers/hetzner-game";
import { OvhVpsDriver } from "../provisioner/drivers/ovh-vps";
import {
	type PaidHostDrivers,
	PaidHostRoutedDriver,
} from "../provisioner/drivers/paid-host-router";
import type { ProvisionDriver } from "../provisioner/drivers/types";
import type { AgentBundleSource } from "./agent-bundle-host";
import {
	HetznerCloudStock,
	PaidHostPlacer,
	type PaidHostStock,
} from "./paid-host-placement";
import { OvhVpsPaidStock } from "./paid-ovh-stock";

const log = createLogger("paid-hosts");

/** The OVH VPS account of paid servers (#116), with its test seams. */
export interface PaidOvhHost extends OvhVpsTestOptions {
	api: OvhVpsApi;
}

/** Paid hosts of this API (issues #115, #116); `placer` null: off. */
export interface PaidHosts {
	hetznerCloud: HetznerNodes | null;
	ovhVps?: PaidOvhHost | null;
	placer: PaidHostPlacer | null;
}

/** What the paid hosts read of the config. */
export interface PaidHostsConfig {
	adminServers: { agentApiUrl: string | null };
	paidHetzner?: PaidHetznerConfig | null;
	paidOvh?: PaidOvhConfig | null;
}

/** Test seams of the OVH VPS host: its API faked at HTTP, SSH and time. */
export interface OvhVpsTestOptions {
	clock?: OvhClock;
	deliveryTimeoutMs?: number;
	ssh?: SshRunner;
}

/** Test seams: the Hetzner and OVH APIs faked at HTTP. */
export interface PaidHostsTestOptions {
	baseUrl?: string;
	fetch?: FetchLike;
	ovh?: OvhVpsTestOptions & {
		baseUrl?: string;
		fetch?: OvhFetch;
		now?: () => number;
	};
	sleep?: (ms: number) => Promise<void>;
}

const OFF: PaidHosts = { hetznerCloud: null, ovhVps: null, placer: null };

/**
 * The paid hosts configured: Hetzner Cloud with `PAID_HETZNER_TOKEN`, OVH
 * VPS with `PAID_OVH_*` (Hetzner first where both sell), and an HTTPS URL
 * the agents of their servers reach (the one complimentary servers use).
 * Without them it is off, and every paid server runs on the platform's
 * own cloud exactly as before.
 */
export function paidHostsFor(
	config: PaidHostsConfig,
	test: PaidHostsTestOptions = {}
): PaidHosts {
	const hetzner = config.paidHetzner ?? null;
	const ovh = config.paidOvh ?? null;
	if (!(hetzner || ovh)) {
		return OFF;
	}
	if (!config.adminServers.agentApiUrl) {
		log.warn(
			"Paid hosts (PAID_HETZNER_* / PAID_OVH_*) are set but no HTTPS agent URL (ADMIN_SERVERS_AGENT_API_URL / PUBLIC_API_URL): paid hosts are off"
		);
		return OFF;
	}
	const { ovh: ovhTest, sleep, ...http } = test;
	const stocks: PaidHostStock[] = [];
	let hetznerCloud: HetznerNodes | null = null;
	if (hetzner) {
		const client = { token: hetzner.token, ...http };
		stocks.push(
			new HetznerCloudStock({
				locations: hetzner.locations,
				reader: createHetznerReader({
					...client,
					fetch: http.fetch as typeof fetch | undefined,
				}),
			})
		);
		hetznerCloud = new HetznerNodes({ client, ...(sleep ? { sleep } : {}) });
	}
	const ovhVps = ovh ? paidOvhHost(ovh, ovhTest) : null;
	if (ovh && ovhVps) {
		stocks.push(
			new OvhVpsPaidStock({
				api: ovhVps.api,
				datacenters: ovh.datacenters,
				...(ovhTest?.now ? { now: ovhTest.now } : {}),
				subsidiary: ovh.subsidiary,
			})
		);
	}
	return { hetznerCloud, ovhVps, placer: new PaidHostPlacer(stocks) };
}

function paidOvhHost(
	ovh: PaidOvhConfig,
	test: PaidHostsTestOptions["ovh"] = {}
): PaidOvhHost {
	const { baseUrl, fetch, now, ...seams } = test;
	return {
		...seams,
		api: new OvhVpsApi({
			applicationKey: ovh.applicationKey,
			applicationSecret: ovh.applicationSecret,
			baseUrl: baseUrl ?? OVH_API_URLS[ovh.endpoint],
			consumerKey: ovh.consumerKey,
			...(fetch ? { fetch } : {}),
			...(now ? { now } : {}),
		}),
	};
}

/** `BillingService`'s `placeHost`: null when paid hosts are off. */
export const placeHostFor =
	(hosts: PaidHosts) =>
	(server: GameServerDoc): Promise<GameServerHost | null> =>
		hosts.placer?.placePaid(server) ?? Promise.resolve(null);

/**
 * `BillingService`'s `hostRenews` (#116): a paid OVH VPS renews with its
 * subscription; canceled at period end, it ends with its paid month.
 */
export const hostRenewsFor =
	(hosts: PaidHosts) =>
	async (
		server: Pick<GameServerDoc, "_id" | "host">,
		renews: boolean
	): Promise<void> => {
		const host = server.host ?? null;
		const serviceName =
			host?.provider === "ovh-vps" ? host.ovhVps?.serviceName : null;
		if (!(hosts.ovhVps && serviceName)) {
			return;
		}
		await hosts.ovhVps.api
			.setDeleteAtExpiration(serviceName, !renews)
			.catch((error: unknown) =>
				log.warn("OVH VPS renewal change failed", {
					error: errorMessage(error),
					serverId: server._id.toString(),
				})
			);
	};

/**
 * The platform's driver with paid servers routed to their host's driver;
 * the platform's driver itself when paid hosts are off.
 */
export function withPaidHosts(
	platform: ProvisionDriver,
	hosts: PaidHosts | undefined,
	config: PaidHostsConfig & { sshKeys: string | null; startsPaused: boolean },
	admin: { agentApiUrl: string; bundle: AgentBundleSource } | null,
	flexDns: FlexDnsOptions | null = null
): ProvisionDriver {
	const drivers: PaidHostDrivers = {};
	if (!hosts?.placer) {
		return platform;
	}
	if (hosts.hetznerCloud && config.paidHetzner && admin) {
		const hetzner = new HetznerGameDriver({
			bundle: admin.bundle,
			cloud: hosts.hetznerCloud,
			controlPlaneUrl: admin.agentApiUrl,
			image: config.paidHetzner.image,
			sshKeys: config.sshKeys,
			startsPaused: config.startsPaused,
		});
		// Flex servers (#117) get DNS names, pointed at the waker asleep (#49).
		drivers["hetzner-cloud"] = flexDns
			? new FlexDnsDriver(hetzner, flexDns)
			: hetzner;
	}
	if (hosts.ovhVps && config.paidOvh && admin) {
		const { api, ...seams } = hosts.ovhVps;
		drivers["ovh-vps"] = new OvhVpsDriver({
			...seams,
			api,
			bundle: admin.bundle,
			config: config.paidOvh,
			controlPlaneUrl: admin.agentApiUrl,
			sshKeys: config.sshKeys,
			startsPaused: config.startsPaused,
		});
	}
	return new PaidHostRoutedDriver(platform, drivers, hosts.placer);
}
