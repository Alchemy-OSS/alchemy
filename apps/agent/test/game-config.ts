import {
	type GameDefinition,
	gameContainerLimits,
	gameStopTimeoutSeconds,
} from "@alchemy/shared/games";
import {
	type GameRuntimeConfig,
	GameRuntimeConfigSchema,
} from "@alchemy/shared/protocol";

/** The runtime config the control plane builds from a definition (no env). */
export function configOf(
	game: GameDefinition,
	overrides: Partial<GameRuntimeConfig> = {}
): GameRuntimeConfig {
	return GameRuntimeConfigSchema.parse({
		autoStart: true,
		container: gameContainerLimits(game),
		cpuLimit: 2,
		dataMountPath: game.dataMountPath,
		env: {},
		...(game.extraMounts ? { extraMounts: game.extraMounts } : {}),
		fileOwner: game.fileOwner,
		gameId: game.id,
		image: game.image,
		memoryLimitMb: 4096,
		ports: game.ports.map((p) => ({
			port: p.port,
			protocol: p.protocol,
			public: p.public,
		})),
		query: game.query,
		...(game.queryPort ? { queryPort: game.queryPort } : {}),
		startedPattern: game.startedPattern,
		stopCommand: game.stopCommand,
		stopTimeoutSeconds: gameStopTimeoutSeconds(game),
		...overrides,
	});
}
