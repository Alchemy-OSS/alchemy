import {
	FleetRollout,
	type FleetRolloutLean,
} from "@alchemy/db/models/fleet-rollout.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { serverLocation } from "@alchemy/shared/admin-servers";
import type { FleetAgentDto, FleetResponse } from "@alchemy/shared/fleet";

import type { AppConfig } from "../config";
import { hetznerBackoffUntil } from "../provisioner/capacity";
import { isOutdated, iso, type ServerLean, toRolloutDto } from "./fleet-dto";
import { priorityMarkedUsers } from "./priority-support";
import { findUsers } from "./users";

const ROLLOUTS_LISTED = 20;
const FLEET_LIST_LIMIT = 5000;

/** The fleet page: every agent, build and egress counts, provisioner load, recent rollouts. */
export async function fleetOverview(
	config: Pick<AppConfig, "provisionerGlobalConcurrency">,
	current: string | null,
	filters: { egress?: string; outdated?: boolean; q?: string }
): Promise<FleetResponse> {
	const servers = await GameServer.find({ status: { $ne: "deleted" } })
		.sort({ createdAt: -1 })
		.limit(FLEET_LIST_LIMIT)
		.lean<ServerLean[]>()
		.exec();
	const ownerIds = servers.map((server) => server.userId);
	const [owners, priority] = await Promise.all([
		findUsers(ownerIds),
		priorityMarkedUsers(ownerIds),
	]);
	const all: FleetAgentDto[] = servers.map((server) => ({
		agent: server.agent
			? {
					buildId: server.agent.buildId ?? null,
					connectedAt:
						iso(server.agent.connectedAt) ?? new Date(0).toISOString(),
					egress: server.agent.egress ?? null,
					egressCheckedAt: iso(server.agent.egressCheckedAt),
					features: [...(server.agent.features ?? [])],
					hostname: server.agent.hostname ?? "",
					protocolVersion: server.agent.protocolVersion ?? 0,
					snat: server.agent.snat ?? null,
					version: server.agent.version ?? "",
				}
			: null,
		agentConnected: Boolean(server.agentConnected),
		gameId: server.gameId,
		// v7 L5: the pinned SSH host key (null when unpinned).
		hostKeyFingerprint: server.hetzner?.hostKeyFingerprint ?? null,
		lastSeenAt: iso(server.lastSeenAt),
		location: serverLocation(server),
		...(server.machineGoneAt ? { machineGone: true } : {}),
		name: server.name,
		outdated: isOutdated(server, current),
		ownerEmail: owners.get(server.userId)?.email || null,
		ownerPriority: priority.has(server.userId),
		planId: server.planId,
		serverId: server._id.toString(),
		slug: server.slug,
		status: server.status,
	}));
	const byBuildId: Record<string, number> = {};
	for (const agent of all) {
		if (agent.agent) {
			const key = agent.agent.buildId ?? "unknown";
			byBuildId[key] = (byBuildId[key] ?? 0) + 1;
		}
	}
	const q = filters.q?.trim().toLowerCase();
	const agents = all.filter(
		(agent) =>
			(filters.outdated === undefined || agent.outdated === filters.outdated) &&
			(!filters.egress || agent.agent?.egress === filters.egress) &&
			(!q ||
				agent.name.toLowerCase().includes(q) ||
				agent.slug.includes(q) ||
				agent.serverId === q ||
				(agent.ownerEmail ?? "").toLowerCase().includes(q))
	);
	const [running, backoff, rollouts] = await Promise.all([
		ProvisionJob.countDocuments({ status: "running" }).exec(),
		hetznerBackoffUntil(),
		FleetRollout.find()
			.sort({ createdAt: -1 })
			.limit(ROLLOUTS_LISTED)
			.lean<FleetRolloutLean[]>()
			.exec(),
	]);
	return {
		agents,
		currentBuildId: current ?? "unknown",
		provisioner: {
			concurrency: config.provisionerGlobalConcurrency,
			hetznerBackoffUntil: iso(backoff),
			running,
		},
		rollouts: rollouts.map(toRolloutDto),
		summary: {
			byBuildId,
			connected: all.filter((agent) => agent.agentConnected).length,
			egressMissing: all.filter((agent) => agent.agent?.egress === "missing")
				.length,
			outdated: all.filter((agent) => agent.agentConnected && agent.outdated)
				.length,
			total: all.length,
		},
	};
}
