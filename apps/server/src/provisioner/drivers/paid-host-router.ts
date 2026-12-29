import type { GameServerHetzner } from "@alchemy/db/models/game-server.model";
import type { GameServerHost } from "@alchemy/db/models/game-server-host";
import type { PaidHostProvider } from "@alchemy/shared/paid-hosts";
import { isV9PlanId } from "@alchemy/shared/plan-ids";

import { hetznerErrorCode } from "../../nodes/hetzner-nodes";
import type { PaidHostPlacer } from "../../services/paid-host-placement";
import { startsGame } from "../lifecycle";
import { keepsVmDown } from "./alchemy";
import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "./types";

/** The drivers of paid hosts, by provider (absent: not configured). */
export type PaidHostDrivers = Partial<
	Record<PaidHostProvider, ProvisionDriver>
>;

/** Hetzner's answers when a type cannot be created in a location right now. */
const CAPACITY_CODES = new Set(["placement_error", "resource_unavailable"]);

/** A create that failed because the host has no stock of the type there. */
export const isCapacityError = (error: unknown): boolean =>
	CAPACITY_CODES.has(hetznerErrorCode(error) ?? "") ||
	(error instanceof Error && error.name === "PaidHostOutOfStock");

const hostOf = (server: Pick<DriverServer, "host">): GameServerHost | null =>
	server.host ?? null;

/** #117: a Flex server's hours are priced for its paid host: it never moves. */
const pinned = (server: Pick<DriverServer, "billing">): boolean =>
	Boolean(server.billing?.flex);

/**
 * A paid host with nothing created or ordered on it yet (no server, no
 * Volume, no OVH cart): the first deploy may still pick another host. So
 * may a v9 plan's server without one: it runs nowhere else.
 * Never a Flex server.
 */
const movable = (
	server: Pick<DriverServer, "billing" | "hetzner" | "host" | "planId">
): boolean =>
	(Boolean(server.host) || isV9PlanId(server.planId)) &&
	!pinned(server) &&
	!(server.hetzner?.serverId || server.hetzner?.volumeId) &&
	!server.host?.ovhVps?.cartId;

/** The first deploy of a server: the only job that may move it. */
const firstStart = (ctx: DriverContext): boolean =>
	ctx.action === "deploy" &&
	startsGame({ action: ctx.action, scope: ctx.scope ?? null }) &&
	!keepsVmDown(ctx);

/**
 * Issue #115: `PROVISIONER_DRIVER`'s driver with paid servers placed on a
 * paid host (`server.host`, set when their payment cleared) routed to that
 * host's driver: Hetzner Cloud CX servers (`HetznerGameDriver`), or a
 * monthly OVH VPS (`OvhVpsDriver`, #116). Every other server goes
 * to the platform's driver exactly as before.
 *
 * Nothing is bought before payment: `host` is only set by the first cleared
 * payment (`queueFirstDeploy`), which also queues the server's one deploy
 * job. The first deploy places the server again (stock may have moved);
 * a create that fails for stock removes what it made, and the server moves
 * to the next host in stock, else to the platform's cloud.
 */
export class PaidHostRoutedDriver implements ProvisionDriver {
	readonly halt?: (server: DriverServer) => Promise<void>;
	readonly name: ProvisionDriver["name"];
	readonly networkJobsRedeployAgent?: boolean;
	readonly recover?: ProvisionDriver["recover"];
	readonly shutdown?: () => Promise<void>;
	readonly platform: ProvisionDriver;
	private readonly hosts: PaidHostDrivers;
	private readonly placer: PaidHostPlacer | null;

	constructor(
		platform: ProvisionDriver,
		hosts: PaidHostDrivers,
		placer: PaidHostPlacer | null
	) {
		this.platform = platform;
		this.hosts = hosts;
		this.placer = placer;
		this.name = platform.name;
		if (platform.networkJobsRedeployAgent !== undefined) {
			this.networkJobsRedeployAgent = platform.networkJobsRedeployAgent;
		}
		const { halt, recover, shutdown } = platform;
		if (halt) {
			this.halt = (server) =>
				hostOf(server) ? Promise.resolve() : halt.call(platform, server);
		}
		if (recover) {
			// Paid hosts run their own machines: nothing to re-attach.
			this.recover = (servers, tokenFor) =>
				recover.call(
					platform,
					servers.filter((server) => !hostOf(server)),
					tokenFor
				);
		}
		if (shutdown) {
			this.shutdown = () => shutdown.call(platform);
		}
	}

	/** A server on a paid host has its own machine. */
	ownsProcess(server: DriverServer): boolean {
		return !hostOf(server) && (this.platform.ownsProcess?.(server) ?? true);
	}

	/** A paid host's driver; null for platform servers and unset providers. */
	hostDriverFor(server: Pick<DriverServer, "host">): ProvisionDriver | null {
		const host = hostOf(server);
		return host ? (this.hosts[host.provider] ?? null) : null;
	}

	/** Network-job traits of the server's driver: a paid host never re-applies its agent. */
	traitsFor(
		server: Pick<DriverServer, "host">
	): Pick<ProvisionDriver, "networkJobsRedeployAgent"> {
		if (!hostOf(server)) {
			return this;
		}
		return this.hostDriverFor(server) ?? { networkJobsRedeployAgent: false };
	}

	async machineExists(server: DriverServer): Promise<boolean | null> {
		const driver = hostOf(server) ? this.hostDriverFor(server) : this.platform;
		return (await driver?.machineExists?.(server)) ?? null;
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const placer = firstStart(ctx) && movable(ctx.server) ? this.placer : null;
		if (placer) {
			await this.moveTo(ctx, await placer.place(ctx.server));
		}
		// Each host in stock is tried once; the platform takes the rest.
		for (let attempt = 0; ; attempt += 1) {
			const host = hostOf(ctx.server);
			if (!host) {
				return await this.onPlatform(ctx);
			}
			const driver = this.hosts[host.provider];
			if (!driver) {
				if (!movable(ctx.server)) {
					throw new Error(
						`This API has no ${host.provider} configuration for paid servers`
					);
				}
				ctx.log(
					`${host.provider} is not configured on this API: the server runs on the platform's cloud.`
				);
				await this.moveTo(ctx, null);
				continue;
			}
			try {
				return await driver.run(ctx);
			} catch (error) {
				if (!(placer && isCapacityError(error) && attempt < 5)) {
					throw error;
				}
				ctx.log(`${host.provider} has no stock in ${host.location} right now.`);
				placer.soldOut(ctx.server, host);
				await this.undo(ctx, driver);
				await this.moveTo(ctx, await placer.place(ctx.server));
			}
		}
	}

	/** Runs a hostless server on the platform's cloud; a Flex server never runs there. */
	private async onPlatform(ctx: DriverContext): Promise<DriverResult> {
		if (pinned(ctx.server) && ctx.action !== "destroy") {
			throw new Error("A Flex server runs only on its paid host");
		}
		if (isV9PlanId(ctx.server.planId) && ctx.action !== "destroy") {
			throw new Error("No host has room for this plan right now");
		}
		return await this.platform.run(ctx);
	}

	/** Removes what a failed first create left on its host (Volume, IPv4, firewall). */
	private async undo(
		ctx: DriverContext,
		driver: ProvisionDriver
	): Promise<void> {
		const { hetzner } = await driver.run({
			...ctx,
			action: "destroy",
			scope: null,
		});
		await ctx.updateServer({
			...(hetzner ? { hetzner: hetzner as GameServerHetzner } : {}),
			ipv4: null,
			ipv6: null,
		});
	}

	/** Records the server's new host (null: the platform's cloud). */
	private async moveTo(
		ctx: DriverContext,
		next: GameServerHost | null
	): Promise<void> {
		const before = hostOf(ctx.server);
		if (
			next?.provider === before?.provider &&
			next?.location === before?.location
		) {
			return;
		}
		const noHost = isV9PlanId(ctx.server.planId)
			? "No paid host has this plan in stock now."
			: "No paid host has this plan in stock now: it runs on the platform's cloud.";
		ctx.log(
			next
				? `Placed on ${next.provider} in ${next.location} (in stock now).`
				: noHost
		);
		await ctx.updateServer({ host: next });
	}
}
