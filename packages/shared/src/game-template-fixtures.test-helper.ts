/**
 * Template builders for the game template tests: one valid template of
 * each runtime kind, which a test copies and breaks in one place.
 */
import { templateProblems } from "./game-templates";

export const COMMIT = "0547150ac32eceac7a1aefb2353aae36b5d2f321";
export const DIGEST = `sha256:${"ab".repeat(32)}`;

/** A valid template of kind steam. Tests copy it and break one thing. */
export function steam(): Record<string, unknown> {
	return {
		beta: true,
		configFiles: [{ label: "Server settings", path: "cfg/server.cfg" }],
		consoleInput: true,
		description: "A test game that runs in the steam runner.",
		family: "generic",
		firstBootMinutes: 10,
		id: "test-game",
		installSizeGb: 4,
		joinHint: "Open the server list in the game and add this address.",
		minMemoryMb: 2048,
		name: "Test Game",
		ports: [
			{ name: "game", port: 27_015, protocol: "udp", public: true },
			{ name: "query", port: 27_016, protocol: "udp", public: true },
		],
		query: "a2s",
		queryPort: 27_016,
		recommendedPlan: "spark",
		runtime: {
			appId: 123_456,
			kind: "steam",
			launch: [
				"./server.x86_64",
				"-batchmode",
				"-port={{PORT_game}}",
				"-queryport",
				"{{PORT_query}}",
				"-maxplayers={{MAX_PLAYERS}}",
				"+password",
				"{{PASSWORD}}",
			],
		},
		shortName: "Test",
		source: {
			commit: COMMIT,
			copyright: "Copyright (c) 2024 Somebody and Contributors",
			kind: "import",
			licence: "MIT",
			path: "test_game/egg-test-game.json",
			repo: "https://github.com/example/eggs",
		},
		startedPattern: "Server is ready",
		stop: { command: "quit" },
		tier: "community",
		variables: [
			{
				default: "8",
				integer: true,
				key: "MAX_PLAYERS",
				label: "Max players",
				max: 64,
				min: 1,
				role: "max-players",
				type: "number",
			},
			{
				default: "",
				key: "PASSWORD",
				label: "Join password",
				type: "secret",
			},
		],
	};
}

/** A valid template of kind image. */
export function image(): Record<string, unknown> {
	const { runtime: _runtime, ...rest } = steam();
	return {
		...rest,
		id: "test-image-game",
		runtime: {
			dataMountPath: "/data",
			env: { SERVER_PORT: "27015" },
			fileOwner: "1000:1000",
			image: `example/test-game@${DIGEST}`,
			imageTag: "example/test-game:latest",
			kind: "image",
		},
	};
}

export type Raw = Record<string, unknown>;
export const runtimeOf = (template: Raw) => template.runtime as Raw;
export const withRuntime = (template: Raw, patch: Raw): Raw => ({
	...template,
	runtime: { ...runtimeOf(template), ...patch },
});
export const withLaunch = (launch: string[]): Raw =>
	withRuntime(steam(), { launch });
export const problemsText = (raw: unknown) => templateProblems(raw).join("\n");
