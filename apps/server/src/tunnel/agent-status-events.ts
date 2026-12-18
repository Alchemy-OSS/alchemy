import { GameServer } from "@alchemy/db/models/game-server.model";
import { DISK_FULL_PERCENT, type DiskEvent } from "@alchemy/shared/disk";
import type { AgentHealthEvent } from "@alchemy/shared/protocol";

import { createLogger } from "../lib/logger";
import type { ServerBus } from "../realtime/bus";
import { logActivity } from "../services/activity";
import { noteSteamConsoleLines } from "../services/steam-update-signals";
import type { TunnelHub } from "./hub";

/**
 * Agent events that only update what the control plane knows about a
 * server: disk levels (with activity on changes), egress, SNAT and SFTP
 * health, and the Minecraft version the world last ran with.
 */

const log = createLogger("tunnel.hooks");
const STARTING_VERSION = /Starting minecraft server version ([\w.+-]{1,32})/;

export interface AgentStatusDeps {
	bus: Pick<ServerBus, "setDisk">;
	getHub: () => Pick<TunnelHub, "hasFeature">;
}

export function createAgentStatusHandlers(deps: AgentStatusDeps) {
	const { bus } = deps;
	/** Last disk level reported per server (activity only on changes). */
	const diskLevels = new Map<string, DiskEvent["level"]>();

	const onDisk = async (serverId: string, event: DiskEvent) => {
		// v3 H9: only agents advertising "disk-events" send these.
		if (!deps.getHub().hasFeature(serverId, "disk-events")) {
			return;
		}
		bus.setDisk(serverId, {
			at: new Date().toISOString(),
			level: event.level,
			type: "disk",
			usedPct: event.usedPct,
		});
		const previous = diskLevels.get(serverId) ?? null;
		diskLevels.set(serverId, event.level);
		if (previous === event.level) {
			return;
		}
		const usedPct = Math.round(event.usedPct * 10) / 10;
		if (event.level === null) {
			await logActivity({
				message: `Disk usage back to normal (${usedPct}% used)`,
				metadata: { level: null, usedPct },
				serverId,
				type: "server.disk_ok",
			});
			return;
		}
		// A lower level than before is easing, not a new alert (the notifier
		// skips those too).
		const easing = previous !== null && event.level < previous;
		await logActivity({
			message: easing
				? `Disk usage easing (${usedPct}% used, now below the ${previous}% threshold)`
				: `Disk ${usedPct}% full (threshold ${event.level}%)${event.level >= DISK_FULL_PERCENT ? ": uploads, extracts and backups are refused until space is freed" : ""}`,
			metadata: { level: event.level, previousLevel: previous, usedPct },
			serverId,
			type: "server.disk_low",
		});
	};

	/** v4 F4/F9: egress and SFTP state of agents with "agent-health". */
	const onHealth = async (serverId: string, event: AgentHealthEvent) => {
		if (!deps.getHub().hasFeature(serverId, "agent-health")) {
			return;
		}
		const set: Record<string, unknown> = {
			"agent.egress": event.egress,
			"agent.egressCheckedAt": new Date(),
			...(event.snat ? { "agent.snat": event.snat } : {}),
		};
		if (event.sftp?.hostKeyFingerprint) {
			set["agent.sftpFingerprint"] = event.sftp.hostKeyFingerprint;
		}
		await GameServer.updateOne(
			{ _id: serverId, agent: { $type: "object" } },
			{ $set: set }
		).exec();
		if (event.egress === "missing") {
			log.warn("agent reports missing egress rules", { serverId });
		}
		if (event.snat === "missing") {
			log.warn("agent reports missing SNAT rules", { serverId });
		}
	};

	/** v4 F7: remember the Minecraft version the world last ran with. */
	const onConsole = async (serverId: string, lines: string[]) => {
		// #93: "MasterRequestRestart" is a game update detection.
		noteSteamConsoleLines(serverId, lines);
		for (const line of lines) {
			if (!line.includes("Starting minecraft server version")) {
				continue;
			}
			const version = STARTING_VERSION.exec(line)?.[1];
			if (version) {
				await GameServer.updateOne(
					{ _id: serverId, lastRunVersion: { $ne: version } },
					{ $set: { lastRunVersion: version } }
				).exec();
			}
		}
	};

	/** A new agent session re-announces its disk level: forget the old one. */
	const forgetDiskLevel = (serverId: string) => {
		diskLevels.delete(serverId);
	};

	return { forgetDiskLevel, onConsole, onDisk, onHealth };
}
