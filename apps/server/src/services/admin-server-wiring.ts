import type { AppConfig } from "../config";
import { createHetznerReader } from "../lib/hetzner-api";
import type { AzureVms } from "../nodes/azure-vm";
import { HetznerNodes } from "../nodes/hetzner-nodes";
import type { AdminDrivers } from "../provisioner/drivers/admin-router";
import { AzureDriver } from "../provisioner/drivers/azure";
import { HetznerGameDriver } from "../provisioner/drivers/hetzner-game";
import { AdminServerCatalog } from "./admin-server-options";
import { AgentBundleHost } from "./agent-bundle-host";

/** What complimentary servers run on; null when no provider is configured. */
export interface AdminServerWiring {
	/** Agents dial and download from here (`ADMIN_SERVERS_AGENT_API_URL`). */
	agentApiUrl: string;
	/** The agent bundle their VMs download (`GET /agent-bundle/<sha256>.js`). */
	bundle: AgentBundleHost;
	/** Providers, regions and sizes an operator may pick. */
	catalog: AdminServerCatalog;
	hetznerCloud: HetznerNodes | null;
}

/**
 * The catalog and bundle host of complimentary servers: Azure when `AZURE_*`
 * is set, Hetzner when a token is (or a paid host's, #115); each needs an
 * HTTPS URL the VMs reach.
 */
export function adminServersFor(
	config: Pick<AppConfig, "adminServers" | "azure" | "paidHetzner" | "paidOvh">,
	azureVms: AzureVms | null
): AdminServerWiring | null {
	const { agentApiUrl, azureSizes, hetzner } = config.adminServers;
	const azure = config.azure && azureVms ? config.azure : null;
	// Paid hosts (#115, #116) need the agent bundle this API serves too.
	const paid = config.paidHetzner || config.paidOvh;
	if (!(agentApiUrl && (azure || hetzner || paid))) {
		return null;
	}
	return {
		agentApiUrl,
		bundle: new AgentBundleHost({ baseUrl: agentApiUrl }),
		catalog: new AdminServerCatalog({
			azure: azure ? { regions: azure.regions } : null,
			azureSizes,
			hetzner,
			hetznerReader: hetzner
				? createHetznerReader({ token: hetzner.token })
				: null,
		}),
		hetznerCloud: hetzner
			? new HetznerNodes({ client: { token: hetzner.token } })
			: null,
	};
}

/** The provision drivers of complimentary servers, per provider. */
export function adminDriversFor(
	config: Pick<
		AppConfig,
		"adminServers" | "agentBuildId" | "azure" | "sshKeys"
	>,
	wiring: AdminServerWiring | null,
	azureVms: AzureVms | null
): AdminDrivers {
	if (!wiring) {
		return {};
	}
	const drivers: AdminDrivers = {};
	if (config.azure && azureVms) {
		drivers.azure = new AzureDriver({
			agentBuildId: () => config.agentBuildId,
			azure: config.azure,
			bundle: wiring.bundle,
			controlPlaneUrl: wiring.agentApiUrl,
			sshKeys: config.sshKeys,
			// Never paused: complimentary servers (`startsSwitchFor`).
			startsPaused: false,
			vms: azureVms,
		});
	}
	const { hetzner } = config.adminServers;
	if (hetzner && wiring.hetznerCloud) {
		drivers.hetzner = new HetznerGameDriver({
			bundle: wiring.bundle,
			cloud: wiring.hetznerCloud,
			controlPlaneUrl: wiring.agentApiUrl,
			image: hetzner.image,
			sshKeys: config.sshKeys,
			startsPaused: false,
		});
	}
	return drivers;
}
