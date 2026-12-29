import type { AgentFeature } from "@alchemy/shared/agent-features";
import type { AgentConfigShape as AgentConfig } from "../config";
import { DockerDriver } from "./docker";
import { ProcessDriver } from "./process";
import { SystemdDriver } from "./systemd";
import type { RuntimeDriver } from "./types";

/**
 * What an adopted server's agent does not offer (#55): its operator owns
 * the host, so no SFTP listener, no host shutdowns, no database engines and
 * no container for an image of the customer.
 */
const SYSTEMD_WITHOUT: ReadonlySet<AgentFeature> = new Set<AgentFeature>([
	"custom-image",
	"databases",
	"prepare-shutdown",
	"sftp",
]);

/** The features this runtime can advertise in `hello.features`. */
export function runtimeFeatures(
	runtime: AgentConfig["runtime"],
	features: readonly AgentFeature[]
): AgentFeature[] {
	return runtime === "systemd"
		? features.filter((feature) => !SYSTEMD_WITHOUT.has(feature))
		: [...features];
}

/** The runtime driver `AGENT_RUNTIME` selects. */
export function createDriver(
	config: AgentConfig,
	hooks: { afterCreate: () => Promise<void> }
): RuntimeDriver {
	if (config.runtime === "process") {
		return new ProcessDriver({
			command: config.processCommand ?? "",
			dataDir: config.dataDir,
			stateDir: config.stateDir,
		});
	}
	if (config.runtime === "systemd") {
		// An adopted server (#55): its operator's unit runs the game.
		return new SystemdDriver({
			consoleFifo: config.systemdConsole,
			unit: config.systemdUnit ?? "",
		});
	}
	return new DockerDriver({
		afterCreate: hooks.afterCreate,
		dataDir: config.dataDir,
		requireImageDigest: config.requireImageDigest,
	});
}
