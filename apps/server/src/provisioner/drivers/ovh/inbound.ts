import { type NetworkPort, readGameNetwork } from "@alchemy/infra/game-network";
import { GAMES } from "@alchemy/shared/games";
import { formatExtraPortsEnv } from "@alchemy/shared/ports";
import { SFTP_PORT } from "@alchemy/shared/sftp";

import { sftpActive } from "../../../lib/runtime-config";
import type { DriverServer } from "../types";
import type { OvhInstance } from "./api";

/**
 * What may reach an OVH game VM from the internet: the same set the
 * Hetzner Firewall of the server opens (`gameFirewallRules` in the game
 * server stack), as plain data. OVH Public Cloud has no network firewall
 * in its project API, so an {@link OvhInboundFilter} enforces it on the
 * VM. The agent tunnel is outbound only and needs no inbound port.
 */
export interface OvhInboundPorts {
	/** Ping and path MTU discovery, as on Hetzner. */
	readonly icmp: true;
	/** Public game ports, extra ports (F13) and SFTP while active (F9); sorted, unique. */
	readonly ports: readonly NetworkPort[];
	/**
	 * Sources allowed on tcp/22 (`GS_SSH_ALLOWED_CIDRS`). Empty: SSH closed,
	 * because nothing on the control plane connects to an OVH VM over SSH.
	 */
	readonly sshFrom: readonly string[];
}

/** The inbound set of a server (see {@link OvhInboundPorts}). */
export function ovhInboundPorts(
	server: Pick<
		DriverServer,
		"agent" | "extraPorts" | "gameId" | "sftpEnabled" | "trial"
	>,
	sshFrom: readonly string[]
): OvhInboundPorts {
	const network = readGameNetwork({
		GS_EXTRA_PORTS: formatExtraPortsEnv(server.extraPorts ?? []) || undefined,
		GS_SFTP_ENABLED: sftpActive(server, server.agent?.features)
			? "1"
			: undefined,
	});
	const seen = new Map<string, NetworkPort>();
	const add = (port: NetworkPort) => {
		seen.set(`${port.protocol}/${port.port}`, port);
	};
	for (const port of GAMES[server.gameId].ports) {
		if (port.public) {
			add({ port: port.port, protocol: port.protocol });
		}
	}
	for (const port of network.extraPorts) {
		add(port);
	}
	if (network.sftpEnabled) {
		add({ port: SFTP_PORT, protocol: "tcp" });
	}
	const ports = [...seen.values()].sort(
		(a, b) => a.port - b.port || a.protocol.localeCompare(b.protocol)
	);
	return { icmp: true, ports, sshFrom: [...sshFrom] };
}

/**
 * Enforces {@link OvhInboundPorts} on OVH VMs: default drop inbound, allow
 * exactly the listed ports (and established traffic). Two moments: the
 * first boot of a new VM, and a network job of a running VM (extra ports
 * or SFTP changed).
 */
export interface OvhInboundFilter {
	/** Apply a changed set to a running VM. */
	applyRunning(input: {
		instance: OvhInstance;
		ports: OvhInboundPorts;
		serverId: string;
		signal: AbortSignal;
	}): Promise<void>;
	/** Shell section for the first-boot script of a new VM. */
	bootSection(ports: OvhInboundPorts): string;
}

/** One line for the job log: `tcp 25565, udp 19132, icmp`. */
export function describeInbound(ports: OvhInboundPorts): string {
	const list = ports.ports.map((port) => `${port.protocol} ${port.port}`);
	if (ports.sshFrom.length > 0) {
		list.push(`tcp 22 from ${ports.sshFrom.join(" ")}`);
	}
	list.push("icmp");
	return list.join(", ");
}
