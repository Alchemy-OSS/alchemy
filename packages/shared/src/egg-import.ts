import { z } from "zod";

import {
	checkInstallScript,
	type InstallScriptCheck,
} from "./egg-install-script";
import { splitStartup } from "./egg-startup";
import {
	type DraftVariable,
	draftVariable,
	INSTALLER_VARIABLES,
} from "./egg-variables";
import { launchPlaceholders } from "./game-template-launch";

/**
 * Egg importer: maps the data of a Pterodactyl egg (format `PTDL_v2`) to a
 * draft game template of kind `steam`, and lists what a person must check.
 *
 * Pure: no file access, no network, nothing is run. What it never does:
 *
 * - It never stores or runs the egg's install script. The script is read
 *   only to find the Steam app id and to check that it is the standard
 *   SteamCMD script, line by line against a fixed list of known lines. An
 *   egg with any other line is refused and needs a person.
 * - It never copies the egg's description texts (they are somebody else's
 *   prose; ours are written by hand).
 * - It never guesses. The start line is split into arguments only when it
 *   is plain words and `{{VAR}}` placeholders; shell syntax is not mapped.
 *   A rule it does not know is listed, not approximated.
 *
 * The draft is not a finished template: fields an egg has no data for
 * (ports, memory, plan, join hint, our description) are left out and named
 * in the list. `templateProblems` of `./game-templates` decides whether
 * the finished file may load.
 *
 * The parts: `./egg-install-script` (the standard SteamCMD script),
 * `./egg-startup` (the start line) and `./egg-variables` (variables and
 * their rules).
 */

// ---------------------------------------------------------------------------
// Egg format
// ---------------------------------------------------------------------------

/** The egg format this importer reads. */
export const EGG_FORMAT = "PTDL_v2";

const EggVariableSchema = z.object({
	default_value: z
		.union([z.string(), z.number(), z.boolean()])
		.nullish()
		.transform((value) =>
			value === null || value === undefined ? "" : String(value)
		),
	env_variable: z.string().min(1),
	name: z.string(),
	rules: z.string().nullish(),
	user_editable: z.union([z.boolean(), z.number()]).nullish(),
});

const EggSchema = z.object({
	config: z.object({
		files: z.string().nullish(),
		startup: z.string().nullish(),
		stop: z.string().nullish(),
	}),
	docker_images: z.record(z.string(), z.string()).nullish(),
	meta: z.object({ version: z.string() }),
	name: z.string().min(1),
	scripts: z.object({
		installation: z.object({ script: z.string().nullish() }),
	}),
	startup: z.string(),
	variables: z.array(EggVariableSchema),
});
type Egg = z.infer<typeof EggSchema>;

const DIGITS = /^\d{1,10}$/;
const PORT_NAME = /(?:^|_)PORT$/;

// ---------------------------------------------------------------------------
// Other fields
// ---------------------------------------------------------------------------

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;
const SAFE_FILE_PATH =
	/^[A-Za-z0-9_+-][A-Za-z0-9_.+ -]*(?:\/[A-Za-z0-9_+-][A-Za-z0-9_.+ -]*)*$/;
const FOREIGN_RUNTIME = /wine|proton/i;
const OTHER_RUNTIME = /mono|dotnet|java/i;

function jsonObject(text: string | null | undefined): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(text ?? "{}");
		return parsed !== null &&
			typeof parsed === "object" &&
			!Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: {};
	} catch {
		return {};
	}
}

/** `startedPattern` from the egg's "done" text (plain text, not a regex). */
function startedPattern(egg: Egg, notes: string[]): string | undefined {
	const { done } = jsonObject(egg.config.startup);
	const texts = (Array.isArray(done) ? done : [done]).filter(
		(text): text is string => typeof text === "string" && text !== ""
	);
	if (texts.length === 0) {
		notes.push("the egg has no started text: write startedPattern by hand");
		return;
	}
	if (texts.some((text) => text.startsWith("regex:"))) {
		notes.push("the started text of the egg is a regex: check startedPattern");
	}
	return texts
		.map((text) =>
			text.startsWith("regex:")
				? text.slice("regex:".length)
				: text.trim().replace(REGEX_SPECIAL, String.raw`\$&`)
		)
		.join("|");
}

type DraftStop = { command: string } | { signal: "INT" | "TERM" };
const INTERRUPT_STOPS: readonly string[] = ["^C", "^c", "^^C", "^SIGINT"];

function stopOf(egg: Egg, notes: string[]): DraftStop {
	const stop = (egg.config.stop ?? "").trim();
	// `^C` is Ctrl+C. Eggs also write it as `^c` and `^^C`.
	if (INTERRUPT_STOPS.includes(stop)) {
		return { signal: "INT" };
	}
	if (stop === "" || stop.startsWith("^")) {
		if (stop !== "^SIGTERM") {
			notes.push(
				`the stop setting "${stop}" was not mapped: the game gets SIGTERM, check that it saves`
			);
		}
		return { signal: "TERM" };
	}
	notes.push(
		`stop is the console command "${stop}": check that the game reads commands from stdin`
	);
	return { command: stop };
}

function configFilesOf(egg: Egg, notes: string[]) {
	const paths = Object.keys(jsonObject(egg.config.files));
	const files = paths
		.filter((path) => SAFE_FILE_PATH.test(path))
		.map((path) => ({ label: path.split("/").at(-1) ?? path, path }));
	if (paths.length > 0) {
		notes.push(
			"the egg rewrites settings inside its config files on start; those find and replace rules are not imported, only the file names"
		);
	}
	if (files.length < paths.length) {
		notes.push("a config file path of the egg is not a plain relative path");
	}
	return files;
}

// ---------------------------------------------------------------------------
// The import
// ---------------------------------------------------------------------------

export interface EggImportOptions {
	/** Id of the new game (slug, also the file name of the template). */
	id: string;
	/** Where the egg came from. Required before the template may load. */
	source?: {
		commit: string;
		copyright: string;
		licence: string;
		path: string;
		repo: string;
	};
}

export type EggImportResult =
	| {
			/** What a person must check or fill in before the template is used. */
			checkByHand: string[];
			/** The draft template (not a finished one). */
			draft: Record<string, unknown>;
			ok: true;
	  }
	| { ok: false; reasons: string[] };

function refusals(egg: Egg, script: InstallScriptCheck): string[] {
	const reasons = [...script.reasons];
	const variable = (key: string) =>
		egg.variables.find((entry) => entry.env_variable === key);
	if (variable("WINDOWS_INSTALL")?.default_value === "1") {
		reasons.push(
			"the egg installs the Windows build of the server, which the runner cannot start"
		);
	}
	const images = Object.values(egg.docker_images ?? {});
	if (images.some((image) => FOREIGN_RUNTIME.test(image))) {
		reasons.push(
			"the egg runs in a Wine or Proton image, which the runner has not"
		);
	}
	for (const key of ["STEAM_USER", "STEAM_PASS"]) {
		if ((variable(key)?.default_value ?? "") !== "") {
			reasons.push(
				`the egg sets ${key}: only anonymous SteamCMD login is supported`
			);
		}
	}
	return reasons;
}

function appIdOf(egg: Egg, script: InstallScriptCheck): number | null {
	// The script names the id itself, or the variable that holds it.
	const named = DIGITS.test(script.appId ?? "")
		? script.appId
		: egg.variables.find((entry) => entry.env_variable === "SRCDS_APPID")
				?.default_value;
	return named && DIGITS.test(named) ? Number(named) : null;
}

/** The launch line and the variables it uses. */
function launchOf(egg: Egg, notes: string[]) {
	const split = splitStartup(egg.startup.trim());
	if (!split.ok) {
		notes.push(
			`the start line was not imported (${split.reason}): write runtime.launch by hand`
		);
	}
	const launch = split.ok ? split.args : [];
	const used = new Set(launch.flatMap((arg) => launchPlaceholders(arg)));
	const variables: DraftVariable[] = [];
	for (const variable of egg.variables) {
		const key = variable.env_variable;
		if (INSTALLER_VARIABLES.includes(key)) {
			continue;
		}
		if (!used.has(key)) {
			notes.push(
				`${key} (default "${variable.default_value}") is not in the start line; the egg passes it as env. It was left out: add it to runtime.env by hand if the game needs it`
			);
			continue;
		}
		if (PORT_NAME.test(key)) {
			notes.push(
				`${key} looks like a port: make it an entry of ports and use {{PORT_<name>}} in the launch line`
			);
		}
		variables.push(draftVariable(variable, notes));
	}
	const known = new Set(variables.map((variable) => variable.key));
	for (const name of used) {
		const builtIn = name === "MEMORY_MB" || name.startsWith("PORT_");
		if (!(builtIn || known.has(name))) {
			notes.push(`{{${name}}} in the start line is not a variable of the egg`);
		}
	}
	if (launch.length > 0 && !launch[0]?.startsWith("./")) {
		notes.push(
			"the start line does not begin with a program inside the server folder (./name)"
		);
	}
	return { launch, variables };
}

/** Notes every draft gets: what an egg has no data for. */
function standingNotes(egg: Egg, options: EggImportOptions): string[] {
	const notes = [
		"description: write it in our own words (the text of the egg is not copied)",
		"ports: an egg has none (the panel gives them out). Set them from the game's own documentation",
		"minMemoryMb, installSizeGb, firstBootMinutes, recommendedPlan, shortName, joinHint: an egg has no data for these",
		"family: generic was assumed. For a Source engine game set family source, sourceInfo and steamAppId",
		"query: none was assumed. Set a2s and queryPort if the game answers Steam server queries",
		"labels and variables: check each one, and add a role where it fits (max-players, server-name, rcon-password)",
	];
	if (!options.source) {
		notes.push(
			"source: missing. Give the repo, path, commit, licence and copyright line"
		);
	}
	const images = Object.values(egg.docker_images ?? {});
	if (images.some((image) => OTHER_RUNTIME.test(image))) {
		notes.push(
			"the egg runs in an image with Mono, .NET or Java, which the runner image does not have"
		);
	}
	const beta = egg.variables.find(
		(entry) => entry.env_variable === "SRCDS_BETAID"
	)?.default_value;
	if (beta) {
		notes.push(`the egg installs the beta branch "${beta}": set runtime.beta`);
	}
	return notes;
}

/**
 * Map an egg (parsed JSON) to a draft template. Refuses (`ok: false`) an
 * egg that is not `PTDL_v2`, whose install script is not the standard
 * SteamCMD one, that needs a Steam account, or that only runs on Windows.
 */
export function importEgg(
	raw: unknown,
	options: EggImportOptions
): EggImportResult {
	const parsed = EggSchema.safeParse(raw);
	if (!parsed.success) {
		return { ok: false, reasons: ["the file is not an egg (PTDL_v2 JSON)"] };
	}
	const egg = parsed.data;
	if (egg.meta.version !== EGG_FORMAT) {
		return {
			ok: false,
			reasons: [
				`egg format ${egg.meta.version} is not supported, only ${EGG_FORMAT}`,
			],
		};
	}
	const script = checkInstallScript(egg.scripts.installation.script ?? "");
	const appId = appIdOf(egg, script);
	const reasons = refusals(egg, script);
	if (appId === null && script.reasons.length === 0) {
		reasons.push("the install script names no Steam app id");
	}
	if (reasons.length > 0 || appId === null) {
		return { ok: false, reasons };
	}
	const notes: string[] = [];
	const { launch, variables } = launchOf(egg, notes);
	const pattern = startedPattern(egg, notes);
	const stop = stopOf(egg, notes);
	const draft: Record<string, unknown> = {
		beta: true,
		configFiles: configFilesOf(egg, notes),
		consoleInput: "command" in stop,
		family: "generic",
		id: options.id,
		name: egg.name,
		ports: [],
		query: "none",
		runtime: { appId, kind: "steam", launch },
		...(options.source
			? { source: { kind: "import", ...options.source } }
			: {}),
		...(pattern === undefined ? {} : { startedPattern: pattern }),
		stop,
		tier: "community",
		variables,
	};
	return {
		checkByHand: [...standingNotes(egg, options), ...notes],
		draft,
		ok: true,
	};
}
