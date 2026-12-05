import {
	isBuiltInPlaceholder,
	launchArgsProblems,
} from "./game-template-launch";
import {
	ALLOWED_TEMPLATE_LICENCES,
	type GameTemplate,
	type GameTemplateSource,
	type ImageRuntime,
	MAX_TEMPLATE_PUBLIC_PORTS,
	type SteamRuntime,
} from "./game-template-schema";
import type { GameDefinition } from "./games";
import { RESERVED_PORTS } from "./ports";

/**
 * The security rules of a game template that a schema cannot express
 * (design section 5). The schema itself (`./game-template-schema`) already
 * refuses every unknown key, so a template has no field for a script, a
 * privileged flag, host networking or a device.
 *
 * This file imports only types from `./games`, because `./games` builds
 * the registry from the templates (no import cycle at run time). What the
 * rules need from `./games` comes in through {@link TemplateChecks}.
 */

/**
 * What the rules need from `./games`. `./games` exports the one instance
 * (`GAME_TEMPLATE_CHECKS`); tests may pass their own.
 */
export interface TemplateChecks {
	/** `DEFAULT_CONTAINER_CAP_ADD`. */
	readonly defaultCapAdd: readonly string[];
	/** `DEFAULT_CONTAINER_PIDS_LIMIT`. */
	readonly defaultPidsLimit: number;
	/** Issues `GameDefinitionSchema` finds in a compiled template. */
	readonly definitionIssues: (definition: GameDefinition) => string[];
	/** `isDigestPinnedImage`. */
	readonly isDigestPinnedImage: (image: string) => boolean;
}

/**
 * Env names a `steam` template may not set: the runner's own variables and
 * names that change how a shell or the loader starts a program.
 */
const RESERVED_ENV_PREFIXES: readonly string[] = ["ALCHEMY_", "STEAMCMD_"];
const RESERVED_ENV_KEYS: readonly string[] = [
	"BASH_ENV",
	"CDPATH",
	"ENV",
	"HOME",
	"IFS",
	"LD_AUDIT",
	"LD_PRELOAD",
	"PATH",
	"PS4",
	"PWD",
	"SHELL",
	"SHELLOPTS",
	"USER",
];

function isReservedEnvKey(key: string): boolean {
	return (
		RESERVED_ENV_KEYS.includes(key) ||
		RESERVED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))
	);
}

function isValidRegex(pattern: string): boolean {
	try {
		return new RegExp(pattern, "u").source.length > 0;
	} catch {
		return false;
	}
}

function portRuleProblems(template: GameTemplate): string[] {
	const problems: string[] = [];
	const reserved: readonly number[] = RESERVED_PORTS;
	for (const port of template.ports) {
		if (reserved.includes(port.port)) {
			problems.push(
				`port ${port.port} is reserved (SSH, the agent's SFTP port or a service of the VM)`
			);
		}
	}
	const open = template.ports.filter((port) => port.public).length;
	if (open > MAX_TEMPLATE_PUBLIC_PORTS) {
		problems.push(
			`${open} public ports, at most ${MAX_TEMPLATE_PUBLIC_PORTS} are allowed`
		);
	}
	const names = template.ports.map((port) => port.name);
	if (new Set(names).size !== names.length) {
		problems.push("two ports have the same name");
	}
	return problems;
}

function imageRuleProblems(
	runtime: ImageRuntime,
	checks: TemplateChecks
): string[] {
	const problems: string[] = [];
	if (!checks.isDigestPinnedImage(runtime.image)) {
		problems.push(
			"image must be pinned by digest (repo@sha256:...), a tag is not enough"
		);
	}
	for (const capability of runtime.capAdd ?? []) {
		if (!checks.defaultCapAdd.includes(capability)) {
			problems.push(
				`capability ${capability} is not in the default list: a template may only take capabilities away`
			);
		}
	}
	if (
		runtime.pidsLimit !== undefined &&
		runtime.pidsLimit > checks.defaultPidsLimit
	) {
		problems.push(
			`pidsLimit is above the default of ${checks.defaultPidsLimit}`
		);
	}
	const inside = `${runtime.dataMountPath}/`;
	for (const mount of runtime.extraMounts ?? []) {
		if (!mount.target.startsWith(inside)) {
			problems.push(`extra mount ${mount.target} is outside the data folder`);
		}
	}
	return problems;
}

function steamRuleProblems(
	template: GameTemplate,
	runtime: SteamRuntime
): string[] {
	const problems = launchArgsProblems(runtime.launch, {
		portNames: new Set(template.ports.map((port) => port.name)),
		variableKeys: new Set(template.variables.map((variable) => variable.key)),
	});
	for (const key of Object.keys(runtime.env ?? {})) {
		if (isReservedEnvKey(key)) {
			problems.push(`env ${key} is reserved and cannot be set by a template`);
		}
	}
	if (template.eula && isReservedEnvKey(template.eula.envKey)) {
		problems.push(`the EULA env ${template.eula.envKey} is reserved`);
	}
	for (const variable of template.variables) {
		if (isBuiltInPlaceholder(variable.key)) {
			problems.push(
				`variable ${variable.key} has the name of a built-in placeholder`
			);
		}
		if (variable.forceEmpty) {
			problems.push(`variable ${variable.key}: forceEmpty needs kind image`);
		}
	}
	return problems;
}

function sourceRuleProblems(source: GameTemplateSource): string[] {
	const allowed: readonly string[] = ALLOWED_TEMPLATE_LICENCES;
	if (source.kind === "import" && !allowed.includes(source.licence)) {
		return [
			`licence ${source.licence} is not on the allowed list (${allowed.join(", ")})`,
		];
	}
	return [];
}

/**
 * Why a template that fits `GameTemplateSchema` breaks a rule, or an empty
 * list. These are the rules a schema cannot express.
 */
export function templateRuleProblems(
	template: GameTemplate,
	checks: TemplateChecks
): string[] {
	const problems = [
		...portRuleProblems(template),
		...sourceRuleProblems(template.source),
	];
	const { runtime } = template;
	if (runtime.kind === "image") {
		problems.push(...imageRuleProblems(runtime, checks));
		if ("signal" in template.stop && template.stop.signal !== "TERM") {
			problems.push("only the steam runner can stop a game with SIGINT");
		}
	} else {
		problems.push(...steamRuleProblems(template, runtime));
	}
	if (template.family !== "source" && template.family !== "generic") {
		problems.push("a template game is of the family source or generic");
	}
	if (template.tier === "community" && template.beta !== true) {
		problems.push("a community game is beta until it has run on a real VM");
	}
	if (!isValidRegex(template.startedPattern)) {
		problems.push("startedPattern is not a valid regex");
	}
	return problems;
}
