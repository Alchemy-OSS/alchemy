import type { GameServerHetzner } from "@alchemy/db/models/game-server.model";
import { splitList } from "@alchemy/infra/boot-shell";
import { stageForSlug } from "@alchemy/infra/commands";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";
import { EVERYONE_IPV4, type OvhInboundRule } from "@alchemy/infra/ovh-inbound";
import {
	OVH_NODE_STATE_DIR,
	ovhNodeUserData,
} from "@alchemy/infra/ovh-node-boot";
import { GAMES, type GameId } from "@alchemy/shared/games";
import type { NodePort } from "@alchemy/shared/nodes";
import { ovhFlavorsFor } from "@alchemy/shared/ovh";
import { withArticle } from "@alchemy/shared/words";

import type { OvhConfig } from "../../config-ovh";
import {
	assertStartsAllowed,
	type StartsSwitch,
} from "../../lib/starts-paused";
import { gameServerNodeSpec } from "../../nodes/node-spec";
import type { OvhVolume } from "../../nodes/ovh-api";
import {
	type OvhNodes,
	type OvhVmNames,
	ovhVmNames,
	publicAddresses,
} from "../../nodes/ovh-nodes";
import { ProviderRefusal } from "../../nodes/provider-refusal";
import { startsGame } from "../lifecycle";
import { keepsVmDown, volumeFloorFor } from "./alchemy";
import type { GameDnsTarget, OvhGameDns } from "./ovh-game-dns";
import {
	type DriverContext,
	type DriverResult,
	hibernatedForStack,
	type ProvisionDriver,
} from "./types";

/** How long a start waits for the agent's hello (boot, cloud-init, Docker). */
export const OVH_AGENT_CONNECT_TIMEOUT_MS = 15 * 60_000;
/** Smallest data volume (the Hetzner stack has the same 10 GB floor). */
const MIN_VOLUME_GB = 10;

export interface OvhDriverOptions extends StartsSwitch {
	agentConnectTimeoutMs?: number;
	cloud: OvhNodes;
	/** The agents' control plane URL (`PUBLIC_API_URL`). */
	controlPlaneUrl: string;
	/** Game DNS records; null without `GS_DNS_ZONE` and `HCLOUD_TOKEN`. */
	dns: OvhGameDns | null;
	ovh: OvhConfig;
	/** Operator break-glass keys (GS_SSH_KEYS, comma separated). */
	sshKeys: string | null;
}

interface Place {
	names: OvhVmNames;
	region: string;
}

/**
 * The inbound rules of a game VM: the game's public ports, its extra ports
 * and SFTP (`gameServerNodeSpec`, the rules of its Hetzner Firewall), open
 * to players on IPv4 and IPv6 as the Hetzner game Firewall opens them.
 * No SSH and no ICMP echo.
 */
export const ovhGameInboundRules = (
	ports: readonly NodePort[]
): OvhInboundRule[] =>
	ports.map((port) => ({
		ipv6Everyone: true,
		port: port.port,
		protocol: port.protocol,
		sources: [EVERYONE_IPV4],
	}));

/** The server's OVH ids in its `hetzner` fields (the provider-neutral slots). */
const providerIds = (
	instanceId: string | null,
	volume: OvhVolume | null
): GameServerHetzner => ({
	firewallId: null,
	floatingIpId: null,
	hostKeyFingerprint: null,
	serverId: instanceId,
	volumeGb: volume?.size ?? null,
	volumeId: volume?.id ?? null,
});

const throwIfAborted = (ctx: Pick<DriverContext, "signal">): void => {
	if (ctx.signal.aborted) {
		throw new Error("ovh job was aborted");
	}
};

/**
 * `PROVISIONER_DRIVER=ovh`: game servers on OVHcloud Public Cloud
 * instances (hourly billed) in `OVH_REGION`. A start (deploy, wake, full
 * redeploy) creates a new VM on the plan's flavor (`@alchemy/shared/ovh`,
 * with a fallback when it is out of stock) with the server's block storage
 * volume attached, the agent's env and this job's token in its user data,
 * and an inbound filter for the game's ports; a VM left from an earlier
 * job is replaced (its token is dead). A hibernate deletes the VM (OVH
 * bills a VM that is shut off) and keeps the volume, grown to the plan's
 * floor; a destroy deletes the VM and the volume. With `GS_DNS_ZONE` and
 * `HCLOUD_TOKEN` the server's records follow its VM (a new address on
 * every start). A network job of a running server updates its records;
 * new ports reach the VM's filter at its next start (OVH has no network
 * firewall to update in place).
 *
 * A server whose volume existed and is gone (removed outside Alchemy) is
 * never given a blank one by a wake or a redeploy: the job is refused with
 * `resource_gone`.
 */
export class OvhDriver implements ProvisionDriver {
	readonly name = "ovh" as const;
	readonly networkJobsRedeployAgent = false;
	private readonly options: OvhDriverOptions;

	constructor(options: OvhDriverOptions) {
		this.options = options;
	}

	run(ctx: DriverContext): Promise<DriverResult> {
		const place: Place = {
			names: ovhVmNames(stageForSlug(ctx.server.slug)),
			region: this.options.ovh.region,
		};
		const scope = ctx.scope ?? null;
		if (ctx.action === "destroy") {
			return this.destroy(ctx, place);
		}
		if (scope === "network") {
			return this.network(ctx, place);
		}
		if (keepsVmDown(ctx)) {
			return this.sleep(ctx, place);
		}
		// The queue holds start jobs while starts are paused; this is the last guard.
		if (startsGame({ action: ctx.action, scope })) {
			assertStartsAllowed(this.options);
		}
		return this.up(ctx, place);
	}

	/** deploy, wake and full redeploy: a new VM with the volume attached. */
	private async up(ctx: DriverContext, place: Place): Promise<DriverResult> {
		const { cloud, ovh } = this.options;
		const { server } = ctx;
		const existing = await cloud.findInstance(
			place.region,
			place.names.instance,
			server.hetzner?.serverId
		);
		if (existing) {
			ctx.log(
				`OVH: replacing VM ${existing.id} (a full job installs a new agent)...`
			);
			const attached = await cloud.findVolume(
				place.region,
				place.names.volume,
				server.hetzner?.volumeId
			);
			await cloud.removeInstance(existing, attached?.id ?? null, ctx.signal);
		}
		const volume = await this.ensureVolume(ctx, place);
		const choice = await cloud.pickFlavor(
			place.region,
			ovhFlavorsFor(server.planId)
		);
		if (choice.fallback) {
			ctx.log(
				`OVH: the plan's flavor is out of stock in ${place.region}; using ${choice.flavor.name}`
			);
		}
		const image = await cloud.findImage(place.region, ovh.image);
		await cloud.assertQuota(place.region, {
			cores: choice.flavor.vcpus,
			instances: 1,
			volumeGb: 0,
			volumes: 0,
		});
		const spec = gameServerNodeSpec(server, choice.flavor.name);
		throwIfAborted(ctx);
		ctx.log(
			`OVH: creating a ${choice.flavor.name} VM in ${place.region} with ${spec.ports.length} open ports...`
		);
		const instance = await cloud.createInstance(
			{
				flavorId: choice.flavor.id,
				imageId: image.id,
				name: place.names.instance,
				region: place.region,
				userData: this.userData(ctx, spec.ports, volume.id),
			},
			volume.id,
			{
				// Stored first: a failed job finds and replaces this VM.
				created: (created) =>
					ctx.updateServer({ hetzner: providerIds(created.id, volume) }),
				signal: ctx.signal,
			}
		);
		const { ipv4, ipv6 } = publicAddresses(instance);
		if (!ipv4) {
			throw new Error(`OVH VM ${instance.id} has no public IPv4 address`);
		}
		const hostname =
			(await this.options.dns?.apply(this.dnsTarget(ctx), { ipv4, ipv6 })) ??
			null;
		const hetzner = providerIds(instance.id, volume);
		await ctx.updateServer({
			hetzner,
			ipv4,
			ipv6,
			...(hostname ? { hostname } : {}),
		});
		await this.awaitAgent(ctx);
		return { hetzner, ...(hostname ? { hostname } : {}), ipv4, ipv6 };
	}

	private userData(
		ctx: DriverContext,
		ports: readonly NodePort[],
		volumeId: string
	): string {
		const { controlPlaneUrl, ovh, sshKeys } = this.options;
		return ovhNodeUserData({
			agentBundleSha256: ovh.agentBundleSha256,
			agentBundleUrl: ovh.agentBundleUrl,
			agentEnv: nodeAgentEnv({
				controlPlaneUrl,
				nodeId: ctx.server._id.toString(),
				stateDir: OVH_NODE_STATE_DIR,
				token: ctx.agentToken,
			}),
			authorizedKeys: splitList(sshKeys ?? undefined),
			inbound: ovhGameInboundRules(ports),
			volumeId,
		});
	}

	/** hibernate: delete the VM, keep (and grow) the volume, drop the records. */
	private async sleep(ctx: DriverContext, place: Place): Promise<DriverResult> {
		const { cloud } = this.options;
		const { server } = ctx;
		const found = await cloud.findVolume(
			place.region,
			place.names.volume,
			server.hetzner?.volumeId
		);
		const instance = await cloud.findInstance(
			place.region,
			place.names.instance,
			server.hetzner?.serverId
		);
		if (instance) {
			ctx.log(`OVH: deleting VM ${instance.id} (the data volume stays)...`);
			await cloud.removeInstance(instance, found?.id ?? null, ctx.signal);
		}
		await this.options.dns?.remove({ serverId: server._id.toString() });
		const volume = found ? await this.grow(ctx, found) : null;
		return {
			hetzner: {
				...providerIds(null, volume),
				volumeGb: volume?.size ?? server.hetzner?.volumeGb ?? null,
			},
			wakerServerId: null,
		};
	}

	/** redeploy with scope "network": the records of a running server; the VM stays. */
	private async network(
		ctx: DriverContext,
		place: Place
	): Promise<DriverResult> {
		const { cloud, dns } = this.options;
		const { server } = ctx;
		if (hibernatedForStack(server)) {
			// Asleep: no VM and no records; the next wake applies everything.
			return {};
		}
		const instance = await cloud.findInstance(
			place.region,
			place.names.instance,
			server.hetzner?.serverId
		);
		if (!instance) {
			ctx.log(
				"OVH: no VM yet; its ports and records apply when it is created."
			);
			return {};
		}
		ctx.log(
			"OVH: the VM filters its own inbound traffic; changed ports apply at its next start."
		);
		const { ipv4, ipv6 } = publicAddresses(instance);
		if (!(dns && ipv4)) {
			return {};
		}
		return { hostname: await dns.apply(this.dnsTarget(ctx), { ipv4, ipv6 }) };
	}

	/** destroy: the VM, the records and the volume. */
	private async destroy(
		ctx: DriverContext,
		place: Place
	): Promise<DriverResult> {
		const { cloud } = this.options;
		const { server } = ctx;
		const volume = await cloud.findVolume(
			place.region,
			place.names.volume,
			server.hetzner?.volumeId
		);
		const instance = await cloud.findInstance(
			place.region,
			place.names.instance,
			server.hetzner?.serverId
		);
		ctx.log("OVH: deleting the VM, its data volume and its DNS records...");
		if (instance) {
			await cloud.removeInstance(instance, volume?.id ?? null, ctx.signal);
		}
		await this.options.dns?.remove({ serverId: server._id.toString() });
		if (volume) {
			await cloud.deleteVolume(volume.id, ctx.signal);
		}
		return {
			hetzner: providerIds(null, null),
			hostname: null,
			ipv4: null,
			ipv6: null,
			wakerServerId: null,
		};
	}

	/**
	 * The server's volume, grown to the plan's floor while detached. Only a
	 * deploy creates one: a server whose volume is gone is refused.
	 */
	private async ensureVolume(
		ctx: DriverContext,
		place: Place
	): Promise<OvhVolume> {
		const { cloud } = this.options;
		const { server } = ctx;
		const found = await cloud.findVolume(
			place.region,
			place.names.volume,
			server.hetzner?.volumeId
		);
		if (found) {
			return this.grow(ctx, found);
		}
		if (ctx.action !== "deploy" && server.hetzner?.volumeId) {
			throw new ProviderRefusal(
				"resource_gone",
				`The data volume ${place.names.volume} no longer exists in OVH: it was removed outside Alchemy. No blank volume is created in its place; delete the server to clean up`
			);
		}
		const sizeGb = Math.max(volumeFloorFor(ctx), MIN_VOLUME_GB);
		ctx.log(
			`OVH: creating ${withArticle(sizeGb)} GB data volume in ${place.region}...`
		);
		const created = await cloud.createVolume(
			{
				description: `Game data of ${server.slug}`,
				name: place.names.volume,
				region: place.region,
				sizeGb,
			},
			ctx.signal
		);
		await ctx.updateServer({ hetzner: providerIds(null, created) });
		return created;
	}

	/** Grows a detached volume to the plan's floor (plan change); never shrinks. */
	private async grow(
		ctx: DriverContext,
		volume: OvhVolume
	): Promise<OvhVolume> {
		const floor = Math.max(volumeFloorFor(ctx), MIN_VOLUME_GB);
		if (volume.size >= floor) {
			return volume;
		}
		ctx.log(
			volume.attachedTo.length > 0
				? `OVH: the data volume grows to ${floor} GB at its next detach`
				: `OVH: growing the data volume from ${volume.size} to ${floor} GB...`
		);
		return await this.options.cloud.growDetached(volume, floor, ctx.signal);
	}

	private dnsTarget(ctx: DriverContext): GameDnsTarget {
		const { server } = ctx;
		const game = GAMES[server.gameId as GameId];
		if (!game) {
			throw new Error(`Unknown game "${server.gameId}"`);
		}
		return {
			game,
			label: server.subdomain ?? undefined,
			serverId: server._id.toString(),
			slug: server.slug,
		};
	}

	/** A VM whose agent never says hello fails the job. */
	private async awaitAgent(ctx: DriverContext): Promise<void> {
		const timeoutMs =
			this.options.agentConnectTimeoutMs ?? OVH_AGENT_CONNECT_TIMEOUT_MS;
		ctx.log(
			`Waiting for the agent to connect (up to ${Math.round(timeoutMs / 60_000)} min)...`
		);
		if (await ctx.waitForAgent(timeoutMs)) {
			ctx.log("Agent connected.");
			return;
		}
		throwIfAborted(ctx);
		throw new Error(
			"The OVH VM is up but its agent never connected (check its console log and PUBLIC_API_URL)"
		);
	}
}
