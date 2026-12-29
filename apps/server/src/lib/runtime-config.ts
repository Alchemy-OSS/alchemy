import { createHmac } from "node:crypto";

import { isAdopted } from "@alchemy/db/adopted";
import { eulaLegacy, serverStaticIp } from "@alchemy/db/dto";
import type { GameServerFields } from "@alchemy/db/models/game-server.model";
import { complimentaryVcpu } from "@alchemy/shared/admin-servers";
import { eulaEnvAllowed } from "@alchemy/shared/game-eula";
import {
	GAMES,
	type GameDefinition,
	type GameVariable,
	gameContainerLimits,
	gameVariableWithRole,
	hasPublicRcon,
	isWeakSecret,
	launchSafeSecret,
} from "@alchemy/shared/games";
import { isCustomGameId } from "@alchemy/shared/games-custom";
import { resolveGameEnv } from "@alchemy/shared/games-env";
import { resolveJavaRuntime } from "@alchemy/shared/java-runtime";
import { gameMemoryMb, PLANS } from "@alchemy/shared/plans";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";
import { SFTP_PORT } from "@alchemy/shared/sftp";
import { steamUpdateEnv } from "@alchemy/shared/steam-updates";
import {
	unresponsiveAction,
	unresponsiveRuntime,
} from "@alchemy/shared/unresponsive";

import { customImageRuntime } from "./custom-image-config";
import { deliveredExtraMemoryMb } from "./server-type";

/** `startedPattern` printed by apps/agent/src/dev/fake-game.ts. */
const FAKE_GAME_STARTED_PATTERN = String.raw`Done \([\d.]+s\)! For help, type "help"`;

type ServerLike = Pick<
	GameServerFields,
	"desiredState" | "gameId" | "localPort" | "planId" | "variables"
> &
	Partial<
		Pick<
			GameServerFields,
			| "adopted"
			| "complimentary"
			| "customImage"
			| "eula"
			| "extraPorts"
			| "ipv4"
			| "location"
			| "planAddons"
			| "serverTypeOverride"
			| "sftpEnabled"
			| "staticIp"
			| "trial"
			| "unresponsive"
		>
	> &
	Partial<Pick<GameServerFields, "steamUpdates">> & {
		/** Needed for the generated-secret fallback (v3 H1). */
		_id?: { toString: () => string };
	};

export interface RuntimeConfigOptions {
	/**
	 * v4: features of the agent the config is for. SFTP settings are only
	 * sent to agents with "sftp" (absent = disabled for older agents).
	 */
	features?: readonly string[];
	/**
	 * Platform secret (BETTER_AUTH_SECRET). A `generate` variable that still
	 * resolves empty gets `HMAC(secret, "<serverId>|<key>")` (v3 H1).
	 */
	secret?: string | null;
}

/** Whether a server's agent should run the SFTP listener (v4 F9). */
export function sftpActive(
	server: Partial<Pick<GameServerFields, "sftpEnabled" | "trial">>,
	features: readonly string[] | undefined
): boolean {
	return (
		Boolean(server.sftpEnabled) &&
		!server.trial?.active &&
		(features ?? []).includes("sftp")
	);
}

/** Thrown when a public-RCON game would start with a guessable password (v3 H1). */
export class WeakSecretError extends Error {
	readonly key: string;
	constructor(gameId: string, key: string) {
		super(
			`Refusing to start ${gameId} with a weak ${key}: set a strong password in the server's settings`
		);
		this.name = "WeakSecretError";
		this.key = key;
	}
}

/**
 * Thrown when a game needs an agent feature the connected agent does not
 * have (more games: Garry's Mod needs "extra-mounts", or part of its data
 * would sit in a volume that is lost when the container is recreated).
 */
export class AgentFeatureMissingError extends Error {
	readonly feature: string;
	constructor(gameId: string, feature: string) {
		super(
			`Refusing to start ${gameId}: the agent on this server is too old (it lacks "${feature}"). Redeploy the server to update it.`
		);
		this.name = "AgentFeatureMissingError";
		this.feature = feature;
	}
}

/** Deterministic per-server fallback for a generated secret (32 base64url chars). */
export function generatedSecretFallback(
	secret: string,
	serverId: string,
	key: string
): string {
	return createHmac("sha256", secret)
		.update(`generated-secret:v1|${serverId}|${key}`)
		.digest("base64url")
		.slice(0, 32);
}

/**
 * v3 H1: the value of an empty `generate` variable, from the HMAC fallback.
 * Passed to `resolveGameEnv` as `fillGenerated`, so a variable that goes
 * into a composed launch argument (Garry's Mod RCON password) is filled
 * before the argument string is built. Never starts with `-`.
 */
function generatedFill(
	server: ServerLike,
	options: RuntimeConfigOptions
): (variable: GameVariable) => string | undefined {
	const serverId = server._id?.toString();
	const { secret } = options;
	return (variable) =>
		secret && serverId
			? launchSafeSecret(
					generatedSecretFallback(secret, serverId, variable.key)
				)
			: undefined;
}

/**
 * v3 H1: refuse weak values of `generate` variables while the game's RCON
 * port is public.
 */
function refuseWeakSecrets(
	game: GameDefinition,
	variables: Record<string, string>,
	server: ServerLike,
	fill: (variable: GameVariable) => string | undefined
): void {
	// The local driver runs a simulated game without RCON.
	if (server.localPort || !hasPublicRcon(game)) {
		return;
	}
	for (const variable of game.variables) {
		if (!variable.generate) {
			continue;
		}
		const stored = variables[variable.key] ?? variable.default;
		const value = stored === "" ? fill(variable) : stored;
		if (isWeakSecret(value)) {
			throw new WeakSecretError(game.id, variable.key);
		}
	}
}

/** Agent feature needed to run games with `extraMounts`. */
const EXTRA_MOUNTS_FEATURE = "extra-mounts";
/** Agent feature needed to run an image of a customer. */
const CUSTOM_IMAGE_FEATURE = "custom-image";

/** CS2 (joedwards32/cs2): extra launch arguments appended to the command line. */
const CS2_ARGS_ENV = "CS2_ADDITIONAL_ARGS";
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * v5 H1: a CS2 server with the Static IP add-on advertises its Floating
 * IP to Steam (`+net_public_adr`); without it Steam would list the VM's
 * primary IP, which changes on every wake.
 */
export function cs2PublicAddressArgs(
	server: Pick<ServerLike, "gameId" | "ipv4" | "localPort"> &
		Partial<Pick<GameServerFields, "staticIp" | "trial">>,
	current: string | undefined
): string | null {
	if (
		server.gameId !== "cs2" ||
		server.localPort ||
		!server.ipv4 ||
		!IPV4.test(server.ipv4) ||
		!serverStaticIp(server)
	) {
		return null;
	}
	const base = (current ?? "").trim();
	if (base.includes("+net_public_adr")) {
		return base;
	}
	return `${base} +net_public_adr ${server.ipv4}`.trim();
}

function variablesRecord(
	vars: ServerLike["variables"]
): Record<string, string> {
	if (!vars) {
		return {};
	}
	return vars instanceof Map
		? Object.fromEntries(vars.entries())
		: { ...(vars as Record<string, string>) };
}

/** The non-empty value (override, else default) of the variable with `role`. */
function roleValue(
	game: GameDefinition,
	variables: Record<string, string>,
	role: "max-players" | "server-name"
): string | undefined {
	const variable = gameVariableWithRole(game, role);
	if (!variable) {
		return;
	}
	const value = variables[variable.key] ?? variable.default;
	return value === "" ? undefined : value;
}

/**
 * The game's CPU limit: the plan's vCPUs, capped to a complimentary
 * server's VM. Its plan is picked by memory, so a 16 GB / 4 vCPU Azure
 * size runs the 8 vCPU plan, and docker refuses `--cpus` above the CPUs
 * the VM has ("range of CPUs is from 0.01 to 4.00").
 */
export function cpuLimitOf(
	server: {
		complimentary?: Parameters<typeof complimentaryVcpu>[0] | null;
	},
	planVcpu: number
): number {
	const vcpu = server.complimentary
		? complimentaryVcpu(server.complimentary)
		: null;
	return vcpu ? Math.min(planVcpu, vcpu) : planVcpu;
}

/**
 * How the agent starts, stops and owns the game. Adopted (#55): systemd
 * starts the game, never the agent on its own; the files belong to the
 * machine's own user (the adoption's `uid:gid`, or none); the started
 * pattern and stop command are empty (the schema needs strings), so the
 * agent stops the unit with systemctl: typing "quit" would only make a unit
 * with Restart=always start the game again.
 */
function gameControl(
	server: ServerLike,
	game: GameDefinition
): Pick<
	GameRuntimeConfig,
	"autoStart" | "fileOwner" | "startedPattern" | "stopCommand"
> {
	const autoStart = server.desiredState !== "hibernated";
	if (!isAdopted(server)) {
		return {
			autoStart,
			fileOwner: game.fileOwner,
			startedPattern: game.startedPattern,
			stopCommand: game.stopCommand,
		};
	}
	return {
		autoStart: false,
		// #88: never the game's default owner, which on a machine Alchemy did
		// not create may be another user; with none the agent keeps the owner
		// the host gave the game folder.
		fileOwner: server.adopted?.fileOwner ?? "",
		startedPattern: "",
		stopCommand: "",
	};
}

/**
 * The config of a server that runs an image of its customer (issue #24),
 * else `base`. Never sent to an agent that would run such an image without
 * the rules made for it, and never for another game: the agent knows an
 * image as a customer's by the game, and would run it with our own rules.
 */
function withCustomImage(
	base: GameRuntimeConfig,
	{ customImage }: ServerLike,
	{ features }: RuntimeConfigOptions
): GameRuntimeConfig {
	if (!(customImage && isCustomGameId(base.gameId))) {
		return base;
	}
	if (features !== undefined && !features.includes(CUSTOM_IMAGE_FEATURE)) {
		throw new AgentFeatureMissingError(base.gameId, CUSTOM_IMAGE_FEATURE);
	}
	return customImageRuntime(base, customImage);
}

/**
 * Authoritative runtime config sent to the agent in `welcome` / `config.apply`.
 * For the local driver (`localPort` set) the game is the simulated
 * Minecraft-like process listening on `localPort`.
 */
export function buildRuntimeConfig(
	server: ServerLike,
	options: RuntimeConfigOptions = {}
): GameRuntimeConfig {
	const game = GAMES[server.gameId];
	const plan = PLANS[server.planId];
	if (!(game && plan)) {
		throw new Error(
			`Unknown game "${server.gameId}" or plan "${server.planId}"`
		);
	}
	// Extra memory (a plan add-on) goes to the game, as far as the VM has it.
	const memoryMb = gameMemoryMb(plan) + deliveredExtraMemoryMb(server);
	const extraMounts = game.extraMounts ?? [];
	// More games: an agent that would ignore the extra mounts must not run
	// the game (only checked when the agent's features are known, and never
	// for the local driver's simulated game).
	if (
		extraMounts.length > 0 &&
		!server.localPort &&
		options.features !== undefined &&
		!options.features.includes(EXTRA_MOUNTS_FEATURE)
	) {
		throw new AgentFeatureMissingError(game.id, EXTRA_MOUNTS_FEATURE);
	}
	const variables = variablesRecord(server.variables);
	const fillGenerated = generatedFill(server, options);
	// Throws a LaunchArgumentError (its message never has the value) when a
	// stored value cannot go into a composed launch argument.
	const env = resolveGameEnv(game, variables, {
		// v5 B7: EULA=TRUE only once accepted (or for a pre-v5 server not
		// restarted by a user since).
		eulaAccepted: eulaEnvAllowed(game, {
			eulaAcceptedAt: server.eula?.acceptedAt ?? null,
			legacy: eulaLegacy({ eula: server.eula, gameId: server.gameId }),
		}),
		fillGenerated,
		memoryMb,
	});
	const cs2Args = cs2PublicAddressArgs(server, env[CS2_ARGS_ENV]);
	if (cs2Args) {
		env[CS2_ARGS_ENV] = cs2Args;
	}
	// Parity gap 23: "Update now", auto update and beta branch (image env).
	Object.assign(env, steamUpdateEnv(game.id, server.steamUpdates));
	refuseWeakSecrets(game, variables, server, fillGenerated);
	const control = gameControl(server, game);
	const base: GameRuntimeConfig = {
		autoStart: control.autoStart,
		...(game.command ? { command: [...game.command] } : {}),
		container: gameContainerLimits(game),
		cpuLimit: cpuLimitOf(server, plan.vcpu),
		dataMountPath: game.dataMountPath,
		env,
		// More games: only sent for a game that has them (older agents
		// ignore the field; see AgentFeatureMissingError above).
		...(extraMounts.length > 0
			? { extraMounts: extraMounts.map((mount) => ({ ...mount })) }
			: {}),
		fileOwner: control.fileOwner,
		gameId: game.id,
		// Minecraft Java: the Java runtime choice picks the image (applies on
		// the next start: the agent pulls it and recreates the container).
		image: resolveJavaRuntime(game, variables).image,
		memoryLimitMb: memoryMb,
		ports: [
			...game.ports.map((p) => ({
				port: p.port,
				protocol: p.protocol,
				public: p.public,
			})),
			// v4 F13: every agent publishes these (older ones ignore `name`).
			...(server.extraPorts ?? []).map((p) => ({
				name: p.label,
				port: p.port,
				protocol: p.protocol,
				public: true,
			})),
		],
		query: game.query,
		// The A2S port where it is not the first UDP port (Rust, Valheim).
		...(game.queryPort === undefined ? {} : { queryPort: game.queryPort }),
		...(sftpActive(server, options.features)
			? { sftp: { enabled: true, port: SFTP_PORT } }
			: {}),
		startedPattern: control.startedPattern,
		stopCommand: control.stopCommand,
		// More games: the stop grace of games that save on SIGTERM. Absent
		// means the agent's default of 10 seconds.
		...(game.stopTimeoutSeconds === undefined
			? {}
			: { stopTimeoutSeconds: game.stopTimeoutSeconds }),
	};
	// Hung server detection: absent when off (older agents drop the field).
	const unresponsive = unresponsiveRuntime(
		unresponsiveAction(server.unresponsive)
	);
	if (unresponsive) {
		base.unresponsive = unresponsive;
	}
	if (!server.localPort) {
		return withCustomImage(base, server, options);
	}
	// The simulated game: its player limit and name come from the variables
	// the definition marks with a role, its console dialect from the family
	// of FAKE_GAME_ID.
	const maxPlayers = roleValue(game, variables, "max-players") ?? "20";
	const motd = roleValue(game, variables, "server-name");
	// The simulated game exits on its own stop command within the default
	// stop grace, and has no container to mount into.
	const {
		command: _command,
		extraMounts: _mounts,
		stopTimeoutSeconds: _grace,
		...simulated
	} = base;
	return {
		...simulated,
		env: {
			...env,
			FAKE_GAME_ID: game.id,
			FAKE_GAME_MAX_PLAYERS: maxPlayers,
			FAKE_GAME_PORT: String(server.localPort),
			...(motd ? { FAKE_GAME_MOTD: motd } : {}),
		},
		ports: [{ port: server.localPort, protocol: "tcp", public: true }],
		query: "minecraft",
		queryPort: server.localPort,
		startedPattern: FAKE_GAME_STARTED_PATTERN,
		stopCommand: "stop",
	};
}
