import type { BackupChangeTracker } from "./backup-changes";
import type { BackupManager } from "./backups";
import type { DatabaseManager } from "./databases/manager";
import type { FileManager } from "./fs";
import type { GameManager } from "./game";
import { withGrace } from "./grace";
import type { PlayerTracker } from "./players";
import type { RpcHandlers } from "./rpc";
import { searchFiles } from "./search";
import type { SftpServer } from "./sftp/server";
import type { HostShutdown } from "./shutdown";
import type { StatsCollector } from "./stats";
import type { UploadManager } from "./uploads";
import type { WorldManager } from "./worlds";

/** The subsystems the control plane's RPCs reach. */
export interface AgentRpcDeps {
	backupChanges: BackupChangeTracker;
	backups: BackupManager;
	databaseManager: DatabaseManager;
	files: FileManager;
	game: GameManager;
	players: PlayerTracker;
	sftpServer: SftpServer;
	shutdown: HostShutdown;
	stats: StatsCollector;
	uploads: UploadManager;
	worlds: WorldManager;
}

/**
 * One handler per RPC method of the protocol, each a thin call into its
 * subsystem. Long power and config actions run under {@link withGrace}.
 */
export function agentRpcHandlers(deps: AgentRpcDeps): RpcHandlers {
	const {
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
	} = deps;
	const ok = { ok: true } as const;
	return {
		"backup.changes": (p) => backupChanges.changes(p.scheduleId),
		"backup.create": (p) => backups.create(p.name, p.scheduleId),
		"backup.delete": (p) => backups.delete(p.id),
		"backup.fetch": (p) => backups.fetch(p),
		"backup.getExclude": () => backups.getExclude(),
		"backup.list": () => backups.list(),
		"backup.restore": (p) => withGrace(backups.restore(p.id), "backup.restore"),
		"backup.setExclude": (p) => backups.setExclude(p.settings),
		"backup.upload": (p) => backups.upload(p),
		"config.apply": (p) =>
			withGrace(game.applyConfig(p.config, p.restart), "config.apply"),
		"console.command": async (p) => {
			await game.sendCommand(p.command);
			players.invalidate();
			return ok;
		},
		"console.history": async (p) => ({ lines: game.console.history(p.lines) }),
		"database.create": (p) => databaseManager.create(p),
		"database.delete": (p) => databaseManager.delete(p),
		"database.list": () => databaseManager.list(),
		"database.loadDump": (p) => databaseManager.loadDump(p),
		"database.setPassword": (p) => databaseManager.setPassword(p),
		"fs.chmod": (p) => files.chmod(p.path, p.mode),
		"fs.compress": (p) => files.compress(p.paths, p.destination),
		"fs.copy": (p) => files.copy(p.from, p.to),
		"fs.delete": (p) => files.delete(p.paths),
		"fs.extract": (p) => files.extract(p.path, p.destination),
		"fs.list": (p) => files.list(p.path),
		"fs.mkdir": (p) => files.mkdir(p.path),
		"fs.pull": (p) => files.pull(p.path, p.url),
		"fs.readChunk": (p) => files.readChunk(p.path, p.offset, p.length),
		"fs.readText": (p) => files.readText(p.path),
		"fs.rename": (p) => files.rename(p.from, p.to),
		"fs.search": (p) => searchFiles(files, p),
		"fs.stat": (p) => files.stat(p.path),
		"fs.uploadAbort": (p) => uploads.abort(p.uploadId),
		"fs.uploadBegin": (p) => uploads.begin(p.path, p.size, p.streaming),
		"fs.uploadChunk": (p) => uploads.chunk(p.uploadId, p.offset, p.data),
		"fs.uploadEnd": (p) => uploads.end(p.uploadId, p.size),
		"fs.writeText": (p) => files.writeText(p.path, p.content, p.createOnly),
		"game.reinstall": (p) =>
			withGrace(game.reinstall(p.wipeData), "game.reinstall"),
		"host.cancelShutdown": () => shutdown.cancel(),
		"host.prepareShutdown": (p) => shutdown.prepare(p),
		"players.list": () => players.list(),
		"power.kill": async () => {
			await game.kill();
			return ok;
		},
		"power.restart": () => withGrace(game.restart(), "power.restart"),
		"power.start": () => withGrace(game.start(), "power.start"),
		"power.stop": () => withGrace(game.stop(), "power.stop"),
		"sftp.revoke": async (p) => ({ closed: sftpServer.revoke(p.userIds) }),
		"sftp.status": async () => sftpServer.status(),
		"status.get": async () => ({
			config: game.config,
			state: game.state,
			stats: stats.latest,
		}),
		"world.activate": (p) => worlds.activate(p.name),
		"world.delete": (p) => worlds.delete(p.name),
		"world.import": (p) => worlds.import(p.path, p.name, p.activate),
		"world.list": (p) => worlds.list(p.sizes),
		"world.reset": (p) => worlds.reset(p.name, p.seed),
	};
}
