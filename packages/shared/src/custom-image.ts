import { z } from "zod";

import { launchFixedText, launchPlaceholders } from "./game-template-launch";
import { STEAM_RUNNER_IMAGE } from "./game-template-runner";
import { imageRepository, isSafeMountTarget } from "./games";
import { CUSTOM_GAMES, isCustomGameId } from "./games-custom";
import { heapMemoryMb } from "./games-env";
import { START_COMMAND_PLACEHOLDERS } from "./start-command";

/**
 * Custom server images: a bring-your-own game (`./games-custom`) that runs
 * a container image its customer picked, instead of the steam runner.
 *
 * The rules here are used three times: by the form, by the API (which also
 * resolves the address to a digest and reads the image's size and platform
 * from its registry) and by the agent, which checks every config again
 * before it pulls or starts anything. A rule of this file is a limit of what
 * other people's images may do on our machines: keep it strict.
 *
 * The API offers it only when it is released (`CUSTOM_IMAGES_STATUS` in
 * `./release`) and its switch `CUSTOM_IMAGES_ENABLED` is on (off by default).
 */

/** The only registries an image may come from. */
export const CUSTOM_IMAGE_REGISTRIES = [
	"docker.io",
	"ghcr.io",
	"quay.io",
] as const;
export type CustomImageRegistry = (typeof CUSTOM_IMAGE_REGISTRIES)[number];

/** Largest image, as its compressed layers are downloaded. */
export const CUSTOM_IMAGE_MAX_BYTES = 4 * 1024 ** 3;
/** Most layers of an image (the limit of Docker's storage driver). */
export const CUSTOM_IMAGE_MAX_LAYERS = 127;
/** Longest image address. */
export const CUSTOM_IMAGE_REFERENCE_MAX_CHARS = 255;
/** Longest start command, and most words of it. */
export const CUSTOM_IMAGE_COMMAND_MAX_CHARS = 2000;
export const CUSTOM_IMAGE_COMMAND_MAX_ARGS = 16;
const COMMAND_ARG_MAX_CHARS = 255;
/** Most env variables, and the longest value of one. */
export const CUSTOM_IMAGE_MAX_ENV = 32;
export const CUSTOM_IMAGE_ENV_VALUE_MAX_CHARS = 2000;
/** The user and the folder the form starts with. */
export const CUSTOM_IMAGE_DEFAULT_USER = "1000:1000";
export const CUSTOM_IMAGE_DEFAULT_DATA_PATH = "/data";
const MIN_USER_ID = 1000;
const MAX_USER_ID = 60_000;

/** One path part of a repository name (the distribution spec). */
const REPOSITORY_PART = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;
const IMAGE_TAG = /^\w[\w.-]{0,127}$/;
const IMAGE_DIGEST = /^sha256:[a-f0-9]{64}$/;
const USER = /^([1-9][0-9]{0,4}):([1-9][0-9]{0,4})$/;
const WORDS = /\s+/;
/** The text of a start command around its placeholders. */
const COMMAND_TEXT = /^[A-Za-z0-9_.:@,=/%^+-]*$/;
const KNOWN_PLACEHOLDERS: ReadonlySet<string> = new Set(
	START_COMMAND_PLACEHOLDERS
);
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** Env values are one line without control characters. */
const ENV_VALUE = /^[^\p{Cc}]*$/u;

export interface CustomImageReference {
	/** `sha256:<64 hex>`, or null when the address names a tag. */
	digest: string | null;
	registry: CustomImageRegistry;
	/** Without the registry: `library/debian`, `owner/name`. */
	repository: string;
	/** The tag, `latest` when neither a tag nor a digest is given. */
	tag: string | null;
}

export type CustomImageReferenceResult =
	| { ok: false; reason: string }
	| { ok: true; reference: CustomImageReference };

const ONLY_REGISTRIES =
	"Only images of Docker Hub (docker.io), ghcr.io and quay.io can be used";

const refused = (reason: string): CustomImageReferenceResult => ({
	ok: false,
	reason,
});

/** Docker's rule: the first part is a registry when it looks like a host. */
function isHostPart(part: string): boolean {
	return part.includes(".") || part.includes(":") || part === "localhost";
}

function splitTag(name: string): { path: string; tag: string | null } {
	const colon = name.lastIndexOf(":");
	return colon > name.lastIndexOf("/")
		? { path: name.slice(0, colon), tag: name.slice(colon + 1) }
		: { path: name, tag: null };
}

/**
 * An image address as people type it (`owner/name`, `ghcr.io/owner/name:1.2`,
 * `quay.io/owner/name@sha256:…`), or why it is refused. A name without a
 * registry is on Docker Hub, as for `docker pull`. Any other registry, an IP
 * address and a port are refused.
 */
export function parseCustomImage(value: string): CustomImageReferenceResult {
	const text = value.trim();
	if (text === "" || text.length > CUSTOM_IMAGE_REFERENCE_MAX_CHARS) {
		return refused("Enter an image address, like owner/name:tag");
	}
	const [name = "", digest = null, ...more] = text.split("@");
	if (more.length > 0 || (digest !== null && !IMAGE_DIGEST.test(digest))) {
		return refused("The part after @ must be a sha256 digest");
	}
	const { path, tag } = splitTag(name);
	const parts = path.split("/");
	const [first = ""] = parts;
	let registry: CustomImageRegistry = "docker.io";
	if (parts.length > 1 && isHostPart(first)) {
		const known = CUSTOM_IMAGE_REGISTRIES.find((host) => host === first);
		if (!known) {
			return refused(ONLY_REGISTRIES);
		}
		registry = known;
		parts.shift();
	}
	if (registry === "docker.io" && parts.length === 1) {
		parts.unshift("library");
	}
	const deepEnough =
		registry === "docker.io" ? parts.length === 2 : parts.length >= 2;
	if (!(deepEnough && parts.every((part) => REPOSITORY_PART.test(part)))) {
		return refused(
			"The image name is not valid. Use lower-case letters, like owner/name:tag"
		);
	}
	if (tag !== null && !IMAGE_TAG.test(tag)) {
		return refused("The tag after : is not valid");
	}
	return {
		ok: true,
		reference: {
			digest,
			registry,
			repository: parts.join("/"),
			tag: tag ?? (digest === null ? "latest" : null),
		},
	};
}

/** The full address of a reference, as shown to people. */
export function customImageAddress(reference: CustomImageReference): string {
	const tag = reference.tag === null ? "" : `:${reference.tag}`;
	const digest = reference.digest === null ? "" : `@${reference.digest}`;
	return `${reference.registry}/${reference.repository}${tag}${digest}`;
}

/** The address the agent runs: registry, repository and digest, no tag. */
export function pinnedCustomImage(
	reference: CustomImageReference,
	digest: string
): string {
	return `${reference.registry}/${reference.repository}@${digest}`;
}

/** Whether `image` is exactly what {@link pinnedCustomImage} writes. */
export function isPinnedCustomImage(image: string): boolean {
	const parsed = parseCustomImage(image);
	return (
		parsed.ok &&
		parsed.reference.digest !== null &&
		pinnedCustomImage(parsed.reference, parsed.reference.digest) === image
	);
}

/**
 * Whether a runtime config starts an image of a customer: a bring-your-own
 * game with any image but the steam runner. Whatever is not known to be ours
 * counts as theirs, so it gets the strict rules.
 */
export function runsCustomerImage(config: {
	gameId: string;
	image: string;
}): boolean {
	return (
		isCustomGameId(config.gameId) &&
		imageRepository(config.image) !== imageRepository(STEAM_RUNNER_IMAGE)
	);
}

/** First folders of the system: the server's files never go there. */
const SYSTEM_FOLDERS: ReadonlySet<string> = new Set([
	"bin",
	"boot",
	"dev",
	"etc",
	"lib",
	"lib32",
	"lib64",
	"libx32",
	"proc",
	"root",
	"run",
	"sbin",
	"sys",
	"tmp",
	"usr",
]);
const SYSTEM_VAR_FOLDERS: ReadonlySet<string> = new Set(["lock", "run"]);

/** Why a folder cannot hold the server's files, or null. */
export function customDataPathIssue(path: string): string | null {
	if (!isSafeMountTarget(path)) {
		return "Use a full path inside the image, like /data";
	}
	const [first = "", second = ""] = path.slice(1).split("/");
	const system =
		SYSTEM_FOLDERS.has(first) ||
		(first === "var" && SYSTEM_VAR_FOLDERS.has(second));
	return system ? `/${first} belongs to the system. Use another folder` : null;
}

/** Why a user is refused, or null. Never root and never a system user. */
export function customUserIssue(user: string): string | null {
	const match = USER.exec(user);
	const ids = [Number(match?.[1]), Number(match?.[2])];
	return match && ids.every((id) => id >= MIN_USER_ID && id <= MAX_USER_ID)
		? null
		: `Use two numbers from ${MIN_USER_ID} to ${MAX_USER_ID}, like ${CUSTOM_IMAGE_DEFAULT_USER}`;
}

function wordIssue(word: string): string | null {
	if (word.length > COMMAND_ARG_MAX_CHARS) {
		return `A word of the start command is longer than ${COMMAND_ARG_MAX_CHARS} characters`;
	}
	const names = launchPlaceholders(word);
	if (names.some((name) => !KNOWN_PLACEHOLDERS.has(`{{${name}}}`))) {
		return `Only ${START_COMMAND_PLACEHOLDERS.join(", ")} are filled in`;
	}
	return COMMAND_TEXT.test(launchFixedText(word))
		? null
		: "Use plain words only: no quotes and no shell characters";
}

/** The words of a start command. Empty: the image starts as it is made. */
export function customCommandWords(command: string): string[] {
	const text = command.trim();
	return text === "" ? [] : text.split(WORDS);
}

/** Why a start command is refused, or null. */
export function customCommandIssue(command: string): string | null {
	const words = customCommandWords(command);
	if (words.length > CUSTOM_IMAGE_COMMAND_MAX_ARGS) {
		return `Use at most ${CUSTOM_IMAGE_COMMAND_MAX_ARGS} words`;
	}
	for (const word of words) {
		const issue = wordIssue(word);
		if (issue) {
			return issue;
		}
	}
	return null;
}

/** The value of a placeholder of the start command. */
function placeholderValue(name: string, memoryMb: number): string {
	if (name === "MEMORY_MB") {
		return String(memoryMb);
	}
	if (name === "HEAP_MB") {
		return String(heapMemoryMb(memoryMb));
	}
	const { ports } = CUSTOM_GAMES["custom-steam"];
	const port = ports.find((entry) => `PORT_${entry.name}` === name);
	return port ? String(port.port) : "";
}

/**
 * The command of the container: the words of the start command with their
 * placeholders filled in. They become the arguments of the image's own
 * entrypoint, or the program when it has none. No shell reads them.
 */
export function customImageCommand(
	command: string,
	memoryMb: number
): string[] {
	return customCommandWords(command).map((word) => {
		let filled = word;
		for (const name of new Set(launchPlaceholders(word))) {
			filled = filled.replaceAll(`{{${name}}}`, () =>
				placeholderValue(name, memoryMb)
			);
		}
		return filled;
	});
}

/** A text of at most `max` characters whose rule gives its own reason. */
function checkedText(max: number, issue: (value: string) => string | null) {
	const text = z.string().max(max);
	return text.superRefine((value, ctx) => {
		const message = issue(value);
		if (message) {
			ctx.addIssue({ code: "custom", message });
		}
	});
}

/** Why an image address is refused, or null. */
export function customImageIssue(value: string): string | null {
	const parsed = parseCustomImage(value);
	return parsed.ok ? null : parsed.reason;
}

const PATH_MAX_CHARS = 255;
const USER_MAX_CHARS = 11;
const ImageSchema = checkedText(
	CUSTOM_IMAGE_REFERENCE_MAX_CHARS,
	customImageIssue
);
const CommandSchema = checkedText(
	CUSTOM_IMAGE_COMMAND_MAX_CHARS,
	customCommandIssue
);
const DataPathSchema = checkedText(PATH_MAX_CHARS, customDataPathIssue);
const UserSchema = checkedText(USER_MAX_CHARS, customUserIssue);
const EnvNameSchema = z.string().regex(ENV_NAME);
const EnvValueSchema = checkedText(CUSTOM_IMAGE_ENV_VALUE_MAX_CHARS, (value) =>
	ENV_VALUE.test(value) ? null : "A value must be one line of text"
);
const EnvRecordSchema = z.record(EnvNameSchema, EnvValueSchema);
const EnvSchema = EnvRecordSchema.refine(
	(env) => Object.keys(env).length <= CUSTOM_IMAGE_MAX_ENV,
	{ message: `Use at most ${CUSTOM_IMAGE_MAX_ENV} variables` }
);

/** `PUT /api/servers/{id}/custom-image`: the whole setting, replaced. */
export const SetCustomImageInputSchema = z.object({
	command: CommandSchema.optional(),
	dataPath: DataPathSchema.default(CUSTOM_IMAGE_DEFAULT_DATA_PATH),
	env: EnvSchema.optional(),
	/** The address as typed: `owner/name:tag`, `ghcr.io/owner/name`. */
	image: ImageSchema,
	/** `uid:gid` the program runs as and the server's files belong to. */
	user: UserSchema.default(CUSTOM_IMAGE_DEFAULT_USER),
});
export type SetCustomImageInput = z.infer<typeof SetCustomImageInputSchema>;

/** What the control plane stores on a server that runs a custom image. */
export interface CustomImageFields {
	command: string;
	dataPath: string;
	env: Record<string, string>;
	/** What the agent runs: `docker.io/library/debian@sha256:…`. */
	image: string;
	/** The full address it was resolved from. */
	reference: string;
	resolvedAt: Date;
	/** Compressed size of all layers. */
	sizeBytes: number;
	user: string;
}

export const CustomImageSettingsSchema = z.object({
	command: z.string(),
	dataPath: z.string(),
	env: z.record(z.string(), z.string()),
	image: z.string(),
	reference: z.string(),
	resolvedAt: z.string(),
	sizeBytes: z.number(),
	user: z.string(),
});
export type CustomImageSettings = z.infer<typeof CustomImageSettingsSchema>;

export const CustomImageDtoSchema = z.object({
	/** False while the operator has the switch off: nothing can be set. */
	enabled: z.boolean(),
	/** Null: the server runs the steam runner. */
	settings: CustomImageSettingsSchema.nullable(),
});
export type CustomImageDto = z.infer<typeof CustomImageDtoSchema>;

/** The API's view of a server's stored custom image. */
export function customImageDto(
	stored: CustomImageFields | null | undefined,
	enabled: boolean
): CustomImageDto {
	return {
		enabled,
		settings: stored
			? {
					command: stored.command,
					dataPath: stored.dataPath,
					env: { ...stored.env },
					image: stored.image,
					reference: stored.reference,
					resolvedAt: new Date(stored.resolvedAt).toISOString(),
					sizeBytes: stored.sizeBytes,
					user: stored.user,
				}
			: null,
	};
}
