import { stageForSlug } from "@alchemy/infra/commands";
import { ovhGameServerUserData } from "@alchemy/infra/ovh-boot";
import { GAMES } from "@alchemy/shared/games";
import { isOvhLocation, OVH_REGIONS } from "@alchemy/shared/ovh";

import { keepsVmDown, volumeFloorFor } from "../alchemy";
import {
	type DriverContext,
	type DriverResult,
	hibernatedForStack,
	type ProvisionDriver,
} from "../types";
import {
	isOvhNotFound,
	type OvhCloudApi,
	type OvhInstance,
	type OvhVolume,
} from "./api";
import type { GameDns, GameDnsTarget } from "./dns";
import {
	describeInbound,
	type OvhInboundFilter,
	ovhInboundPorts,
} from "./inbound";
import {
	assertQuota,
	findImage,
	findInstance,
	findVolume,
	OVH_VOLUME_TYPE,
	type OvhClock,
	ovhResourceNames,
	pickFlavor,
	publicAddresses,
	realClock,
	type WaitOptions,
	waitUntil,
} from "./resources";

/** Smallest data volume (the Hetzner stack uses the same 10 GB floor). */
const MIN_VOLUME_GB = 10;
const LIST_SEPARATOR = /[,\n]/;

export interface OvhDriverOptions {
	/** Wait this long for the agent after a VM start (default 10 min). */
	agentConnectTimeoutMs?: number;
	/** SHA-256 of the agent bundle the control plane serves right now. */
	agentBundle: () => Promise<{ sha256: string }>;
	api: OvhCloudApi;
	clock?: OvhClock;
	controlPlaneUrl: string;
	/** Game DNS records; null without `GS_DNS_ZONE`. */
	dns: GameDns | null;
	/** `GS_DNS_ZONE` is set (vanity labels get their own records). */
	dnsZone: string | null;
	/** Host options shared with Hetzner VMs (`GS_ALLOW_SMTP`, `GS_USERNS_REMAP`). */
	host?: { allowSmtp?: boolean; usernsRemap?: boolean };
	inbound: OvhInboundFilter;
	/** Poll interval of OVH resource states (default 5 s). */
	pollMs?: number;
	/** `GS_RETAIN_VOLUME=true`: a destroy keeps the data volume. */
	retainVolume?: boolean;
	/** `GS_SSH_ALLOWED_CIDRS`: sources allowed on tcp/22 (default none). */
	sshAllowedCidrs?: readonly string[];
	/** `GS_SSH_KEYS`: operator keys for root's authorized_keys. */
	sshKeys: string | null;
	/** Instance start and volume state timeouts (defaults 15 and 5 min). */
	timeouts?: { instanceMs?: number; volumeMs?: number };
}

interface JobPlace {
	names: { instance: string; volume: string };
	region: string;
}

/**
 * Runs game servers on OVHcloud Public Cloud instances (hourly) with the
 * same job flow as the Alchemy driver: one VM while running, a block
 * storage volume that survives sleep, the same first-boot script and
 * agent, and the same DriverResult (provider ids stored in the server's
 * `hetzner` fields). A full job of a running server replaces the VM:
 * cloud-init runs once and the agent token rotates with every full job.
 * A plan change is a sleep (the volume grows while detached) and a wake
 * on the new flavor, as on Hetzner.
 */
export class OvhDriver implements ProvisionDriver {
	readonly name = "ovh" as const;
	readonly networkJobsRedeployAgent = false;
	private readonly options: OvhDriverOptions;

	constructor(options: OvhDriverOptions) {
		this.options = options;
	}

	run(ctx: DriverContext): Promise<DriverResult> {
		const { location, slug } = ctx.server;
		if (!isOvhLocation(location)) {
			throw new Error(`The OVH driver cannot run servers in ${location}`);
		}
		const place: JobPlace = {
			names: ovhResourceNames(stageForSlug(slug)),
			region: OVH_REGIONS[location].region,
		};
		if (ctx.action === "destroy") {
			return this.destroy(ctx, place);
		}
		if (ctx.scope === "network") {
			return this.network(ctx, place);
		}
		if (keepsVmDown(ctx)) {
			return this.sleep(ctx, place);
		}
		return this.up(ctx, place);
	}

	/** deploy, wake and full redeploy: a fresh VM with the volume attached. */
	private async up(ctx: DriverContext, place: JobPlace): Promise<DriverResult> {
		const { api } = this.options;
		const { server } = ctx;
		const volume = await this.ensureVolume(ctx, place);
		const existing = await findInstance(
			api,
			place.region,
			server.hetzner?.serverId,
			place.names.instance
		);
		if (existing) {
			ctx.log(`Replacing VM ${existing.id} (a full job installs a new agent)`);
			await this.removeInstance(ctx, existing, volume.id);
		}
		const choice = await pickFlavor(api, place.region, server.planId);
		if (choice.fallback) {
			ctx.log(
				`The plan's flavor is out of stock in ${place.region}; using ${choice.flavor.name}`
			);
		}
		const image = await findImage(api, place.region);
		await assertQuota(api, place.region, {
			cores: choice.flavor.vcpus,
			instances: 1,
			volumeGb: 0,
			volumes: 0,
		});
		const ports = ovhInboundPorts(server, this.options.sshAllowedCidrs ?? []);
		ctx.log(`Inbound ports: ${describeInbound(ports)}`);
		const bundle = await this.options.agentBundle();
		const userData = ovhGameServerUserData({
			agent: {
				bundleSha256: bundle.sha256,
				controlPlaneUrl: this.options.controlPlaneUrl,
				serverId: server._id.toString(),
				token: ctx.agentToken,
			},
			filterSection: this.options.inbound.bootSection(ports),
			host: {
				...this.options.host,
				authorizedKeys: splitKeys(this.options.sshKeys),
				image: GAMES[server.gameId].image,
			},
			volumeId: volume.id,
		});
		throwIfAborted(ctx);
		ctx.log(`Creating VM ${place.names.instance} (${choice.flavor.name}) in ${place.region}`);
		const created = await api.createInstance({
			flavorId: choice.flavor.id,
			imageId: image.id,
			name: place.names.instance,
			region: place.region,
			userData,
		});
		const ids = providerIds(created.id, volume);
		// Persist the id first: a failed job finds and replaces this VM.
		await ctx.updateServer({ hetzner: { ...server.hetzner, ...ids } });
		const active = await waitUntil(
			"VM start",
			() => api.getInstance(created.id),
			{
				done: (instance) => instance.status === "ACTIVE",
				failed: (instance) =>
					instance.status === "ERROR"
						? `OVH VM ${created.id} went into ERROR while starting`
						: null,
			},
			this.wait(ctx, "instance")
		);
		await api.attachVolume(volume.id, created.id);
		await this.waitForVolume(ctx, volume.id, (v) =>
			v.attachedTo.includes(created.id)
		);
		const addresses = publicAddresses(active);
		if (!addresses.ipv4) {
			throw new Error(`OVH VM ${created.id} has no public IPv4 address`);
		}
		const hostname = this.options.dns
			? await this.options.dns.apply(this.dnsTarget(ctx), {
					ipv4: addresses.ipv4,
					ipv6: addresses.ipv6,
				})
			: null;
		const result: DriverResult = { hetzner: ids, hostname, ...addresses };
		await ctx.updateServer({
			hetzner: { ...server.hetzner, ...ids },
			ipv4: addresses.ipv4,
			ipv6: addresses.ipv6,
			...(hostname ? { hostname } : {}),
		});
		await this.awaitAgent(ctx);
		return result;
	}

	/** hibernate: delete the VM, keep (and grow) the volume, drop DNS. */
	private async sleep(ctx: DriverContext, place: JobPlace): Promise<DriverResult> {
		const { api } = this.options;
		const { server } = ctx;
		let volume = await findVolume(
			api,
			place.region,
			server.hetzner?.volumeId,
			place.names.volume
		);
		const instance = await findInstance(
			api,
			place.region,
			server.hetzner?.serverId,
			place.names.instance
		);
		if (instance) {
			await this.removeInstance(ctx, instance, volume?.id ?? null);
		}
		await this.options.dns?.remove({ serverId: server._id.toString() });
		if (volume) {
			volume = await this.growDetached(ctx, volume);
		}
		return {
			hetzner: {
				...providerIds(null, volume),
				volumeGb: volume?.size ?? server.hetzner?.volumeGb ?? null,
			},
			wakerServerId: null,
		};
	}

	/** redeploy with scope "network": DNS and inbound ports, the VM stays. */
	private async network(
		ctx: DriverContext,
		place: JobPlace
	): Promise<DriverResult> {
		const { server } = ctx;
		if (hibernatedForStack(server)) {
			// Asleep: no VM, no records; the next wake applies everything.
			return {};
		}
		const instance = await findInstance(
			this.options.api,
			place.region,
			server.hetzner?.serverId,
			place.names.instance
		);
		if (!instance) {
			throw new Error(
				"The running server has no OVH VM; restart it to create a new one"
			);
		}
		const ports = ovhInboundPorts(server, this.options.sshAllowedCidrs ?? []);
		ctx.log(`Applying inbound ports: ${describeInbound(ports)}`);
		await this.options.inbound.applyRunning({
			instance,
			ports,
			serverId: server._id.toString(),
			signal: ctx.signal,
		});
		const addresses = publicAddresses(instance);
		if (!(this.options.dns && addresses.ipv4)) {
			return {};
		}
		const hostname = await this.options.dns.apply(this.dnsTarget(ctx), {
			ipv4: addresses.ipv4,
			ipv6: addresses.ipv6,
		});
		return { hostname };
	}

	/** destroy: VM, DNS records and (unless retained) the volume. */
	private async destroy(
		ctx: DriverContext,
		place: JobPlace
	): Promise<DriverResult> {
		const { api } = this.options;
		const { server } = ctx;
		const volume = await findVolume(
			api,
			place.region,
			server.hetzner?.volumeId,
			place.names.volume
		);
		const instance = await findInstance(
			api,
			place.region,
			server.hetzner?.serverId,
			place.names.instance
		);
		if (instance) {
			await this.removeInstance(ctx, instance, volume?.id ?? null);
		}
		await this.options.dns?.remove({ serverId: server._id.toString() });
		if (volume && this.options.retainVolume) {
			ctx.log(`Keeping data volume ${volume.id} (GS_RETAIN_VOLUME)`);
		} else if (volume) {
			await this.deleteVolume(ctx, volume.id);
		}
		return {
			hetzner: {
				firewallId: null,
				floatingIpId: null,
				hostKeyFingerprint: null,
				serverId: null,
				volumeGb: null,
				volumeId: null,
			},
			ipv4: null,
			ipv6: null,
			wakerServerId: null,
		};
	}

	/** The data volume, created (quota checked) when missing and grown when detached. */
	private async ensureVolume(
		ctx: DriverContext,
		place: JobPlace
	): Promise<OvhVolume> {
		const { api } = this.options;
		const { server } = ctx;
		const size = Math.max(volumeFloorFor(ctx), MIN_VOLUME_GB);
		const found = await findVolume(
			api,
			place.region,
			server.hetzner?.volumeId,
			place.names.volume
		);
		if (found) {
			return await this.growDetached(ctx, found);
		}
		await assertQuota(api, place.region, {
			cores: 0,
			instances: 0,
			volumeGb: size,
			volumes: 1,
		});
		ctx.log(`Creating a ${size} GB data volume in ${place.region}`);
		const created = await api.createVolume({
			description: `Game data of ${server.slug}`,
			name: place.names.volume,
			region: place.region,
			size,
			type: OVH_VOLUME_TYPE,
		});
		await ctx.updateServer({
			hetzner: { ...server.hetzner, volumeGb: created.size, volumeId: created.id },
		});
		return await this.waitForVolume(
			ctx,
			created.id,
			(volume) => volume.status === "available"
		);
	}

	/** Grow a detached volume to the floor (plan change); never shrinks. */
	private async growDetached(
		ctx: DriverContext,
		volume: OvhVolume
	): Promise<OvhVolume> {
		const floor = volumeFloorFor(ctx);
		if (volume.size >= floor) {
			return volume;
		}
		if (volume.attachedTo.length > 0) {
			ctx.log(`The data volume grows to ${floor} GB on the next sleep`);
			return volume;
		}
		ctx.log(`Growing the data volume from ${volume.size} to ${floor} GB`);
		await this.options.api.upsizeVolume(volume.id, floor);
		return await this.waitForVolume(
			ctx,
			volume.id,
			(current) => current.status === "available" && current.size >= floor
		);
	}

	/** Detach the volume (when attached here) and delete the VM. */
	private async removeInstance(
		ctx: DriverContext,
		instance: OvhInstance,
		volumeId: string | null
	): Promise<void> {
		const { api } = this.options;
		if (volumeId) {
			const volume = await api.getVolume(volumeId);
			if (volume.attachedTo.includes(instance.id)) {
				await api.detachVolume(volumeId, instance.id);
				await this.waitForVolume(
					ctx,
					volumeId,
					(current) => !current.attachedTo.includes(instance.id)
				);
			}
		}
		ctx.log(`Deleting VM ${instance.id}`);
		await ignoreNotFound(api.deleteInstance(instance.id));
		await waitUntil(
			"VM deletion",
			() => api.getInstance(instance.id).catch(gone),
			{ done: (current) => current === null || current.status === "DELETED" },
			this.wait(ctx, "instance")
		);
	}

	private async deleteVolume(ctx: DriverContext, volumeId: string): Promise<void> {
		const { api } = this.options;
		ctx.log(`Deleting data volume ${volumeId}`);
		await ignoreNotFound(api.deleteVolume(volumeId));
		await waitUntil(
			"volume deletion",
			() => api.getVolume(volumeId).catch(gone),
			{ done: (current) => current === null || current.status === "deleted" },
			this.wait(ctx, "volume")
		);
	}

	private waitForVolume(
		ctx: DriverContext,
		volumeId: string,
		done: (volume: OvhVolume) => boolean
	): Promise<OvhVolume> {
		return waitUntil(
			"volume",
			() => this.options.api.getVolume(volumeId),
			{
				done,
				failed: (volume) =>
					volume.status.startsWith("error")
						? `OVH volume ${volumeId} is in state ${volume.status}`
						: null,
			},
			this.wait(ctx, "volume")
		);
	}

	private wait(ctx: DriverContext, kind: "instance" | "volume"): WaitOptions {
		const { timeouts } = this.options;
		return {
			clock: this.options.clock ?? realClock,
			pollMs: this.options.pollMs ?? 5000,
			signal: ctx.signal,
			timeoutMs:
				kind === "instance"
					? (timeouts?.instanceMs ?? 15 * 60_000)
					: (timeouts?.volumeMs ?? 5 * 60_000),
		};
	}

	private dnsTarget(ctx: DriverContext): GameDnsTarget {
		const { server } = ctx;
		return {
			game: GAMES[server.gameId],
			label:
				this.options.dnsZone && server.subdomain ? server.subdomain : undefined,
			serverId: server._id.toString(),
			slug: server.slug,
		};
	}

	/** Like the Alchemy driver: a VM whose agent never says hello fails the job. */
	private async awaitAgent(ctx: DriverContext): Promise<void> {
		const timeoutMs = this.options.agentConnectTimeoutMs ?? 10 * 60_000;
		ctx.log(
			`Waiting for the agent to connect (up to ${Math.round(timeoutMs / 60_000)} min)…`
		);
		if (await ctx.waitForAgent(timeoutMs)) {
			ctx.log("Agent connected.");
			return;
		}
		throwIfAborted(ctx);
		throw new Error(
			"The OVH VM is up but its agent never connected (check its first boot and GS_CONTROL_PLANE_URL)"
		);
	}
}

function providerIds(instanceId: string | null, volume: OvhVolume | null) {
	return {
		firewallId: null,
		floatingIpId: null,
		hostKeyFingerprint: null,
		serverId: instanceId,
		volumeGb: volume?.size ?? null,
		volumeId: volume?.id ?? null,
	};
}

function splitKeys(value: string | null): string[] {
	return (value ?? "")
		.split(LIST_SEPARATOR)
		.map((key) => key.trim())
		.filter((key) => key.length > 0);
}

function throwIfAborted(ctx: Pick<DriverContext, "signal">): void {
	if (ctx.signal.aborted) {
		throw new Error("OVH job was aborted");
	}
}

async function ignoreNotFound(request: Promise<void>): Promise<void> {
	try {
		await request;
	} catch (error) {
		if (!isOvhNotFound(error)) {
			throw error;
		}
	}
}

function gone(error: unknown): null {
	if (isOvhNotFound(error)) {
		return null;
	}
	throw error;
}
