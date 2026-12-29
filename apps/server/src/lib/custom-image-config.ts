import {
	type CustomImageFields,
	customImageCommand,
} from "@alchemy/shared/custom-image";
import type { GameRuntimeConfig } from "@alchemy/shared/protocol";

/**
 * The runtime config of a bring-your-own game that runs an image of its
 * customer: the pinned image, its user, its data folder, its own command
 * and only the env variables the customer set. Everything of the Steam
 * runner is left out; ports, memory, CPU and process limits stay.
 */
export function customImageRuntime(
	base: GameRuntimeConfig,
	stored: CustomImageFields
): GameRuntimeConfig {
	const { command: _command, extraMounts: _mounts, ...limits } = base;
	const command = customImageCommand(stored.command, base.memoryLimitMb);
	return {
		...limits,
		// None: the image starts with its own command.
		...(command.length > 0 ? { command } : {}),
		dataMountPath: stored.dataPath,
		env: { ...stored.env },
		fileOwner: stored.user,
		image: stored.image,
	};
}
