import type { GameServerHetzner } from "@alchemy/db/models/game-server.model";
import { splitList } from "@alchemy/infra/boot-shell";
import {
	HETZNER_NODE_STATE_DIR,
	hetznerNodeUserData,
} from "@alchemy/infra/hetzner-node-boot";
import { nodeAgentEnv } from "@alchemy/infra/node-agent-boot";
import { paidHetznerServerType } from "@alchemy/shared/paid-hosts";
import { withArticle } from "@alchemy/shared/words";

import {
	assertStartsAllowed,
	type StartsSwitch,
} from "../../lib/starts-paused";
import type {
	HetznerNodeSpec,
	HetznerNodes,
	HetznerServer,
} from "../../nodes/hetzner-nodes";
import {
	appliedInbound,
	gameServerNodeSpec,
	openPortsText,
} from "../../nodes/node-spec";
import { ProviderRefusal } from "../../nodes/provider-refusal";
import type { AgentBundleSource } from "../../services/agent-bundle-host";
import { startsGame } from "../lifecycle";
import { keepsVmDown, volumeFloorFor } from "./alchemy";
import {
	type DriverContext,
	type DriverResult,
	type DriverServer,
	hibernatedForStack,
	type ProvisionDriver,
} from "./types";

/** How long a start waits for the agent's hello (boot, cloud-init, Docker). */
export const HETZNER_GAME_AGENT_CONNECT_TIMEOUT_MS = 15 * 60_000;
/** Smallest data Volume (Hetzner's minimum, the game stack's floor). */
const MIN_VOLUME_GB = 10;
/** Players reach the game ports from anywhere (IPv4; the servers have no IPv6). */
const EVERYONE_IPV4 = "0.0.0.0/0";

export interface HetznerGameDriverOptions extends StartsSwitch {
	agentConnectTimeoutMs?: number;
	/** Where new servers download the agent. */
	bundle: AgentBundleSource;
	cloud: HetznerNodes;
	/** The agents' control plane URL (HTTPS, reachable from Hetzner). */
	controlPlaneUrl: string;
	/** Image of every server (`ubuntu-24.04`). */
	image: string;
	/** Operator break-glass keys (GS_SSH_KEYS, comma separated). */
	sshKeys: string | null;
}

/** The server's Hetzner ids in its `hetzner` fields. */
const providerIds = (
	server: HetznerServer | null,
	ids: { firewallId: number | null; volumeGb: number; volumeId: number | null }
): GameServerHetzner => ({
	firewallId: ids.firewallId === null ? null : String(ids.firewallId),
	floatingIpId: null,
	hostKeyFingerprint: null,
	serverId: server ? String(server.id) : null,
	volumeGb: ids.volumeGb,
	volumeId: ids.volumeId === null ? null : String(ids.volumeId),
});

/**
 * The Hetzner type and location of a server: the ones an operator chose
 * for a complimentary server, or the plan's CX type in the location a paid
 * server was placed in (issue #115); null for any other server.
 */
export function hetznerPlacementOf(
	server: Pick<DriverServer, "complimentary" | "host" | "planId">
): { location: string; serverType: string } | null {
	const chosen = server.complimentary;
	if (chosen?.provider === "hetzner") {
		return { location: chosen.region, serverType: chosen.size };
	}
	const host = server.host?.provider === "hetzner-cloud" ? server.host : null;
	const serverType = host ? paidHetznerServerType(server.planId) : null;
	return host && serverType ? { location: host.location, serverType } : null;
}

/**
 * Complimentary game servers on Hetzner Cloud (`POST /api/admin/servers`):
 * the server type and location an operator chose, on the game servers'
 * project (`HCLOUD_TOKEN`, or `ADMIN_HETZNER_TOKEN`). The resources are the
 * ones Ryu nodes use (`HetznerNodes`): a Firewall with the game's ports open
 * to players, a Volume with the game data, a Primary IPv4 that outlives the
 * server, and the server booted with the agent and this job's token.
 * Paid servers placed on Hetzner Cloud (issue #115, `server.host`) run the
 * same way on the paid project (`PAID_HETZNER_TOKEN`), as their plan's CX
 * type.
 *
 * A start (deploy, wake, full redeploy) replaces any server left from an
 * earlier job (its token is dead) on the same Volume and address; a
 * hibernate deletes the server (Hetzner bills a stopped one) and keeps the
 * Volume and the IPv4; a destroy deletes all of it. A network job updates
 * the Firewall in place. A server whose Volume existed and is gone is
 * never given a blank one: `resource_gone`.
 */
export class HetznerGameDriver implements ProvisionDriver {
	readonly name = "hetzner" as const;
	readonly networkJobsRedeployAgent = false;
	private readonly options: HetznerGameDriverOptions;

	constructor(options: HetznerGameDriverOptions) {
		this.options = options;
	}

	/** The server as a Hetzner node: its chosen type and location, its game's ports. */
	private spec(ctx: DriverContext): HetznerNodeSpec {
		const { server } = ctx;
		const placed = hetznerPlacementOf(server);
		if (!placed) {
			throw new Error(
				`Server ${server._id.toString()} is not a Hetzner admin server, nor a paid one on Hetzner Cloud`
			);
		}
		const node = gameServerNodeSpec(server, placed.serverType);
		return {
			id: node.id,
			image: this.options.image,
			kind: node.kind,
			location: placed.location,
			ports: node.ports,
			serverType: placed.serverType,
			// Closed to players: no source, so the Firewall has no port rule.
			sources: node.sources.length === 0 ? [] : [EVERYONE_IPV4],
			volumeGb: Math.max(
				server.hetzner?.volumeGb ?? 0,
				volumeFloorFor(ctx),
				MIN_VOLUME_GB
			),
		};
	}

	/** A missing server alone is rebuilt on its Volume by the next start. */
	async machineExists(server: DriverServer): Promise<boolean> {
		const { cloud } = this.options;
		const { id } = gameServerNodeSpec(server, "");
		return (
			(await cloud.findVolume(id)) !== null ||
			(await cloud.findServer(id)) !== null
		);
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const spec = this.spec(ctx);
		const scope = ctx.scope ?? null;
		if (ctx.action === "destroy") {
			return await this.destroy(ctx, spec);
		}
		if (scope === "network") {
			return await this.network(ctx, spec);
		}
		if (keepsVmDown(ctx)) {
			return await this.sleep(ctx, spec);
		}
		// The queue holds start jobs while starts are paused; this is the last guard.
		if (startsGame({ action: ctx.action, scope })) {
			assertStartsAllowed(this.options);
		}
		return await this.up(ctx, spec);
	}

	/** deploy, wake and full redeploy: a new server on the kept Volume and IPv4. */
	private async up(
		ctx: DriverContext,
		spec: HetznerNodeSpec
	): Promise<DriverResult> {
		const { cloud } = this.options;
		const hadVolume = Boolean(ctx.server.hetzner?.volumeId);
		const existing = await cloud.findServer(spec.id);
		if (existing) {
			ctx.log(
				`Hetzner: replacing server ${existing.id} (a full job installs a new agent)...`
			);
			await cloud.deleteServer(existing);
		}
		const keptIp = await cloud.findPrimaryIp(spec.id);
		const volumeKnown = await this.volumeExists(spec);
		if (!volumeKnown && hadVolume && ctx.action !== "deploy") {
			throw new ProviderRefusal(
				"resource_gone",
				`The data Volume of ${spec.id} no longer exists in Hetzner: it was removed outside Alchemy. No blank Volume is created in its place; delete the server to clean up`
			);
		}
		const firewallId = await cloud.ensureFirewall(spec);
		if (!volumeKnown) {
			ctx.log(
				`Hetzner: creating ${withArticle(spec.volumeGb)} GB data Volume in ${spec.location}...`
			);
		}
		const volumeId = await cloud.ensureVolume(spec);
		await ctx.updateServer({
			hetzner: providerIds(null, {
				firewallId,
				volumeGb: spec.volumeGb,
				volumeId,
			}),
		});
		if (ctx.signal.aborted) {
			throw new Error("hetzner job was aborted");
		}
		ctx.log(
			`Hetzner: creating a ${spec.serverType} server in ${spec.location} with ${openPortsText(spec)}...`
		);
		const server = await cloud.createServer(
			spec,
			{ firewallId, keptIp, volumeId },
			await this.userData(ctx, spec, volumeId)
		);
		if (server.ipv4Id !== null) {
			await cloud.keepPrimaryIp(spec, server.ipv4Id);
		}
		const hetzner = providerIds(server, {
			firewallId,
			volumeGb: spec.volumeGb,
			volumeId,
		});
		await ctx.updateServer({ hetzner, ipv4: server.ipv4, ipv6: null });
		await this.awaitAgent(ctx);
		return {
			...appliedInbound(ctx.server),
			hetzner,
			ipv4: server.ipv4,
			ipv6: null,
		};
	}

	private async volumeExists(spec: HetznerNodeSpec): Promise<boolean> {
		return (await this.options.cloud.findVolume(spec.id)) !== null;
	}

	private async userData(
		ctx: DriverContext,
		spec: HetznerNodeSpec,
		volumeId: number
	): Promise<string> {
		const { bundle, controlPlaneUrl, sshKeys } = this.options;
		const { sha256, url } = await bundle.resolve();
		return hetznerNodeUserData({
			agentBundleSha256: sha256,
			agentBundleUrl: url,
			agentEnv: nodeAgentEnv({
				controlPlaneUrl,
				nodeId: spec.id,
				stateDir: HETZNER_NODE_STATE_DIR,
				token: ctx.agentToken,
			}),
			authorizedKeys: splitList(sshKeys ?? undefined),
			volumeId,
		});
	}

	/** hibernate: delete the server; the Volume and the IPv4 stay. */
	private async sleep(
		ctx: DriverContext,
		spec: HetznerNodeSpec
	): Promise<DriverResult> {
		const server = await this.options.cloud.findServer(spec.id);
		if (server) {
			ctx.log(
				`Hetzner: deleting server ${server.id} (the data Volume and the IPv4 stay)...`
			);
			await this.options.cloud.deleteServer(server);
		}
		return {
			hetzner: {
				...(ctx.server.hetzner ??
					providerIds(null, {
						firewallId: null,
						volumeGb: spec.volumeGb,
						volumeId: null,
					})),
				serverId: null,
			},
		};
	}

	/** redeploy with scope "network": the Firewall's rules; the server stays. */
	private async network(
		ctx: DriverContext,
		spec: HetznerNodeSpec
	): Promise<DriverResult> {
		const { cloud } = this.options;
		// Asleep there is no server to reach, and the next wake applies the
		// ports. One that should sleep but is still up is reachable.
		if (
			!hibernatedForStack(ctx.server) ||
			(await cloud.findServer(spec.id)) !== null
		) {
			await cloud.ensureFirewall(spec);
			ctx.log(`Hetzner: firewall updated (${openPortsText(spec)}).`);
		}
		return appliedInbound(ctx.server);
	}

	/** destroy: the server, its Volume, its IPv4, its Firewall and its snapshots. */
	private async destroy(
		ctx: DriverContext,
		spec: HetznerNodeSpec
	): Promise<DriverResult> {
		const { cloud } = this.options;
		ctx.log(
			"Hetzner: deleting the server, its data Volume, its IPv4, its firewall and its snapshots..."
		);
		const server = await cloud.findServer(spec.id);
		if (server) {
			await cloud.deleteServer(server);
		}
		await cloud.deleteKept(spec.id);
		// Nothing of the server may be left billing: a snapshot, a Volume or
		// an IPv4 that outlived the delete fails the job (it is retried).
		const left = await cloud.leftovers(spec.id);
		if (left.length > 0) {
			throw new Error(
				`Hetzner still lists ${left.join(", ")} of ${spec.id} after the delete`
			);
		}
		return {
			hetzner: providerIds(null, {
				firewallId: null,
				volumeGb: 0,
				volumeId: null,
			}),
			hostname: null,
			ipv4: null,
			ipv6: null,
		};
	}

	/** A server whose agent never says hello fails the job. */
	private async awaitAgent(ctx: DriverContext): Promise<void> {
		const timeoutMs =
			this.options.agentConnectTimeoutMs ??
			HETZNER_GAME_AGENT_CONNECT_TIMEOUT_MS;
		ctx.log(
			`Waiting for the agent to connect (up to ${Math.round(timeoutMs / 60_000)} min)...`
		);
		if (await ctx.waitForAgent(timeoutMs)) {
			ctx.log("Agent connected.");
			return;
		}
		if (ctx.signal.aborted) {
			throw new Error("hetzner job was aborted");
		}
		throw new Error(
			"The Hetzner server is up but its agent never connected (check its console and ADMIN_SERVERS_AGENT_API_URL)"
		);
	}
}
