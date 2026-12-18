import { mkdir } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { AgentFeature } from "@alchemy/shared/agent-features";
import { DISK_FULL_PERCENT } from "@alchemy/shared/disk";
import type {
	ControlToAgentMessage,
	GameRuntimeConfig,
} from "@alchemy/shared/protocol";
import {
	AGENT_CONNECT_PATH,
	AGENT_PROTOCOL_VERSION,
	GAME_NETWORK_SUBNET,
	PLAYERS_POLL_INTERVAL_MS,
} from "@alchemy/shared/protocol";
import { agentRpcHandlers } from "./agent-rpc";
import { BackupChangeTracker } from "./backup-changes";
import { BackupManager } from "./backups";
import { type AgentConfigShape as AgentConfig, tunnelUrl } from "./config";
import { findCrashReport } from "./crash-report";
import { growDataVolume, hardenDataVolume } from "./data-volume";
import { DockerDatabaseDriver } from "./databases/docker-driver";
import { ownedDumpFiles } from "./databases/dump-files";
import { DatabaseManager } from "./databases/manager";
import { SimulatedDatabaseDriver } from "./databases/simulated-driver";
import { DiskMonitor } from "./disk";
import { FileManager } from "./fs";
import { GameManager } from "./game";
import { checkEgress, checkSnat, HealthReporter, readSnatIpv4 } from "./health";
import { configureLog, createLogger, registerSecret } from "./log";
import { discoverPublicIps } from "./metadata";
import { parseOwner } from "./owner";
import { isWithin, setHiddenNames } from "./paths";
import { PlayerTracker } from "./players";
import { dispatchRpc } from "./rpc";
import { createDriver, runtimeFeatures } from "./runtime/create-driver";
import { SftpServer } from "./sftp/server";
import { HostShutdown } from "./shutdown";
import { StatsCollector } from "./stats";
import { Tunnel } from "./tunnel";
import { UnresponsiveDetector } from "./unresponsive";
import { UploadManager } from "./uploads";
import { AGENT_BUILD_ID } from "./version";
import { VOLUME_MOUNT_PATH, waitForVolume } from "./volume";
import { WorldManager } from "./worlds";

const log = createLogger("agent");

/**
 * Capabilities this agent build implements, sent in `hello.features`. Only
 * list a feature of `AGENT_FEATURES` once it is implemented: the control
 * plane gates RPCs, config fields and expected events on this list.
 */
export const ADVERTISED_FEATURES: readonly AgentFeature[] = [
	"players",
	"extract-guard",
	"streaming-upload",
	"disk-events",
	"owned-reads",
	"hardened-runtime",
	"offsite-backups",
	"worlds",
	"sftp",
	"agent-health",
	"agent-requests",
	"prepare-shutdown",
	"crash-report",
	"fs-search",
	"stop-timeout",
	"extra-mounts",
	"backup-exclude",
	"backup-changes",
	"hung-detect",
	"databases",
	"players-a2s",
];

export interface Agent {
	readonly backups: BackupManager;
	readonly files: FileManager;
	readonly game: GameManager;
	readonly health: HealthReporter;
	readonly players: PlayerTracker;
	readonly sftp: SftpServer;
	/** Stop the game gracefully, close the tunnel and release resources. */
	shutdown: () => Promise<void>;
	readonly tunnel: Tunnel;
	readonly worlds: WorldManager;
}

/**
 * Databases add-on: engine data, secrets and state live in a root only
 * folder beside the game data dir, on the same volume, so they follow
 * sleep, wake and plan changes and the game cannot read them.
 */
export function databasesRootDir(config: Pick<AgentConfig, "dataDir">): string {
	return join(dirname(config.dataDir), "databases");
}

/** Wire every subsystem together and connect the tunnel. */
export async function startAgent(config: AgentConfig): Promise<Agent> {
	configureLog(config.logLevel, config.serverId);
	registerSecret(config.token);
	setHiddenNames(config.hiddenNames);
	if (config.runtime === "systemd") {
		// The config refuses a systemd agent without AGENT_HIDDEN_NAMES; an
		// explicit "none" gets here with nothing hidden, so say it loudly.
		if (config.hiddenNames.length === 0) {
			log.error(
				'adopted server with AGENT_HIDDEN_NAMES="none": no file is protected from the file manager, search, archives or backups'
			);
		} else {
			log.info("protected file names set", {
				count: config.hiddenNames.length,
			});
		}
	}
	await waitForVolume([config.dataDir, config.backupDir]);
	await growDataVolume(config).catch((error) =>
		log.warn("volume filesystem grow failed", error)
	);
	await mkdir(config.dataDir, { recursive: true });
	await mkdir(config.backupDir, { recursive: true });
	await mkdir(config.stateDir, { mode: 0o700, recursive: true });
	await hardenDataVolume(config).catch((error) =>
		log.warn("volume mount hardening failed", error)
	);

	// Late-bound so subsystems can emit before the tunnel exists.
	let tunnel: Tunnel | null = null;
	// Late-bound: hung server detection watches state and backup events.
	let unresponsive: UnresponsiveDetector | null = null;
	const emit: ConstructorParameters<typeof GameManager>[0]["emit"] = (
		event
	) => {
		unresponsive?.observe(event);
		tunnel?.sendEvent(event);
	};

	// Late-bound: the manager needs the game's file owner (the config owns it).
	let databases: DatabaseManager | null = null;
	const driver = createDriver(config, {
		afterCreate: () => databases?.attachGame() ?? Promise.resolve(),
	});
	const disk = new DiskMonitor({ dir: config.dataDir, emit });
	// Late-bound: the SFTP listener follows `GameRuntimeConfig.sftp` (v4 F9).
	let sftp: SftpServer | null = null;
	// Late-bound (v6 M1): no listener while the host is shutting down.
	let hostShutdown: HostShutdown | null = null;
	const applySftp = (runtime: GameRuntimeConfig["sftp"]) => {
		// #55: an adopted server's host has no Alchemy SFTP listener.
		if (hostShutdown?.active || config.runtime === "systemd") {
			return Promise.resolve();
		}
		return (sftp?.apply(runtime) ?? Promise.resolve()).catch((error) =>
			log.error("failed to apply the SFTP settings", error)
		);
	};
	const game: GameManager = new GameManager({
		// v7 P1: read as the game's file owner (late-bound: the config owns it).
		crashReport: () =>
			findCrashReport({
				dataDir: config.dataDir,
				owner: parseOwner(game.config?.fileOwner),
			}),
		dataDir: config.dataDir,
		driver,
		emit,
		onConfig: (next) => {
			applySftp(next?.sftp);
		},
		pidFile: config.e2ePidFile,
		queryHost: config.queryHost ?? undefined,
		stateDir: config.stateDir,
	});
	const players = new PlayerTracker({
		config: () => game.config,
		emit: (snapshot) => emit({ event: "players", players: snapshot }),
		game,
		queryHost: config.queryHost ?? undefined,
		runtime: driver,
	});
	const owner = () => parseOwner(game.config?.fileOwner);
	const files = new FileManager(config.dataDir, owner, {
		disk,
		// #88: an adopted server's game folder keeps the owner its host gave it.
		keepRootOwner: config.runtime === "systemd",
		// v6 L15: fs.pull never reaches this VM, its Floating IP or the game network.
		pullGuard: {
			blockedCidrs: [GAME_NETWORK_SUBNET],
			selfAddresses: async () => {
				const [ips, floating] = await Promise.all([
					discoverPublicIps(config.metadataUrl),
					readSnatIpv4().catch(() => null),
				]);
				return [ips.ipv4, ips.ipv6, floating];
			},
		},
	});
	const uploads = new UploadManager(files);
	const databasesRoot = databasesRootDir(config);
	// Docker on a game VM; simulated where the game is a plain process
	// (previews with the local provisioner have no Docker).
	const databaseManager = new DatabaseManager({
		driver:
			config.runtime === "docker"
				? new DockerDatabaseDriver({ rootDir: databasesRoot })
				: new SimulatedDatabaseDriver({ rootDir: databasesRoot }),
		files: ownedDumpFiles(config.dataDir, owner),
		rootDir: databasesRoot,
	});
	databases = databaseManager;
	const backups = new BackupManager({
		allowInsecureTransfers: config.allowInsecureBackupUrls,
		backupDir: config.backupDir,
		beforeArchive: () => databaseManager.dumpAll(),
		dataDir: config.dataDir,
		disk,
		emit,
		game,
		owner,
		reserveVolumeShare: isWithin(config.backupDir, VOLUME_MOUNT_PATH),
	});
	const stats = new StatsCollector({
		disk,
		emit,
		game,
		intervalMs: config.statsIntervalMs,
		// Games without a query protocol (Bedrock) count players from the
		// tracker's console polls, so idle hibernation works for them too.
		playerCounts: () => {
			const { latest } = players;
			const fresh =
				latest?.supported === true &&
				Date.now() - latest.fetchedAt < 2 * PLAYERS_POLL_INTERVAL_MS;
			return fresh ? { max: latest.max, online: latest.online } : null;
		},
		queryHost: config.queryHost ?? undefined,
	});
	// Parity gap 5: "only if something changed" backup steps.
	const backupChanges = new BackupChangeTracker({
		dataDir: config.dataDir,
		game,
		idleSince: () => stats.idleStartedAt,
		listBackups: () => backups.list(),
		owner,
		stateFile: join(config.backupDir, "backup-changes.state"),
	});

	const worlds = new WorldManager({
		files,
		game: {
			get config() {
				return game.config;
			},
			exclusive: (fn) => game.exclusive(() => fn()),
			get isRunning() {
				return game.isRunning;
			},
		},
	});
	const sftpServer = new SftpServer({
		authenticate: (params) => {
			if (!tunnel) {
				return Promise.reject(new Error("tunnel not started"));
			}
			return tunnel.request("sftp.auth", params);
		},
		canAuthenticate: () => tunnel?.supportsRequests ?? false,
		dataDir: config.dataDir,
		diskFull: () => (disk.latest?.usedPct ?? 0) >= DISK_FULL_PERCENT,
		keyDir: config.sftpHostKeyDir,
		onChange: () => {
			backupChanges.noteChange();
			health.changed();
		},
		owner,
	});
	const health = new HealthReporter({
		egress: () => checkEgress({ runtime: config.runtime }),
		emit: (event) => emit(event),
		sftp: () => {
			if (!sftpServer.available) {
				return null;
			}
			const status = sftpServer.status();
			return status.listening || game.config?.sftp?.enabled ? status : null;
		},
		snat: () => checkSnat({ runtime: config.runtime }),
	});
	const sftpAvailable = await sftpServer.init();
	sftp = sftpServer;
	const features = runtimeFeatures(config.runtime, ADVERTISED_FEATURES).filter(
		(feature) => feature !== "sftp" || sftpAvailable
	);

	const shutdown = new HostShutdown({
		afterRemount: () => hardenDataVolume(config),
		dataDir: config.dataDir,
		resume: async () => {
			await databaseManager.startAll();
			game.resumeAfterHostShutdown();
			health.start();
			stats.start();
			players.start();
			uploads.startTempSweeper();
			await applySftp(game.config?.sftp);
			health.changed();
		},
		runtime: config.runtime,
		// The engines keep their data on the volume: stop them before it is unmounted.
		stopGame: async () => {
			const stopped = await game.prepareHostShutdown();
			await databaseManager.stopAll();
			return stopped;
		},
		suspend: async () => {
			players.stop();
			stats.stop();
			health.stop();
			await Promise.all([
				sftpServer
					.close()
					.catch((error) =>
						log.warn("could not close the SFTP listener", error)
					),
				uploads.suspend(),
			]);
		},
	});
	hostShutdown = shutdown;
	unresponsive = new UnresponsiveDetector({
		config: () => game.config,
		emit: (event) => emit(event),
		paused: () => shutdown.active,
		restart: (decide) => game.restartUnresponsive(decide),
		snapshot: () => players.latest,
		state: () => game.state,
	});

	// v6 M1: mutating RPCs answer `busy` while the host is shutting down.
	const guardedHandlers = shutdown.guard(
		backupChanges.track(
			agentRpcHandlers({
				backupChanges,
				backups,
				databaseManager,
				files,
				game,
				players,
				sftpServer,
				shutdown,
				stats,
				uploads,
				worlds,
			})
		)
	);

	const handleMessage = (message: ControlToAgentMessage) => {
		switch (message.type) {
			case "ping":
				tunnel?.send({ ts: message.ts, type: "pong" });
				return;
			case "welcome":
				if (message.protocolVersion !== AGENT_PROTOCOL_VERSION) {
					log.warn("protocol version mismatch", {
						agent: AGENT_PROTOCOL_VERSION,
						control: message.protocolVersion,
					});
				}
				tunnel?.markHealthy();
				tunnel?.sendEvent({ event: "state", state: game.state });
				disk.announce();
				// The listener depends on this control plane's features (v4).
				applySftp(message.config.sftp).then(() => health.announce());
				game
					.onWelcome(message.config)
					.catch((error) => log.error("failed to apply welcome config", error));
				return;
			case "rpc":
				dispatchRpc(guardedHandlers, message.method, message.params, {
					op: message.id,
					requestId: message.requestId,
				}).then(
					(outcome) => {
						tunnel?.send(
							outcome.ok
								? {
										id: message.id,
										ok: true,
										result: outcome.result,
										type: "rpc_result",
									}
								: {
										error: outcome.error,
										id: message.id,
										ok: false,
										type: "rpc_result",
									}
						);
					},
					(error) => log.error("rpc dispatch crashed", error)
				);
				return;
			default:
				return;
		}
	};

	tunnel = new Tunnel({
		buildHello: async () => {
			const [ips, egress] = await Promise.all([
				discoverPublicIps(config.metadataUrl),
				health.checkNow(),
			]);
			return {
				agentVersion: config.agentVersion,
				...(AGENT_BUILD_ID ? { buildId: AGENT_BUILD_ID } : {}),
				egress,
				features: [...features],
				hostname: hostname(),
				protocolVersion: AGENT_PROTOCOL_VERSION,
				publicIpv4: ips.ipv4,
				publicIpv6: ips.ipv6,
				serverId: config.serverId,
				snat: health.snat,
				state: game.state,
				type: "hello",
			};
		},
		onInvalidRpc: (id, message) => {
			tunnel?.send({
				error: { code: "invalid_params", message },
				id,
				ok: false,
				type: "rpc_result",
			});
		},
		onMessage: handleMessage,
		serverId: config.serverId,
		token: config.token,
		url: tunnelUrl(config.controlPlaneUrl, AGENT_CONNECT_PATH),
	});

	await backups.init();
	// Engines first, so a plugin finds its database when the game starts.
	await databaseManager.init();
	// Re-attach to a surviving game; the autostart waits for the first
	// welcome unless the saved config says starts are not paused (F1).
	await game.init();
	tunnel.start();
	health.start();
	stats.start();
	players.start();
	unresponsive.start();
	uploads.startTempSweeper();
	// #55: follow an adopted unit its operator starts outside Alchemy.
	const reattach =
		config.runtime === "systemd"
			? setInterval(() => game.reattach().catch(() => false), 15_000)
			: undefined;
	log.info("agent started", {
		dataDir: config.dataDir,
		runtime: config.runtime,
		serverId: config.serverId,
		version: config.agentVersion,
	});

	let shutdownPromise: Promise<void> | null = null;
	const activeTunnel = tunnel;
	return {
		backups,
		files,
		game,
		health,
		players,
		sftp: sftpServer,
		shutdown: () => {
			shutdownPromise ??= (async () => {
				log.info("shutting down");
				clearInterval(reattach);
				stats.stop();
				players.stop();
				unresponsive?.stop();
				health.stop();
				await sftpServer.close().catch(() => undefined);
				try {
					await game.shutdown();
				} catch (error) {
					log.error("failed to stop game cleanly", error);
				}
				await uploads.close().catch(() => undefined);
				game.console.flush();
				await game.settled();
				// Give the final state/console events a moment to leave the socket.
				await new Promise((resolve) => setTimeout(resolve, 200));
				activeTunnel.stop();
			})();
			return shutdownPromise;
		},
		tunnel: activeTunnel,
		worlds,
	};
}
