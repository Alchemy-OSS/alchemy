import { isAdopted } from "@alchemy/db/adopted";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { ServerStatus } from "@alchemy/shared/api";

import { backupsBlockOf } from "../lib/adopted-backups";
import type { ConnectionMeta } from "./connection-meta";
import type { HelloMessage } from "./hub";

/** Statuses the hello of a connected agent may advance to installing/active. */
const ADVANCE_ON_HELLO: ReadonlySet<ServerStatus> = new Set([
	"queued",
	"provisioning",
	"waking",
	"installing",
	"active",
	"unreachable",
	"error",
]);

/** Fields persisted when an agent says hello. */
export function helloUpdate(
	server: GameServerDoc,
	hello: HelloMessage,
	meta: ConnectionMeta
): Record<string, unknown> {
	// Complimentary and adopted servers: starts are never paused
	// (`startsSwitchFor`).
	meta.startsExempt = Boolean(server.complimentary) || isAdopted(server);
	meta.backupsBlock = backupsBlockOf(server, hello.hiddenNamesSince);
	const set: Record<string, unknown> = {
		// v4 F4: what the fleet view shows; health events refresh egress.
		agent: {
			buildId: hello.buildId ?? null,
			connectedAt: new Date(),
			egress: hello.egress ?? null,
			egressCheckedAt: hello.egress ? new Date() : null,
			// v6 H1: SNAT of game egress to the Floating IP (newer agents).
			...(hello.snat ? { snat: hello.snat } : {}),
			features: meta.features ?? [],
			// #89: absent for an older agent, null for one without a list.
			...(hello.hiddenNamesSince === undefined
				? {}
				: { hiddenNamesSince: hello.hiddenNamesSince }),
			hostname: hello.hostname,
			protocolVersion: hello.protocolVersion,
			sftpFingerprint: server.agent?.sftpFingerprint ?? null,
			version: hello.agentVersion,
		},
		agentConnected: true,
		// The provisioner's stack outputs (DNS name, Floating IP) are authoritative;
		// the agent's OS hostname and Hetzner metadata /public-ipv4 (the VM's
		// ephemeral primary IP) only fill in when nothing was recorded (local/dev).
		hostname: server.hostname || hello.hostname || null,
		lastSeenAt: new Date(),
		machineGoneAt: null,
		powerState: hello.state,
	};
	if (hello.publicIpv4 && !server.ipv4) {
		set.ipv4 = hello.publicIpv4;
	}
	if (hello.publicIpv6) {
		set.ipv6 = hello.publicIpv6;
	}
	// v3 H10: the VM's own addresses, for AGENT_IP_BINDING on reconnects.
	set.agentPublicIpv4 = hello.publicIpv4 ?? null;
	if (meta.remoteIp) {
		set.agentRemoteIp = meta.remoteIp;
	}
	if (meta.usedNextToken && server.agentTokenHashNext) {
		set.agentTokenHash = server.agentTokenHashNext;
		set.agentTokenHashNext = null;
	}
	if (
		server.desiredState === "running" &&
		ADVANCE_ON_HELLO.has(server.status)
	) {
		set.status = hello.state === "installing" ? "installing" : "active";
		set.statusMessage = null;
	}
	return set;
}
