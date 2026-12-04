import {
	DATABASE_NETWORK_BRIDGE_INTERFACE,
	DATABASE_NETWORK_NAME,
} from "@alchemy/shared/databases";

import { AgentError } from "../errors";
import { createLogger } from "../log";
import { CONTAINER_NAME as GAME_CONTAINER_NAME } from "../runtime/docker-args";
import { lastLine } from "../util";
import { type DatabaseCommandRunner, NO_SUCH } from "./docker-command";

/**
 * The internal database network: the bridge the engines live on, the host
 * rule that keeps that bridge away from the VM's own services, and the game
 * container's connection to it.
 */

const log = createLogger("databases:docker");

/**
 * Chain of the host rules `alchemy-egress` installs
 * (`packages/infra/src/egress-policy.ts`): traffic from a container bridge to
 * the VM itself is dropped unless it answers a connection the VM opened.
 */
export const HOST_CHAIN = "ALCHEMY-HOST";
const ALREADY_CONNECTED = /already exists|already connected/i;

/** `docker network create` arguments of the internal database network. */
export const DATABASE_NETWORK_CREATE_ARGS = [
	"network",
	"create",
	"--driver",
	"bridge",
	"--internal",
	"--opt",
	`com.docker.network.bridge.name=${DATABASE_NETWORK_BRIDGE_INTERFACE}`,
	"--label",
	"alchemy.managed=true",
	DATABASE_NETWORK_NAME,
] as const;

/** Match part of the host rule that guards the database bridge. */
export const HOST_RULE_MATCH = [
	"INPUT",
	"-i",
	DATABASE_NETWORK_BRIDGE_INTERFACE,
	"-j",
	HOST_CHAIN,
] as const;

/** The programs the network code runs, all through one command runner. */
export interface DatabaseNetworkTools {
	docker: string;
	ip6tables: string;
	iptables: string;
	run: DatabaseCommandRunner;
}

async function ensureHostRule(
	run: DatabaseCommandRunner,
	binary: string
): Promise<boolean> {
	const check = await run([binary, "-w", "-C", ...HOST_RULE_MATCH]);
	if (check.code === 0) {
		return true;
	}
	const insert = await run([
		binary,
		"-w",
		"-I",
		HOST_RULE_MATCH[0],
		"1",
		...HOST_RULE_MATCH.slice(1),
	]);
	return insert.code === 0;
}

/**
 * The internal network and the host rule that guards its bridge. An
 * engine never starts without the rule: without it the game container
 * could reach services of the VM itself over the new bridge.
 */
export async function ensureDatabaseNetwork(
	tools: DatabaseNetworkTools
): Promise<void> {
	const { docker, run } = tools;
	const existing = await run([
		docker,
		"network",
		"inspect",
		"--format",
		"{{.Name}}",
		DATABASE_NETWORK_NAME,
	]);
	if (existing.code !== 0) {
		const created = await run([docker, ...DATABASE_NETWORK_CREATE_ARGS]);
		if (created.code !== 0 && !ALREADY_CONNECTED.test(created.stderr)) {
			throw new AgentError(
				"internal",
				`docker network create failed: ${lastLine(created.stderr)}`
			);
		}
		log.info("created the database network", {
			network: DATABASE_NETWORK_NAME,
		});
	}
	if (!(await ensureHostRule(run, tools.iptables))) {
		throw new AgentError(
			"internal",
			"The host rule for the database network could not be installed; the engine was not started"
		);
	}
	// Like alchemy-egress: IPv6 rules are best effort (the network has no IPv6).
	await ensureHostRule(run, tools.ip6tables).catch(() => false);
}

/** Connect the game container to the database network; a failure is only logged. */
export async function attachGameToDatabaseNetwork(
	tools: Pick<DatabaseNetworkTools, "docker" | "run">
): Promise<void> {
	try {
		const result = await tools.run([
			tools.docker,
			"network",
			"connect",
			DATABASE_NETWORK_NAME,
			GAME_CONTAINER_NAME,
		]);
		if (
			result.code !== 0 &&
			!ALREADY_CONNECTED.test(result.stderr) &&
			!NO_SUCH.test(result.stderr)
		) {
			log.warn("could not connect the game to the database network", {
				error: lastLine(result.stderr),
			});
		}
	} catch (error) {
		log.warn("could not connect the game to the database network", error);
	}
}
