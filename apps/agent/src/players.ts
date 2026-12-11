import { getGame } from "@alchemy/shared/games";
import {
	PLAYERS_MAX,
	type Player,
	type PlayersSnapshot,
} from "@alchemy/shared/players";
import type { GameRuntimeConfig, PowerState } from "@alchemy/shared/protocol";
import { PLAYERS_POLL_INTERVAL_MS } from "@alchemy/shared/protocol";
import type { ConsoleBuffer, LineCapture } from "./console";
import { createLogger } from "./log";
import {
	emptyPlayer,
	type ListReply,
	listReplyVerdict,
	mergeStatusRows,
	parseListReply,
	parseStatus,
	playersFromStatus,
	statusReplyVerdict,
} from "./players-parse";
import {
	type A2sInfo,
	type A2sPlayer,
	queryA2sInfo,
	queryA2sPlayers,
} from "./query/a2s";
import type { RuntimeDriver } from "./runtime/types";
import { queryTarget } from "./stats";

const log = createLogger("players");

/** Snapshots younger than this are served from cache. */
export const PLAYERS_CACHE_MS = 5000;
/** Console reply windows. */
const LIST_CAPTURE_MS = 3000;
const STATUS_CAPTURE_MS = 2000;
const STATUS_IDLE_MS = 300;
const RCON_TIMEOUT_MS = 5000;
const A2S_TIMEOUT_MS = 2000;
const FIRST_POLL_MS = 5000;
const LINE_SPLIT = /\r?\n/;
/**
 * `rcon-cli` runs inside the container and talks to RCON over loopback; the
 * RCON port is published on the VM's 127.0.0.1 only (v3 H2).
 */
export const RCON_LIST_COMMAND = [
	"rcon-cli",
	"--host",
	"127.0.0.1",
	"list",
	"uuids",
] as const;

/** The parts of the GameManager the tracker needs. */
export interface PlayerGame {
	readonly console: ConsoleBuffer;
	sendCommand: (
		command: string,
		options?: { internal?: boolean }
	) => Promise<void>;
	readonly state: PowerState;
}

export interface PlayerTrackerOptions {
	cacheMs?: number;
	config: () => GameRuntimeConfig | null;
	emit: (snapshot: PlayersSnapshot) => void;
	game: PlayerGame;
	pollIntervalMs?: number;
	/** Host for A2S queries (published ports on the VM). */
	queryHost?: string;
	runtime: Pick<RuntimeDriver, "exec" | "kind">;
}

function unsupported(): PlayersSnapshot {
	return {
		fetchedAt: Date.now(),
		max: 0,
		online: 0,
		players: [],
		source: "none",
		supported: false,
	};
}

/** Identity of a snapshot for change detection (names + counts). */
export function snapshotSignature(snapshot: PlayersSnapshot): string {
	return JSON.stringify([
		snapshot.supported,
		snapshot.online,
		snapshot.max,
		snapshot.players.map((p) => p.name).sort(),
	]);
}

function fromListReply(
	reply: ListReply,
	source: PlayersSnapshot["source"]
): PlayersSnapshot {
	return {
		fetchedAt: Date.now(),
		max: reply.max,
		// The header count is authoritative (names may be hidden by plugins).
		online: Math.max(reply.online, reply.players.length),
		players: reply.players,
		source,
		supported: true,
	};
}

/**
 * Snapshot of a `generic` game from its A2S answers: the named players with
 * score and time connected, and the count from A2S_INFO. Many games send
 * blank names (Valheim): those are left out, so the list is empty and only
 * the count is real. Unsupported when neither query answered.
 */
export function a2sSnapshot(
	info: A2sInfo | null,
	players: readonly A2sPlayer[] | null
): PlayersSnapshot {
	if (!(info || players)) {
		return unsupported();
	}
	const named = (players ?? [])
		.filter((player) => player.name.trim().length > 0)
		.slice(0, PLAYERS_MAX)
		.map((player) => ({
			...emptyPlayer(player.name),
			durationSeconds: player.durationSeconds,
			score: player.score,
		}));
	return {
		fetchedAt: Date.now(),
		max: info?.max ?? 0,
		online: info ? Math.max(0, info.players - info.bots) : named.length,
		players: named,
		source: "a2s",
		supported: true,
	};
}

/**
 * Produces player snapshots for the `players.list` RPC and pushes `players`
 * events when the list changes:
 *
 * - minecraft-java: `rcon-cli --host 127.0.0.1 list uuids` in the container (docker), else
 *   console `list uuids`;
 * - minecraft-bedrock: console `list` (two-line reply);
 * - the `source` family (tf2, cs2, gmod, l4d2): A2S_INFO + A2S_PLAYER,
 *   enriched with console `status` (userid / SteamID / ping); `status`
 *   alone when A2S is unavailable;
 * - the `generic` family with an A2S query (Rust, Valheim, Project
 *   Zomboid): A2S_INFO + A2S_PLAYER on the query port, see
 *   {@link a2sSnapshot}; the count alone when the game sends blank names;
 * - every other `generic` game: the unsupported snapshot.
 *
 * Console replies are captured hidden, so the periodic poll does not spam
 * the panel console.
 */
export class PlayerTracker {
	private readonly options: PlayerTrackerOptions;
	private readonly cacheMs: number;
	private readonly pollIntervalMs: number;
	private cached: PlayersSnapshot | null = null;
	/** {@link invalidate} was called since the cached snapshot was taken. */
	private stale = false;
	private inflight: Promise<PlayersSnapshot> | null = null;
	private lastSignature: string | null = null;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private running = false;

	constructor(options: PlayerTrackerOptions) {
		this.options = options;
		this.cacheMs = options.cacheMs ?? PLAYERS_CACHE_MS;
		this.pollIntervalMs = options.pollIntervalMs ?? PLAYERS_POLL_INTERVAL_MS;
	}

	/** The most recent snapshot (null before the first successful one). */
	get latest(): PlayersSnapshot | null {
		return this.cached;
	}

	/** Current players (cached for {@link PLAYERS_CACHE_MS}). Never throws. */
	list(): Promise<PlayersSnapshot> {
		const { cached } = this;
		if (
			cached &&
			!this.stale &&
			Date.now() - cached.fetchedAt < this.cacheMs &&
			cached.supported === (this.options.game.state === "running")
		) {
			return Promise.resolve(cached);
		}
		if (this.inflight === null) {
			// Commands sent after this point invalidate the new snapshot again.
			this.stale = false;
		}
		this.inflight ??= this.collect()
			.catch((error: unknown) => {
				log.warn("player list failed", error);
				return unsupported();
			})
			.then((snapshot) => {
				this.cached = snapshot;
				this.publish(snapshot);
				return snapshot;
			})
			.finally(() => {
				this.inflight = null;
			});
		return this.inflight;
	}

	/**
	 * Drop the cached snapshot: a console command from the panel (kick, ban,
	 * op, ...) may have changed the players, so the next {@link list}
	 * queries the game instead of serving a stale cache.
	 */
	invalidate(): void {
		this.stale = true;
	}

	start(): void {
		if (this.running) {
			return;
		}
		this.running = true;
		const tick = async () => {
			await this.list();
			if (this.running) {
				this.timer = setTimeout(tick, this.pollIntervalMs);
				this.timer.unref?.();
			}
		};
		this.timer = setTimeout(tick, Math.min(FIRST_POLL_MS, this.pollIntervalMs));
		this.timer.unref?.();
	}

	stop(): void {
		this.running = false;
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
	}

	private publish(snapshot: PlayersSnapshot): void {
		const signature = snapshotSignature(snapshot);
		if (signature === this.lastSignature) {
			return;
		}
		// Nothing to announce until the first supported snapshot.
		if (this.lastSignature === null && !snapshot.supported) {
			return;
		}
		this.lastSignature = signature;
		this.options.emit(snapshot);
	}

	private collect(): Promise<PlayersSnapshot> {
		const config = this.options.config();
		if (!config || this.options.game.state !== "running") {
			return Promise.resolve(unsupported());
		}
		// By family, not by game id: every Source game lists players like
		// TF2. A `generic` game lists what its A2S query answers; one without
		// a query (and a game this agent build does not know) has no list.
		switch (getGame(config.gameId)?.family) {
			case "minecraft-java":
				return this.javaPlayers();
			case "minecraft-bedrock":
				return this.consoleList("list");
			case "source":
				return this.sourcePlayers(config);
			case "generic":
				return this.genericPlayers(config);
			default:
				return Promise.resolve(unsupported());
		}
	}

	/** A2S only: these games take no console command for a player list. */
	private async genericPlayers(
		config: GameRuntimeConfig
	): Promise<PlayersSnapshot> {
		const port = config.query === "a2s" ? queryTarget(config) : null;
		if (port === null) {
			return unsupported();
		}
		const host = this.options.queryHost ?? "127.0.0.1";
		const [info, players] = await Promise.all([
			queryA2sInfo(host, port, A2S_TIMEOUT_MS),
			queryA2sPlayers(host, port, A2S_TIMEOUT_MS),
		]);
		return a2sSnapshot(info, players);
	}

	/** Send `command` and collect its (hidden) reply lines. */
	private async captureReply(
		command: string,
		capture: Omit<LineCapture, "hide" | "signal">
	): Promise<string[]> {
		const { game } = this.options;
		const abort = new AbortController();
		const reply = game.console.waitForLines({
			...capture,
			hide: true,
			signal: abort.signal,
		});
		try {
			await game.sendCommand(command, { internal: true });
		} catch (error) {
			abort.abort();
			log.debug("could not send player query", { command, error });
		}
		return await reply;
	}

	private async consoleList(command: string): Promise<PlayersSnapshot> {
		const lines = await this.captureReply(command, {
			accept: listReplyVerdict,
			timeoutMs: LIST_CAPTURE_MS,
		});
		const reply = parseListReply(lines);
		return reply ? fromListReply(reply, "console") : unsupported();
	}

	private async javaPlayers(): Promise<PlayersSnapshot> {
		const { runtime } = this.options;
		if (runtime.kind === "docker") {
			try {
				const result = await runtime.exec([...RCON_LIST_COMMAND], {
					timeoutMs: RCON_TIMEOUT_MS,
				});
				const reply =
					result.code === 0
						? parseListReply(result.stdout.split(LINE_SPLIT))
						: null;
				if (reply) {
					return fromListReply(reply, "rcon");
				}
				log.debug("rcon-cli list failed; using the console", {
					code: result.code,
				});
			} catch (error) {
				log.debug("rcon-cli unavailable; using the console", error);
			}
		}
		return this.consoleList("list uuids");
	}

	private async sourcePlayers(
		config: GameRuntimeConfig
	): Promise<PlayersSnapshot> {
		const host = this.options.queryHost ?? "127.0.0.1";
		const port = config.query === "a2s" ? queryTarget(config) : null;
		const [info, a2sPlayers, statusLines] = await Promise.all([
			port === null ? null : queryA2sInfo(host, port, A2S_TIMEOUT_MS),
			port === null ? null : queryA2sPlayers(host, port, A2S_TIMEOUT_MS),
			this.captureReply("status", {
				accept: statusReplyVerdict,
				idleMs: STATUS_IDLE_MS,
				timeoutMs: STATUS_CAPTURE_MS,
			}),
		]);
		const status = parseStatus(statusLines);
		const hasStatus = status.rows.length > 0 || status.humans !== null;
		const infoOnline = info ? Math.max(0, info.players - info.bots) : null;
		let players: Player[];
		let source: PlayersSnapshot["source"];
		if (a2sPlayers) {
			players = mergeStatusRows(
				a2sPlayers.map((p) => ({
					...emptyPlayer(p.name),
					durationSeconds: p.durationSeconds,
					score: p.score,
				})),
				status.rows
			);
			source = "a2s";
		} else if (hasStatus) {
			players = playersFromStatus(status.rows);
			source = "console";
		} else if (info) {
			players = [];
			source = "a2s";
		} else {
			return unsupported();
		}
		return {
			fetchedAt: Date.now(),
			max: info?.max ?? status.max ?? 0,
			online: infoOnline ?? status.humans ?? players.length,
			players,
			source,
			supported: true,
		};
	}
}
