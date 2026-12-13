import { SOURCE_QUICK_COMMANDS } from "./game-quick-commands";
import {
	type TemplateChecks,
	templateRuleProblems,
} from "./game-template-rules";
import {
	STEAM_RUNNER_DATA_PATH,
	STEAM_RUNNER_ENV,
	STEAM_RUNNER_FILE_OWNER,
	STEAM_RUNNER_IMAGE,
	STEAM_RUNNER_IMAGE_TAG,
	WINE_RUNNER_IMAGE_PLACEHOLDER,
	WINE_RUNNER_IMAGE_TAG_PLACEHOLDER,
} from "./game-template-runner";
import {
	type GameTemplate,
	GameTemplateSchema,
	schemaIssueLines,
} from "./game-template-schema";
import type { GameDefinition, GameId, GameVariable } from "./games";

/**
 * The compile step of a game template: a checked template becomes an
 * ordinary `GameDefinition`, so the agent, the waker, billing, backups and
 * the panel need no new concept. Imports only types from `./games` (which
 * calls {@link compileTemplateFiles} to build the registry).
 */

function compileVariable(
	variable: GameTemplate["variables"][number],
	steam: boolean
) {
	const { userEditable, ...rest } = variable;
	const compiled: GameVariable = {
		...rest,
		// A steam game puts every value into its launch line, so the API
		// refuses a value that is not one plain word when it is set.
		...(steam ? { launchValue: true } : {}),
		requiresRestart: true,
		userEditable: userEditable ?? true,
	};
	return compiled;
}

function stopCommandOf(stop: GameTemplate["stop"]): string {
	return "command" in stop ? stop.command : "";
}

/** The env the runner reads for a template of kind `steam`. */
function steamRunnerEnv(
	template: GameTemplate,
	runtime: Extract<GameTemplate["runtime"], { kind: "steam" }>
): Record<string, string> {
	const env: Record<string, string> = {
		...(runtime.env ?? {}),
		[STEAM_RUNNER_ENV.appId]: String(runtime.appId),
		// The runner refuses to start when this does not match its image.
		[STEAM_RUNNER_ENV.platform]: runtime.platform ?? "linux",
	};
	if (runtime.beta) {
		env[STEAM_RUNNER_ENV.beta] = runtime.beta;
	}
	if (runtime.mod) {
		env[STEAM_RUNNER_ENV.mod] = runtime.mod;
	}
	if ("signal" in template.stop && template.stop.signal === "INT") {
		env[STEAM_RUNNER_ENV.stopSignal] = "INT";
	}
	if (runtime.workdir) {
		env[STEAM_RUNNER_ENV.workdir] = runtime.workdir;
	}
	if (runtime.display) {
		env[STEAM_RUNNER_ENV.display] = "virtual";
	}
	return env;
}

/** The fields of a definition that depend on the runtime kind. */
function runtimeFields(template: GameTemplate) {
	const { runtime } = template;
	if (runtime.kind === "image") {
		return {
			...(runtime.capAdd ? { capAdd: [...runtime.capAdd] } : {}),
			dataMountPath: runtime.dataMountPath,
			env: { ...(runtime.env ?? {}) },
			...(runtime.extraMounts
				? { extraMounts: runtime.extraMounts.map((mount) => ({ ...mount })) }
				: {}),
			fileOwner: runtime.fileOwner,
			image: runtime.image,
			imageTag: runtime.imageTag,
			...(runtime.pidsLimit === undefined
				? {}
				: { pidsLimit: runtime.pidsLimit }),
		};
	}
	const windows = runtime.platform === "windows";
	return {
		// The runner needs no capability at all: it is not root at any point.
		capAdd: [],
		dataMountPath: STEAM_RUNNER_DATA_PATH,
		env: steamRunnerEnv(template, runtime),
		fileOwner: STEAM_RUNNER_FILE_OWNER,
		image: windows ? WINE_RUNNER_IMAGE_PLACEHOLDER : STEAM_RUNNER_IMAGE,
		imageTag: windows
			? WINE_RUNNER_IMAGE_TAG_PLACEHOLDER
			: STEAM_RUNNER_IMAGE_TAG,
		launchArgs: [...runtime.launch],
	};
}

/** Optional fields of a template that are copied as they are when present. */
function optionalFields(template: GameTemplate) {
	return {
		...(template.docsUrl ? { docsUrl: template.docsUrl } : {}),
		...(template.eula ? { eula: { ...template.eula } } : {}),
		...(template.joinHint ? { joinHint: template.joinHint } : {}),
		...(template.queryPort === undefined
			? {}
			: { queryPort: template.queryPort }),
		...(template.sourceInfo ? { sourceInfo: { ...template.sourceInfo } } : {}),
		...(template.steamAppId === undefined
			? {}
			: { steamAppId: template.steamAppId }),
		...(template.stopTimeoutSeconds === undefined
			? {}
			: { stopTimeoutSeconds: template.stopTimeoutSeconds }),
	};
}

/**
 * The definition a template stands for, without any check. Use
 * `compileTemplate` from `./game-templates`, which checks the rules first
 * and the result after.
 */
export function compileTemplateUnchecked(
	template: GameTemplate
): GameDefinition {
	const source = template.family === "source";
	return {
		...optionalFields(template),
		configFiles: template.configFiles.map((file) => ({ ...file })),
		consoleInput: template.consoleInput,
		description: template.description,
		family: template.family,
		firstBootMinutes: template.firstBootMinutes,
		id: template.id as GameId,
		installSizeGb: template.installSizeGb,
		minMemoryMb: template.minMemoryMb,
		name: template.name,
		ports: template.ports.map((port) => ({ ...port })),
		query: template.query,
		// A Source server that reads stdin takes the usual Source commands.
		quickCommands:
			source && template.consoleInput ? [...SOURCE_QUICK_COMMANDS] : [],
		recommendedPlan: template.recommendedPlan,
		shortName: template.shortName,
		startedPattern: template.startedPattern,
		stopCommand: stopCommandOf(template.stop),
		tier: template.tier,
		variables: template.variables.map((variable) =>
			compileVariable(variable, template.runtime.kind === "steam")
		),
		// The waker answers the Source query protocol for any Source game.
		wakeOnConnect: source,
		...runtimeFields(template),
	};
}

/** A template file that cannot be loaded, with every reason. */
export class GameTemplateError extends Error {
	readonly file: string;
	readonly problems: readonly string[];
	constructor(file: string, problems: readonly string[]) {
		super(`Game template ${file} cannot be loaded: ${problems.join("; ")}`);
		this.name = "GameTemplateError";
		this.file = file;
		this.problems = problems;
	}
}

/**
 * Every reason `raw` is not a loadable template, or an empty list: the
 * schema first (strict, so an unknown key such as a script fails), then the
 * rules, then the rules of the compiled definition.
 */
export function templateProblemsWith(
	raw: unknown,
	checks: TemplateChecks
): string[] {
	const parsed = GameTemplateSchema.safeParse(raw);
	if (!parsed.success) {
		return schemaIssueLines(parsed.error);
	}
	const problems = [
		...templateRuleProblems(parsed.data, checks),
		...checks.definitionIssues(compileTemplateUnchecked(parsed.data)),
	];
	return [...new Set(problems)];
}

/** The checked definition of `raw`. Throws a {@link GameTemplateError}. */
export function compileTemplateWith(
	raw: unknown,
	checks: TemplateChecks,
	file = "(template)"
): GameDefinition {
	const problems = templateProblemsWith(raw, checks);
	if (problems.length > 0) {
		throw new GameTemplateError(file, problems);
	}
	return compileTemplateUnchecked(GameTemplateSchema.parse(raw));
}

/** One entry of the generated `templates/index.ts`. */
export interface GameTemplateFile {
	/** File name inside `templates/`, `<id>.json`. */
	readonly file: string;
	/** The id the index lists for the file. */
	readonly id: string;
	/** The parsed JSON, not checked yet. */
	readonly template: unknown;
}

/**
 * The definitions of every template file, keyed by id. Nothing loads half:
 * the first file with a problem throws a {@link GameTemplateError} that
 * names the file and every reason. `takenIds` are the ids of the games
 * defined in code.
 */
export function compileTemplateFiles(
	files: readonly GameTemplateFile[],
	checks: TemplateChecks,
	takenIds: readonly string[]
): Record<string, GameDefinition> {
	const games: Record<string, GameDefinition> = {};
	for (const entry of files) {
		const game = compileTemplateWith(entry.template, checks, entry.file);
		const problems: string[] = [];
		if (entry.file !== `${game.id}.json`) {
			problems.push(
				`the file of game ${game.id} must be named ${game.id}.json`
			);
		}
		if (entry.id !== game.id) {
			problems.push(
				`the index lists id ${entry.id}: run bun scripts/build-game-templates.ts`
			);
		}
		if (takenIds.includes(game.id) || Object.hasOwn(games, game.id)) {
			problems.push(`the id ${game.id} is already taken`);
		}
		if (problems.length > 0) {
			throw new GameTemplateError(entry.file, problems);
		}
		games[game.id] = game;
	}
	return games;
}
