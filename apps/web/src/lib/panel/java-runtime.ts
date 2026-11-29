import {
	JAVA_VERSION_SIGNATURE_ID,
	javaSwitchSuggestion,
} from "@alchemy/shared/crashes";
import type { GameDefinition } from "@alchemy/shared/games";
import {
	AUTOMATIC_JAVA_RUNTIME,
	gameHasJavaRuntime,
	isJavaRuntimeId,
	JAVA_RUNTIME_LIST,
	JAVA_RUNTIME_VARIABLE,
	JAVA_RUNTIMES,
	type JavaRuntime,
	type JavaRuntimeChoice,
	type JavaRuntimeId,
	javaRuntimeChoice,
	javaRuntimeIssue,
	resolveJavaRuntime,
} from "@alchemy/shared/java-runtime";

/**
 * pt-java: view model of the Java card in Settings and of the "Switch to
 * Java N" link on a "Wrong Java version" crash. The control plane resolves
 * the same choice with the same shared functions when it builds the
 * runtime config, so what the card says is what the next start runs.
 */

/** Fragment of the Java card in Settings. */
export const JAVA_RUNTIME_ANCHOR = "java";
/** Query parameter the crash link sets to preselect a runtime. */
export const JAVA_RUNTIME_QUERY = "java";

const MODPACK_TYPES = new Set(["MODRINTH", "AUTO_CURSEFORGE", "FTBA"]);
const LATEST_VERSIONS = new Set(["", "LATEST", "SNAPSHOT"]);

function effective(
	game: GameDefinition,
	values: Readonly<Record<string, string>>,
	key: string
): string {
	const value = values[key];
	return value === undefined || value === ""
		? (game.variables.find((variable) => variable.key === key)?.default ?? "")
		: value;
}

/** Text of the "Automatic" option, e.g. "Automatic (Java 21 for 1.21.4)". */
export function automaticLabel(
	game: GameDefinition,
	values: Readonly<Record<string, string>>
): string {
	const auto = resolveJavaRuntime(game, {
		...values,
		[JAVA_RUNTIME_VARIABLE]: AUTOMATIC_JAVA_RUNTIME,
	});
	const type = effective(game, values, "TYPE").trim().toUpperCase();
	const version = effective(game, values, "VERSION").trim();
	if (auto.source === "automatic") {
		return `Automatic (Java ${auto.major} for ${version})`;
	}
	if (MODPACK_TYPES.has(type)) {
		return `Automatic (Java ${auto.major}, the modpack picks its own version)`;
	}
	if (LATEST_VERSIONS.has(version.toUpperCase())) {
		return `Automatic (Java ${auto.major} for the latest Minecraft)`;
	}
	return `Automatic (Java ${auto.major})`;
}

export interface JavaRuntimeOption {
	/** Why the option cannot be picked; null when it can. */
	disabledReason: string | null;
	label: string;
	value: JavaRuntimeChoice;
}

/** Options of the card's select: Automatic first, then each Java. */
export function javaRuntimeOptions(
	game: GameDefinition,
	values: Readonly<Record<string, string>>
): JavaRuntimeOption[] {
	return [
		{
			disabledReason: null,
			label: automaticLabel(game, values),
			value: AUTOMATIC_JAVA_RUNTIME,
		},
		...JAVA_RUNTIME_LIST.map((runtime) => ({
			disabledReason: javaRuntimeIssue(game, {
				...values,
				[JAVA_RUNTIME_VARIABLE]: runtime.id,
			}),
			label: runtime.label,
			value: runtime.id,
		})),
	];
}

/** The stored choice of the server. */
export function currentJavaChoice(
	values: Readonly<Record<string, string>>
): JavaRuntimeChoice {
	return javaRuntimeChoice(values);
}

/** A runtime id from the crash link's query parameter, or null. */
export function javaChoiceFromQuery(
	value: string | null | undefined
): JavaRuntimeChoice | null {
	if (!value) {
		return null;
	}
	return value === AUTOMATIC_JAVA_RUNTIME || isJavaRuntimeId(value)
		? value
		: null;
}

/** Settings link that opens the Java card with `runtime` preselected. */
export function javaSwitchHref(basePath: string, runtime: JavaRuntime): string {
	const search = new URLSearchParams({ [JAVA_RUNTIME_QUERY]: runtime.id });
	return `${basePath}/settings?${search.toString()}#${JAVA_RUNTIME_ANCHOR}`;
}

/**
 * The Java a crash incident asks for: the API's answer when it sends one
 * (`javaRuntime` on the "Wrong Java version" match), else read from the
 * console lines and crash report with the server's current settings. Null
 * for other games, other causes and when unknown.
 */
export function incidentJavaSwitch(
	game: GameDefinition,
	values: Readonly<Record<string, string>>,
	incident: {
		consoleTail: readonly string[];
		crashReport: { excerpt: string } | null;
		signatures: readonly { id: string; javaRuntime?: JavaRuntimeId }[];
	}
): JavaRuntime | null {
	const match = incident.signatures.find(
		(signature) => signature.id === JAVA_VERSION_SIGNATURE_ID
	);
	if (!(match && gameHasJavaRuntime(game))) {
		return null;
	}
	if (match.javaRuntime) {
		return JAVA_RUNTIMES[match.javaRuntime];
	}
	const lines = [
		...incident.consoleTail,
		...(incident.crashReport?.excerpt.split("\n") ?? []),
	];
	return javaSwitchSuggestion(lines, {
		currentMajor: resolveJavaRuntime(game, values).major,
		type: effective(game, values, "TYPE"),
		version: effective(game, values, "VERSION"),
	});
}
