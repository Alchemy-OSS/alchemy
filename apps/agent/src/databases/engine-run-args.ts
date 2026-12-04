import { DATABASE_NETWORK_NAME } from "@alchemy/shared/databases";
import { DEFAULT_CONTAINER_CAP_ADD } from "@alchemy/shared/games";

import { type DatabaseEngine, SECRETS_MOUNT } from "./engine";

/** Seconds an engine gets to write its data out before it is killed. */
export const STOP_GRACE_SECONDS = "60";
/** `--pids-limit` of an engine container. */
const ENGINE_PIDS_LIMIT = "512";

/**
 * The full `docker run` argument list of an engine container: no
 * capabilities beyond what the image's entrypoint needs to hand the data
 * folder to its own user, no privilege gain, bounded pids and memory, only
 * the internal database network, and no published port.
 */
export function buildEngineRunArgs(
	engine: DatabaseEngine,
	options: {
		dataDir: string;
		image: string;
		memoryMb: number;
		secretsDir: string;
	}
): string[] {
	const args = [
		"run",
		"--detach",
		"--name",
		engine.containerName,
		"--label",
		"alchemy.managed=true",
		"--label",
		`alchemy.database-engine=${engine.id}`,
		"--restart",
		"no",
		"--stop-timeout",
		STOP_GRACE_SECONDS,
		"--log-driver",
		"json-file",
		"--log-opt",
		"max-size=10m",
		"--log-opt",
		"max-file=2",
		"--cap-drop",
		"ALL",
	];
	for (const capability of DEFAULT_CONTAINER_CAP_ADD) {
		args.push("--cap-add", capability);
	}
	args.push(
		"--security-opt",
		"no-new-privileges:true",
		"--pids-limit",
		ENGINE_PIDS_LIMIT,
		"--network",
		DATABASE_NETWORK_NAME,
		"--memory",
		`${options.memoryMb}m`,
		"--memory-swap",
		`${options.memoryMb}m`,
		"--volume",
		`${options.dataDir}:${engine.dataMount}`,
		"--volume",
		`${options.secretsDir}:${SECRETS_MOUNT}:ro`
	);
	for (const [key, value] of Object.entries(engine.env())) {
		args.push("--env", `${key}=${value}`);
	}
	args.push(options.image, ...engine.commandArgs());
	return args;
}
