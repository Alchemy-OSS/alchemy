import type { GameRuntimeConfig, PowerState } from "@alchemy/shared/protocol";
import { createLogger } from "./log";
import { type A2sInfo, queryA2sInfo } from "./query/a2s";
import { queryTarget } from "./stats";

const log = createLogger("started-by-query");

/** How often a starting game is asked for A2S_INFO. */
export const STARTED_QUERY_INTERVAL_MS = 5000;
const STARTED_QUERY_TIMEOUT_MS = 2000;
export const STARTED_BY_QUERY_REASON = "the game answered its server query";

/** What the watch needs of the GameManager. */
export interface StartingGame {
	readonly config: GameRuntimeConfig | null;
	markRunning: (reason?: string) => void;
	readonly state: PowerState;
}

export interface StartedByQueryOptions {
	host?: string;
	intervalMs?: number;
	/** A2S_INFO request (tests); resolves null when there is no answer. */
	query?: (
		host: string,
		port: number,
		timeoutMs: number
	) => Promise<A2sInfo | null>;
}

/**
 * Marks a starting game `running` as soon as it answers A2S_INFO, for games
 * whose query protocol is A2S. srcds (Garry's Mod, Left 4 Dead 2, Team
 * Fortress 2) block-buffers stdout without a TTY, so the Steam lines of the
 * started pattern reach the log late or never (3 Dec boot test: Garry's Mod
 * answered the query while its log stopped before the map), and the run sat
 * in `starting` until the five minute fallback. An answer to the query is
 * the same signal the pattern stands for: the server is up for players.
 */
export class StartedByQuery {
	private readonly game: StartingGame;
	private readonly host: string;
	private readonly intervalMs: number;
	private readonly query: NonNullable<StartedByQueryOptions["query"]>;
	/** Bumped by each watch, so the loop of an older run ends. */
	private run = 0;

	constructor(game: StartingGame, options: StartedByQueryOptions = {}) {
		this.game = game;
		this.host = options.host ?? "127.0.0.1";
		this.intervalMs = options.intervalMs ?? STARTED_QUERY_INTERVAL_MS;
		this.query = options.query ?? queryA2sInfo;
	}

	/**
	 * Call when a run enters `starting`. Asks every interval until the game
	 * answers or leaves `starting` (started line, fallback, exit, stop).
	 */
	watch(): void {
		this.run += 1;
		const { run } = this;
		const current = () => run === this.run && this.game.state === "starting";
		const tick = async () => {
			const { config } = this.game;
			const port = config?.query === "a2s" ? queryTarget(config) : null;
			if (!current() || port === null) {
				return;
			}
			const info = await this.query(this.host, port, STARTED_QUERY_TIMEOUT_MS);
			if (!current()) {
				return;
			}
			if (info) {
				this.game.markRunning(STARTED_BY_QUERY_REASON);
				return;
			}
			schedule();
		};
		const schedule = () => {
			setTimeout(() => {
				tick().catch((error) => log.warn("started query failed", error));
			}, this.intervalMs).unref();
		};
		schedule();
	}
}
