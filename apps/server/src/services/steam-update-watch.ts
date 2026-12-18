import { isAdopted } from "@alchemy/db/adopted";
import {
	GameServer,
	type GameServerDoc,
} from "@alchemy/db/models/game-server.model";
import type { GameId } from "@alchemy/shared/games";
import {
	STEAM_UPDATE_PROFILES,
	type SteamUpdateDetected,
	type SteamUpdatePolicySettings,
	type SteamUpdateProfile,
	steamDetectionSupported,
	steamPolicySettings,
	steamUpdatePending,
	steamUpdateProfile,
	steamWarningText,
} from "@alchemy/shared/steam-updates";

import { createLogger, errorMessage } from "../lib/logger";
import { tryWithLease } from "../lib/server-action-lock";
import type { AppDeps } from "../types";
import { logActivity } from "./activity";
import {
	parseSteamInfVersion,
	type SteamCheckResult,
	SteamUpdateChecker,
} from "./steam-update-check";
import { decideSteamUpdate } from "./steam-update-policy";
import {
	chatCommand,
	playersOnline,
	takeRestartSignal,
	toDate,
} from "./steam-update-signals";
import {
	requestSteamUpdate,
	type SteamUpdateDeps,
	setSettingsFields,
} from "./steam-updates";

/**
 * #93: game update detection and the owner's update policy.
 *
 * Every API instance watches the servers whose agent is connected to it
 * (players and the console are known only there). Every
 * {@link WATCH_INTERVAL_MS} it carries out the policy of servers with a
 * detected update (warnings, the update); every {@link POLL_INTERVAL_MS}
 * per server it reads the installed build from the game's `steam.inf`
 * (`fs.readText`, the panel's file route) and asks Steam whether it is
 * current, one check per (app, build) shared by all servers on it. A
 * "MasterRequestRestart" console line is a detection too.
 *
 * Each server's step runs under a short `platform_locks` lease, and the
 * state (detection, deadline, warnings sent) is stored on the server, so
 * an API restart or a second instance neither repeats a warning nor
 * restarts twice. The update itself is "Update now" (`requestSteamUpdate`,
 * with its guards). Adopted servers only get the detection recorded.
 */

const log = createLogger("steam-update-watch");

export const WATCH_INTERVAL_MS = 30_000;
export const POLL_INTERVAL_MS = 5 * 60_000;
const LEASE_MS = 60_000;
/** No second automatic update for the same build within this time. */
export const AUTO_UPDATE_COOLDOWN_MS = 60 * 60_000;

export interface SteamWatchDeps extends SteamUpdateDeps {
	bus: SteamUpdateDeps["bus"] & Pick<AppDeps["bus"], "getPlayers" | "getStats">;
	hub: SteamUpdateDeps["hub"] & Pick<AppDeps["hub"], "connectedServerIds">;
	store: SteamUpdateDeps["store"] & Pick<AppDeps["store"], "findById">;
}

/** Game ids with detection (a Steam check or the console signal). */
const DETECTED_GAMES = Object.entries(STEAM_UPDATE_PROFILES)
	.filter(([, profile]) => steamDetectionSupported(profile))
	.map(([gameId]) => gameId as GameId);

class LeaseHeld extends Error {}

export class SteamUpdateWatch {
	private readonly deps: SteamWatchDeps;
	private readonly checker: SteamUpdateChecker;
	/** When each server's build was last read (this instance's servers). */
	private readonly polledAt = new Map<string, number>();
	private timer: ReturnType<typeof setInterval> | null = null;
	private running = false;

	constructor(deps: SteamWatchDeps, checker = new SteamUpdateChecker()) {
		this.deps = deps;
		this.checker = checker;
	}

	start(): () => void {
		const tick = () => {
			this.tick().catch((error) =>
				log.error("steam update watch failed", { error: errorMessage(error) })
			);
		};
		this.timer = setInterval(tick, WATCH_INTERVAL_MS);
		this.timer.unref?.();
		tick();
		return () => {
			if (this.timer) {
				clearInterval(this.timer);
				this.timer = null;
			}
		};
	}

	/** One pass over the servers connected to this instance. */
	async tick(now = new Date()): Promise<void> {
		if (this.running) {
			return;
		}
		this.running = true;
		try {
			const ids = this.deps.hub.connectedServerIds();
			if (ids.length === 0 || DETECTED_GAMES.length === 0) {
				return;
			}
			const servers = await GameServer.find({
				_id: { $in: ids },
				desiredState: { $ne: "deleted" },
				gameId: { $in: DETECTED_GAMES },
			}).exec();
			const seen = new Set(servers.map((server) => server._id.toString()));
			for (const id of this.polledAt.keys()) {
				if (!seen.has(id)) {
					this.polledAt.delete(id);
				}
			}
			for (const server of servers) {
				await this.step(server, now);
			}
		} finally {
			this.running = false;
		}
	}

	private async step(server: GameServerDoc, now: Date): Promise<void> {
		const serverId = server._id.toString();
		try {
			await tryWithLease(
				`steam-update:${serverId}`,
				LEASE_MS,
				async () => {
					// Read again under the lease: another instance may have acted.
					const fresh = await this.deps.store.findById(serverId);
					if (fresh) {
						await this.watchServer(fresh, now);
					}
				},
				() => {
					throw new LeaseHeld();
				}
			);
		} catch (error) {
			if (!(error instanceof LeaseHeld)) {
				log.warn("steam update step failed", {
					error: errorMessage(error),
					serverId,
				});
			}
		}
	}

	/** Detect, then carry out the policy for one server. */
	async watchServer(server: GameServerDoc, now: Date): Promise<void> {
		const profile = steamUpdateProfile(server.gameId);
		if (!(profile && steamDetectionSupported(profile))) {
			return;
		}
		const detected = await this.detect(server, profile, now);
		if (detected) {
			await this.execute(detected, profile, now);
		}
	}

	/** Returns the server as stored after detection. */
	private async detect(
		server: GameServerDoc,
		profile: SteamUpdateProfile,
		now: Date
	): Promise<GameServerDoc> {
		const serverId = server._id.toString();
		const settings = server.steamUpdates ?? null;
		const signal = takeRestartSignal(serverId);
		const polled = this.polledAt.get(serverId) ?? 0;
		const pollDue = now.getTime() - polled >= POLL_INTERVAL_MS - 5000;
		let installed: string | null = settings?.installedVersion ?? null;
		let result: SteamCheckResult | null = null;
		if (profile.versionCheck && (pollDue || signal)) {
			this.polledAt.set(serverId, now.getTime());
			installed = await this.readInstalled(serverId, profile.versionCheck.file);
			if (installed) {
				result = await this.checker.check(
					profile.versionCheck.appId,
					installed,
					now.getTime()
				);
			}
		}
		let current = server;
		if (result || installed !== (settings?.installedVersion ?? null)) {
			current = await setSettingsFields(this.deps, current, {
				installedVersion: installed,
				...(result ? { lastCheckedAt: now } : {}),
			});
		}
		// An update is under way: the old build is still installed until the
		// start finishes, which is not a new detection.
		if (steamUpdatePending(current.steamUpdates)) {
			return current;
		}
		if (result?.upToDate && !signal) {
			return await this.clearDetected(current);
		}
		if (result && !result.upToDate) {
			return await this.markDetected(current, {
				detectedAt: now,
				installedVersion: installed,
				latestVersion: result.latestVersion,
			});
		}
		if (signal && profile.masterRestartLine) {
			return await this.markDetected(current, {
				detectedAt: signal,
				installedVersion: installed,
				latestVersion: "",
			});
		}
		return current;
	}

	private async readInstalled(
		serverId: string,
		file: string
	): Promise<string | null> {
		try {
			const { content } = await this.deps.hub.call(serverId, "fs.readText", {
				path: file,
			});
			return parseSteamInfVersion(content);
		} catch (error) {
			log.debug("steam.inf not read", {
				error: errorMessage(error),
				serverId,
			});
			return null;
		}
	}

	/** The installed build is current: forget an update found before. */
	private async clearDetected(server: GameServerDoc): Promise<GameServerDoc> {
		const settings = server.steamUpdates;
		if (!settings?.detected || steamUpdatePending(settings)) {
			return server;
		}
		return await setSettingsFields(this.deps, server, {
			detected: null,
			scheduledFor: null,
			warned: [],
		});
	}

	/**
	 * Record an update found. A newer build than the one already waiting
	 * keeps the first `detectedAt`, so a deadline does not move.
	 */
	private async markDetected(
		server: GameServerDoc,
		found: SteamUpdateDetected
	): Promise<GameServerDoc> {
		const previous = server.steamUpdates?.detected ?? null;
		if (
			previous &&
			(previous.latestVersion === found.latestVersion || !found.latestVersion)
		) {
			return server;
		}
		const updated = await setSettingsFields(this.deps, server, {
			detected: previous
				? { ...found, detectedAt: previous.detectedAt }
				: found,
		});
		if (!previous) {
			const build = found.latestVersion
				? ` (build ${found.latestVersion})`
				: "";
			await logActivity({
				message: `Game update found${build}`,
				metadata: {
					installedVersion: found.installedVersion,
					latestVersion: found.latestVersion || null,
					policy: steamPolicySettings(server.steamUpdates).policy,
				},
				serverId: server._id.toString(),
				type: "steam_updates.detected",
			});
		}
		return updated;
	}

	/** Carry out the owner's policy for a detected update. */
	private async execute(
		server: GameServerDoc,
		profile: SteamUpdateProfile,
		now: Date
	): Promise<void> {
		const settings = server.steamUpdates;
		const detected = settings?.detected;
		if (!(settings && detected)) {
			return;
		}
		// Adopted servers: their machine is not ours to restart.
		if (isAdopted(server) || steamUpdatePending(settings)) {
			return;
		}
		if (
			server.suspendedAt ||
			server.desiredState !== "running" ||
			server.status !== "active"
		) {
			return;
		}
		const policy = steamPolicySettings(settings);
		if (policy.policy === "manual") {
			return;
		}
		const last = settings.lastAutoUpdate;
		const lastAt = toDate(last?.at);
		if (
			last &&
			lastAt &&
			last.latestVersion === detected.latestVersion &&
			now.getTime() - lastAt.getTime() < AUTO_UPDATE_COOLDOWN_MS
		) {
			// The last automatic update did not bring this build: leave it to
			// the owner instead of restarting in a loop.
			return;
		}
		if (server.powerState !== "running") {
			// Not running: the next start updates (or "starting": next pass).
			if (server.powerState !== "starting") {
				await this.update(server, detected, now, "stopped");
			}
			return;
		}
		const action = decideSteamUpdate({
			canWarn: Boolean(profile.chatCommand),
			detectedAt: toDate(detected.detectedAt) ?? now,
			mapChanged: false,
			now,
			playersOnline: playersOnline(this.deps.bus, server._id.toString()),
			scheduledFor: toDate(settings.scheduledFor),
			settings: policy,
			warned: settings.warned ?? [],
		});
		switch (action.type) {
			case "none":
				return;
			case "wait":
				await this.storeDeadline(server, action.scheduledFor);
				return;
			case "warn":
				await this.warn(server, profile, action, policy);
				return;
			case "update":
				await this.update(server, detected, now, action.reason);
				return;
			default:
				return;
		}
	}

	private async storeDeadline(
		server: GameServerDoc,
		deadline: Date | null
	): Promise<void> {
		const stored = toDate(server.steamUpdates?.scheduledFor);
		if ((stored?.getTime() ?? null) === (deadline?.getTime() ?? null)) {
			return;
		}
		await setSettingsFields(this.deps, server, { scheduledFor: deadline });
	}

	/** Send one warning; the stored `warned` list makes it once only. */
	private async warn(
		server: GameServerDoc,
		profile: SteamUpdateProfile,
		action: {
			last: boolean;
			marks: number[];
			minutes: number;
			scheduledFor: Date;
		},
		policy: SteamUpdatePolicySettings
	): Promise<void> {
		const serverId = server._id.toString();
		const smallest = Math.min(...action.marks);
		const claimed = await this.deps.store.update(
			serverId,
			{
				$addToSet: { "steamUpdates.warned": { $each: action.marks } },
				$set: { "steamUpdates.scheduledFor": action.scheduledFor },
			},
			{ "steamUpdates.warned": { $ne: smallest } }
		);
		if (!claimed) {
			return;
		}
		const command = chatCommand(
			profile,
			steamWarningText(policy, action.minutes, action.last)
		);
		if (!command) {
			return;
		}
		await this.deps.hub
			.call(serverId, "console.command", { command })
			.catch((error) =>
				log.debug("update warning not sent", {
					error: errorMessage(error),
					serverId,
				})
			);
	}

	/** "Update now" with its guards; clears the detection once it started. */
	private async update(
		server: GameServerDoc,
		detected: SteamUpdateDetected,
		now: Date,
		reason: string
	): Promise<void> {
		const serverId = server._id.toString();
		let restarting = false;
		try {
			({ restarting } = await requestSteamUpdate(this.deps, server, now));
		} catch (error) {
			// Suspended, starts paused, being deleted: try again next pass.
			log.debug("automatic update refused", {
				error: errorMessage(error),
				serverId,
			});
			return;
		}
		const updated = (await this.deps.store.findById(serverId)) ?? server;
		await setSettingsFields(this.deps, updated, {
			lastAutoUpdate: { at: now, latestVersion: detected.latestVersion },
			...(restarting ? { detected: null, scheduledFor: null, warned: [] } : {}),
		});
		const build = detected.latestVersion
			? ` (build ${detected.latestVersion})`
			: "";
		await logActivity({
			message: restarting
				? `Game update${build}: restarting the server to update`
				: `Game update${build} planned for the next start`,
			metadata: { latestVersion: detected.latestVersion || null, reason },
			serverId,
			type: "steam_updates.auto_requested",
		});
	}
}

/** Start the watch; returns its stop function. */
export function startSteamUpdateWatch(deps: SteamWatchDeps): () => void {
	return new SteamUpdateWatch(deps).start();
}
