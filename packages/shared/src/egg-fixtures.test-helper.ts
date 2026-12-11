/**
 * Small eggs for the egg importer tests, written for them in the PTDL_v2
 * format. No real egg is copied into the repo.
 */
import { importEgg } from "./egg-import";

/** Our own minimal install script in the standard SteamCMD shape. */
export const STANDARD_SCRIPT = [
	"#!/bin/bash",
	"# Test egg: installs a game with SteamCMD.",
	"",
	"cd /tmp",
	"mkdir -p /mnt/server/steamcmd",
	"curl -sSL -o steamcmd.tar.gz https://steamcdn-a.akamaihd.net/client/installer/steamcmd_linux.tar.gz",
	"tar -xzvf steamcmd.tar.gz -C /mnt/server/steamcmd",
	"cd /mnt/server/steamcmd",
	"export HOME=/mnt/server",
	// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
	"./steamcmd.sh +force_install_dir /mnt/server +login anonymous +app_update ${SRCDS_APPID} validate +quit",
	'echo "done"',
].join("\n");

export const EGG_DESCRIPTION =
	"A long text somebody else wrote about the test game.";
export const VARIABLE_DESCRIPTION = "Somebody else's words about this setting.";

/** A source block as `scripts/import-egg.ts` passes it. */
export const TEST_SOURCE = {
	commit: "0547150ac32eceac7a1aefb2353aae36b5d2f321",
	copyright: "Copyright (c) 2024 Somebody and Contributors",
	licence: "MIT",
	path: "test_game/egg-test-game.json",
	repo: "https://github.com/example/eggs",
};

export type Raw = Record<string, unknown>;

/** One egg variable in the PTDL_v2 shape. */
export function variable(
	key: string,
	defaultValue: string,
	rules: string,
	editable = true
): Raw {
	return {
		default_value: defaultValue,
		description: VARIABLE_DESCRIPTION,
		env_variable: key,
		field_type: "text",
		name: key.toLowerCase().replaceAll("_", " "),
		rules,
		user_editable: editable,
		user_viewable: true,
	};
}

/** A small egg in the PTDL_v2 format. Tests copy it and change one thing. */
export function egg(patch: Raw = {}): Raw {
	return {
		_comment: "test egg",
		author: "tests@example.com",
		config: {
			files: "{}",
			logs: "{}",
			startup: '{\n    "done": "Server is ready (v1.0)"\n}',
			stop: "quit",
		},
		description: EGG_DESCRIPTION,
		docker_images: { "example/steamcmd:debian": "example/steamcmd:debian" },
		features: [],
		meta: { update_url: null, version: "PTDL_v2" },
		name: "Test Game",
		scripts: {
			installation: {
				container: "example/installers:debian",
				entrypoint: "bash",
				script: STANDARD_SCRIPT,
			},
		},
		startup:
			// biome-ignore lint/suspicious/noTemplateCurlyInString: shell syntax of the egg, on purpose
			'./server.x86_64 -batchmode -port {{SERVER_PORT}} -ip {{SERVER_IP}} -mem={{SERVER_MEMORY}} -maxplayers ${MAX_PLAYERS} -name "{{SERVER_NAME}}" +password {{SERVER_PASSWORD}}',
		variables: [
			variable("SRCDS_APPID", "123456", "required|string|in:123456", false),
			variable("AUTO_UPDATE", "1", "boolean"),
			variable("MAX_PLAYERS", "8", "required|integer|between:1,64"),
			variable("SERVER_NAME", "Server", "required|string|max:40"),
			variable("SERVER_PASSWORD", "", "nullable|alpha_dash|max:32"),
			variable("LD_LIBRARY_PATH", ".", "required|string", false),
		],
		...patch,
	};
}

/** The variables of {@link egg}. */
export const baseVariables = (): Raw[] => egg().variables as Raw[];

/** The egg with one more variable, used by `startup`. */
export const eggWithVariable = (startup: string, extra: Raw): Raw =>
	egg({ startup, variables: [...baseVariables(), extra] });

export const withScript = (script: string): Raw =>
	egg({ scripts: { installation: { script } } });
export const withStartup = (startup: string): Raw => egg({ startup });

/** The result of an import that must succeed. */
export function imported(raw: unknown) {
	const result = importEgg(raw, { id: "test-game" });
	if (!result.ok) {
		throw new Error(`refused: ${result.reasons.join("; ")}`);
	}
	return result;
}

/** The reasons of an import that must be refused, one per line. */
export function refused(raw: unknown): string {
	const result = importEgg(raw, { id: "test-game" });
	if (result.ok) {
		throw new Error("the egg was not refused");
	}
	return result.reasons.join("\n");
}

export const draftRuntime = (raw: unknown) =>
	imported(raw).draft.runtime as { appId: number; launch: string[] };
export const draftVariables = (raw: unknown) =>
	imported(raw).draft.variables as Raw[];
/** The "check by hand" list of an import, one item per line. */
export const notes = (raw: unknown) => imported(raw).checkByHand.join("\n");

/** The fields a person adds to a draft to finish it. */
export const FINISHING_FIELDS = {
	description: "Our own words about the test game.",
	firstBootMinutes: 10,
	installSizeGb: 2,
	joinHint: "Enter this address in the game.",
	minMemoryMb: 1024,
	ports: [{ name: "game", port: 27_015, protocol: "udp", public: true }],
	recommendedPlan: "spark",
	shortName: "Test",
};
