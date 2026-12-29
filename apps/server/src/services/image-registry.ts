import { createHash } from "node:crypto";
import {
	CUSTOM_IMAGE_MAX_BYTES,
	CUSTOM_IMAGE_MAX_LAYERS,
	type CustomImageReference,
	type CustomImageRegistry,
	customImageAddress,
	parseCustomImage,
	pinnedCustomImage,
} from "@alchemy/shared/custom-image";
import { z } from "zod";

import { ApiHttpError, badRequest, serviceUnavailable } from "../lib/errors";

/**
 * Reads a public container image from its registry: which digest a tag has
 * now, whether it is made for linux/amd64 and how large it is. Nothing is
 * downloaded but the image's own description.
 *
 * The address comes from a customer, so no part of it chooses a host. The
 * hosts are the constants below: a registry's answer names no token server
 * either (the `WWW-Authenticate` header is not read), and a redirect is
 * followed only for the config file, once, to the registry's known storage
 * hosts and without the token. Every answer has a size limit, one timeout
 * covers the whole lookup, and every document is checked against its digest.
 */

interface RegistryHosts {
	readonly api: string;
	/** Hosts a file of this registry may be stored on. */
	readonly storage: ReadonlySet<string>;
	/** Where an anonymous pull token of a repository comes from. */
	readonly token: (repository: string) => string;
}

const HOSTS: Record<CustomImageRegistry, RegistryHosts> = {
	"docker.io": {
		api: "https://registry-1.docker.io",
		storage: new Set([
			"docker-images-prod.6aa30f8b08e16409b46e0173d6de2f56.r2.cloudflarestorage.com",
			"production.cloudflare.docker.com",
			"production.cloudfront.docker.com",
		]),
		token: (repository) =>
			`https://auth.docker.io/token?service=registry.docker.io&scope=repository:${repository}:pull`,
	},
	"ghcr.io": {
		api: "https://ghcr.io",
		storage: new Set(["pkg-containers.githubusercontent.com"]),
		token: (repository) =>
			`https://ghcr.io/token?service=ghcr.io&scope=repository:${repository}:pull`,
	},
	"quay.io": {
		api: "https://quay.io",
		storage: new Set(["cdn01.quay.io", "cdn02.quay.io", "cdn03.quay.io"]),
		token: (repository) =>
			`https://quay.io/v2/auth?service=quay.io&scope=repository:${repository}:pull`,
	},
};

const KIB = 1024;
const MAX_TOKEN_BYTES = 64 * KIB;
const MAX_MANIFEST_BYTES = 4 * KIB * KIB;
const MAX_CONFIG_BYTES = 4 * KIB * KIB;
const DEFAULT_TIMEOUT_MS = 15_000;

const INDEX_TYPES = [
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
];
const MANIFEST_TYPES = [
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.v2+json",
];
/** A container image, not another kind of file kept in a registry. */
const CONFIG_TYPES = new Set([
	"application/vnd.docker.container.image.v1+json",
	"application/vnd.oci.image.config.v1+json",
]);
const ACCEPT_MANIFEST = [...INDEX_TYPES, ...MANIFEST_TYPES].join(", ");
/** Layers a registry must not hand out, or that live somewhere else. */
const FOREIGN_LAYER = /foreign|nondistributable/;
const TOKEN = /^[\w.~+/=-]{1,16384}$/;
const DIGEST = /^sha256:[a-f0-9]{64}$/;

const DigestSchema = z.string().regex(DIGEST);
const SizeSchema = z.number().int().nonnegative();
const TokenSchema = z.object({
	access_token: z.string().regex(TOKEN).optional(),
	token: z.string().regex(TOKEN).optional(),
});
const IndexSchema = z.object({
	layers: z.undefined().optional(),
	manifests: z.array(
		z.object({
			digest: DigestSchema,
			mediaType: z.string().optional(),
			platform: z
				.object({
					architecture: z.string(),
					os: z.string(),
					variant: z.string().optional(),
				})
				.optional(),
		})
	),
	mediaType: z.enum(INDEX_TYPES).optional(),
	schemaVersion: z.literal(2),
});
const ManifestSchema = z.object({
	config: z.object({
		digest: DigestSchema,
		mediaType: z.string(),
		size: SizeSchema,
	}),
	layers: z.array(
		z.object({
			mediaType: z.string(),
			size: SizeSchema,
			urls: z.array(z.string()).optional(),
		})
	),
	manifests: z.undefined().optional(),
	mediaType: z.enum(MANIFEST_TYPES).optional(),
	schemaVersion: z.literal(2),
});
const ConfigSchema = z.object({
	architecture: z.string(),
	config: z
		.object({ Volumes: z.record(z.string(), z.unknown()).nullish() })
		.nullish(),
	os: z.string(),
});
type Manifest = z.infer<typeof ManifestSchema>;

export interface ResolvedImage {
	/** What the agent runs: registry, repository and digest. */
	image: string;
	/** The full address it was resolved from. */
	reference: string;
	/** Compressed size of all layers. */
	sizeBytes: number;
	/** Folders the image declares as volumes. */
	volumes: string[];
}

export interface ImageRegistryOptions {
	fetch?: typeof fetch;
	timeoutMs?: number;
}

const notPublic = () =>
	badRequest(
		"This image was not found. Check the name and the tag. Only public images can be used"
	);
const notUsable = (reason: string) =>
	badRequest(`This image cannot be used: ${reason}`);
const notUnderstood = () =>
	notUsable("its registry describes it in a way we cannot read");
const wrongPlatform = () => notUsable("it is not made for linux/amd64");
const unavailable = (message: string) =>
	serviceUnavailable(message, "registry_unavailable");

const registryProblem = () =>
	unavailable("The image registry has a problem. Try again later");

/** The error of an answer that is not a 200. */
function answerError(status: number): ApiHttpError {
	if ([400, 401, 403, 404].includes(status)) {
		return notPublic();
	}
	return status === 429
		? unavailable(
				"The image registry limits how often we may ask. Try again later"
			)
		: registryProblem();
}

/** The body of an answer, never more than `max` bytes of it. */
async function readBody(response: Response, max: number): Promise<Uint8Array> {
	const declared = Number(response.headers.get("content-length") ?? 0);
	const reader = response.body?.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	let tooLarge = declared > max;
	while (reader && !tooLarge) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		size += value.byteLength;
		tooLarge = size > max;
		chunks.push(value);
	}
	if (tooLarge) {
		await reader?.cancel().catch(() => undefined);
		throw notUsable("its description is too large");
	}
	return Buffer.concat(chunks);
}

const digestOf = (bytes: Uint8Array): string =>
	`sha256:${createHash("sha256").update(bytes).digest("hex")}`;

function parseJson<T>(schema: z.ZodType<T>, bytes: Uint8Array): T | null {
	try {
		const parsed = schema.safeParse(
			JSON.parse(new TextDecoder().decode(bytes))
		);
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

/** Where a config file is stored, or null when it is no known host. */
function storageUrl(
	location: string | null,
	storage: ReadonlySet<string>
): string | null {
	if (!(location && URL.canParse(location))) {
		return null;
	}
	const url = new URL(location);
	const known =
		url.protocol === "https:" &&
		url.port === "" &&
		url.username === "" &&
		url.password === "" &&
		storage.has(url.hostname);
	return known ? url.href : null;
}

/** The compressed size of an image that may run here. */
function checkedSize({ config, layers }: Manifest): number {
	if (!CONFIG_TYPES.has(config.mediaType)) {
		throw notUsable("it is not a container image");
	}
	if (layers.length === 0 || layers.length > CUSTOM_IMAGE_MAX_LAYERS) {
		throw notUsable(`it must have 1 to ${CUSTOM_IMAGE_MAX_LAYERS} layers`);
	}
	if (
		layers.some(
			(layer) =>
				FOREIGN_LAYER.test(layer.mediaType) || (layer.urls ?? []).length > 0
		)
	) {
		throw notUsable("a part of it is stored outside its registry");
	}
	const size = layers.reduce((sum, layer) => sum + layer.size, 0);
	if (size > CUSTOM_IMAGE_MAX_BYTES) {
		throw notUsable(
			`it is larger than ${CUSTOM_IMAGE_MAX_BYTES / KIB ** 3} GB (compressed)`
		);
	}
	return size;
}

/** One lookup: its repository, its token and its deadline. */
class Lookup {
	private readonly fetch: typeof fetch;
	private readonly hosts: RegistryHosts;
	private readonly repository: string;
	private readonly signal: AbortSignal;
	private token = "";

	constructor(
		reference: CustomImageReference,
		options: { fetch: typeof fetch; signal: AbortSignal }
	) {
		this.fetch = options.fetch;
		this.hosts = HOSTS[reference.registry];
		this.repository = reference.repository;
		this.signal = options.signal;
	}

	private get(url: string, headers: Record<string, string>) {
		const { fetch: send } = this;
		return send(url, {
			headers,
			redirect: "manual",
			signal: this.signal,
		});
	}

	private api(path: string, accept: string) {
		return this.get(`${this.hosts.api}/v2/${this.repository}/${path}`, {
			accept,
			authorization: `Bearer ${this.token}`,
		});
	}

	async signIn(): Promise<void> {
		const response = await this.get(this.hosts.token(this.repository), {
			accept: "application/json",
		});
		if (response.status !== 200) {
			throw answerError(response.status);
		}
		const body = await readBody(response, MAX_TOKEN_BYTES);
		const parsed = parseJson(TokenSchema, body);
		const token = parsed?.token ?? parsed?.access_token;
		if (!token) {
			throw registryProblem();
		}
		this.token = token;
	}

	/** A manifest or an index by tag or digest, with the digest it really has. */
	async manifest(ref: string): Promise<{ bytes: Uint8Array; digest: string }> {
		const response = await this.api(`manifests/${ref}`, ACCEPT_MANIFEST);
		if (response.status !== 200) {
			throw answerError(response.status);
		}
		const bytes = await readBody(response, MAX_MANIFEST_BYTES);
		const digest = digestOf(bytes);
		if (DIGEST.test(ref) && ref !== digest) {
			throw notUnderstood();
		}
		return { bytes, digest };
	}

	/** The image's own config file: its platform and its volumes. */
	async config(digest: string): Promise<z.infer<typeof ConfigSchema>> {
		let response = await this.api(`blobs/${digest}`, "*/*");
		if (response.status >= 300 && response.status < 400) {
			const url = storageUrl(
				response.headers.get("location"),
				this.hosts.storage
			);
			if (!url) {
				throw unavailable(
					"The image registry sent us to an unknown host. Try again later"
				);
			}
			response = await this.get(url, { accept: "*/*" });
			// The registry named this file itself: any refusal is its fault.
			if (response.status !== 200) {
				throw registryProblem();
			}
		}
		if (response.status !== 200) {
			throw answerError(response.status);
		}
		const bytes = await readBody(response, MAX_CONFIG_BYTES);
		const parsed = parseJson(ConfigSchema, bytes);
		if (digestOf(bytes) !== digest || !parsed) {
			throw notUnderstood();
		}
		return parsed;
	}
}

/** The digest of the linux/amd64 image of an index, or null for no index. */
function platformDigest(bytes: Uint8Array): string | null {
	const index = parseJson(IndexSchema, bytes);
	if (!index) {
		return null;
	}
	const match = index.manifests.find(
		({ mediaType, platform }) =>
			platform?.os === "linux" &&
			platform.architecture === "amd64" &&
			(platform.variant ?? "v1") === "v1" &&
			(mediaType === undefined || MANIFEST_TYPES.includes(mediaType))
	);
	if (!match) {
		throw wrongPlatform();
	}
	return match.digest;
}

async function lookUp(
	reference: CustomImageReference,
	lookup: Lookup
): Promise<ResolvedImage> {
	await lookup.signIn();
	let found = await lookup.manifest(
		reference.digest ?? reference.tag ?? "latest"
	);
	const inIndex = platformDigest(found.bytes);
	if (inIndex) {
		found = await lookup.manifest(inIndex);
	}
	const manifest = parseJson(ManifestSchema, found.bytes);
	if (!manifest) {
		throw notUnderstood();
	}
	const sizeBytes = checkedSize(manifest);
	const config = await lookup.config(manifest.config.digest);
	if (config.os !== "linux" || config.architecture !== "amd64") {
		throw wrongPlatform();
	}
	return {
		image: pinnedCustomImage(reference, found.digest),
		reference: customImageAddress(reference),
		sizeBytes,
		volumes: Object.keys(config.config?.Volumes ?? {}),
	};
}

export class ImageRegistryReader {
	private readonly fetch: typeof fetch;
	private readonly timeoutMs: number;

	constructor(options: ImageRegistryOptions = {}) {
		this.fetch = options.fetch ?? fetch;
		this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	}

	/**
	 * The image an address names now. Throws a 400 that says why it cannot be
	 * used, or 503 `registry_unavailable` when the registry does not answer.
	 */
	async resolve(address: string): Promise<ResolvedImage> {
		const parsed = parseCustomImage(address);
		if (!parsed.ok) {
			throw badRequest(parsed.reason);
		}
		const lookup = new Lookup(parsed.reference, {
			fetch: this.fetch,
			signal: AbortSignal.timeout(this.timeoutMs),
		});
		try {
			return await lookUp(parsed.reference, lookup);
		} catch (error) {
			if (error instanceof ApiHttpError) {
				throw error;
			}
			throw unavailable(
				"The image registry did not answer in time. Try again later"
			);
		}
	}
}
