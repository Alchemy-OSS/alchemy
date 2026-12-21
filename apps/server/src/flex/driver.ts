import { GAMES, type GameId } from "@alchemy/shared/games";

import { errorMessage } from "../lib/logger";
import { keepsVmDown } from "../provisioner/drivers/alchemy";
import type {
	GameDnsAddresses,
	GameDnsTarget,
} from "../provisioner/drivers/ovh-game-dns";
import type {
	DriverContext,
	DriverResult,
	DriverServer,
	ProvisionDriver,
} from "../provisioner/drivers/types";
import type { FlexFlags } from "./store";

/** The game DNS records of a server (`OvhGameDns`; tests fake it). */
export interface FlexDns {
	apply: (
		target: GameDnsTarget,
		addresses: GameDnsAddresses
	) => Promise<string>;
	remove: (target: Pick<GameDnsTarget, "serverId">) => Promise<void>;
}

/** The waker a sleeping server is routed to: its id and its own IPv4. */
export interface FlexWakerRoute {
	ip: string;
	serverId: string;
}

export interface FlexDnsOptions {
	dns: FlexDns;
	/** Sets flags of the server's Flex ledger (`FlexStore.flag`). */
	flag: (serverId: string, flags: FlexFlags) => Promise<void>;
	/** The zone's waker for a server going to sleep; null when there is none. */
	waker: (location: string, serverId: string) => Promise<FlexWakerRoute | null>;
}

const targetOf = (server: DriverServer): GameDnsTarget | null => {
	const game = GAMES[server.gameId as GameId];
	return game
		? {
				game,
				label: server.subdomain ?? undefined,
				serverId: server._id.toString(),
				slug: server.slug,
			}
		: null;
};

/** Every name of the server's A records: the connect hostname and the slug's. */
export function flexHostnames(
	hostname: string,
	target: GameDnsTarget
): string[] {
	const first = target.label ?? target.slug;
	const domain = hostname.slice(first.length + 1);
	return [...new Set([hostname, `${target.slug}.${domain}`])];
}

/** Whether a join can wake the server by name: Minecraft Java names its host. */
const wakesByName = (server: DriverServer): boolean =>
	Boolean(server.autoWake?.enabled) &&
	GAMES[server.gameId as GameId]?.family === "minecraft-java";

/**
 * Flex servers on a paid host (issue #117, #49): the host's driver with the
 * game's DNS names in the platform zone. Awake, the names point at the
 * machine (on Hetzner Cloud its kept Primary IPv4: the same address after
 * every wake). Asleep, they point at the zone's always-on waker, which
 * answers the server list and wakes the server when a Minecraft Java
 * player joins by name (the handshake names the host). Without a waker the
 * names keep the machine's address. Other servers pass straight through.
 *
 * A DNS failure never fails the job: the server stays reachable by its IP.
 */
export class FlexDnsDriver implements ProvisionDriver {
	readonly halt?: ProvisionDriver["halt"];
	readonly machineExists?: ProvisionDriver["machineExists"];
	readonly name: ProvisionDriver["name"];
	readonly networkJobsRedeployAgent?: boolean;
	readonly recover?: ProvisionDriver["recover"];
	readonly shutdown?: ProvisionDriver["shutdown"];
	private readonly inner: ProvisionDriver;
	private readonly options: FlexDnsOptions;

	constructor(inner: ProvisionDriver, options: FlexDnsOptions) {
		this.inner = inner;
		this.options = options;
		this.name = inner.name;
		if (inner.networkJobsRedeployAgent !== undefined) {
			this.networkJobsRedeployAgent = inner.networkJobsRedeployAgent;
		}
		const { halt, machineExists, recover, shutdown } = inner;
		if (halt) {
			this.halt = (server) => halt.call(inner, server);
		}
		if (machineExists) {
			this.machineExists = (server) => machineExists.call(inner, server);
		}
		if (recover) {
			this.recover = (servers, tokenFor) =>
				recover.call(inner, servers, tokenFor);
		}
		if (shutdown) {
			this.shutdown = () => shutdown.call(inner);
		}
	}

	async run(ctx: DriverContext): Promise<DriverResult> {
		const target = ctx.server.billing?.flex ? targetOf(ctx.server) : null;
		const result = await this.inner.run(ctx);
		if (!target) {
			return result;
		}
		try {
			return { ...result, ...(await this.route(ctx, target, result)) };
		} catch (error) {
			ctx.log(
				`DNS: the server's names were not updated (${errorMessage(error)}); it stays reachable by its IP.`
			);
			return result;
		}
	}

	private async route(
		ctx: DriverContext,
		target: GameDnsTarget,
		result: DriverResult
	): Promise<DriverResult> {
		const { dns, flag } = this.options;
		const { serverId } = target;
		if (ctx.action === "destroy") {
			await dns.remove({ serverId });
			return { hostname: null };
		}
		if (keepsVmDown(ctx)) {
			return await this.toWaker(ctx, target);
		}
		const ipv4 = result.ipv4 ?? ctx.server.ipv4 ?? null;
		if (!ipv4) {
			return {};
		}
		const hostname = await dns.apply(target, { ipv4, ipv6: null });
		await flag(serverId, { wakeHostnames: null });
		ctx.log(`DNS: ${hostname} points at the server.`);
		return { hostname };
	}

	/** Asleep: the names point at the zone's waker (when a join can wake by name). */
	private async toWaker(
		ctx: DriverContext,
		target: GameDnsTarget
	): Promise<DriverResult> {
		const { dns, flag, waker } = this.options;
		const { serverId } = target;
		const route = wakesByName(ctx.server)
			? await waker(ctx.server.location, serverId)
			: null;
		if (!route) {
			await flag(serverId, { wakeHostnames: null });
			return { wakerServerId: null };
		}
		const hostname = await dns.apply(target, { ipv4: route.ip, ipv6: null });
		await flag(serverId, { wakeHostnames: flexHostnames(hostname, target) });
		ctx.log(`DNS: ${hostname} points at the waker while the server sleeps.`);
		return { hostname, wakerServerId: route.serverId };
	}
}
