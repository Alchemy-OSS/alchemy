import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { buildAgentBundle } from "@alchemy/infra/agent-bundle";
import { Effect } from "effect";

/**
 * Where a VM downloads the agent from: an HTTPS URL and the sha256 the boot
 * script checks the download against (`agentBundleSection`).
 */
export interface AgentBundleRef {
	sha256: string;
	url: string;
}

export interface AgentBundleSource {
	resolve: () => Promise<AgentBundleRef>;
}

/** A bundle the operator hosts (`*_AGENT_BUNDLE_URL` with its sha256). */
export const staticAgentBundle = (ref: AgentBundleRef): AgentBundleSource => ({
	resolve: () => Promise.resolve(ref),
});

/** Path of the self-hosted bundle: `/agent-bundle/<sha256>.js`. */
export const AGENT_BUNDLE_ROUTE = "/agent-bundle";
const FILE_NAME = /^([0-9a-f]{64})\.js$/;
const TRAILING_SLASHES = /\/+$/;

export interface AgentBundleHostOptions {
	/** HTTPS origin VMs reach this API on (`ADMIN_SERVERS_AGENT_API_URL`). */
	baseUrl: string;
	/** Builds the bundle and returns its file (tests pass a fixed one). */
	build?: () => Promise<Uint8Array>;
	/** Clock of the failed-build pause (tests pass a fake one). */
	now?: () => number;
}

/**
 * A failed build is remembered this long: callers in that window get the
 * same error at once instead of starting another build (a burst of
 * bundle downloads must not rebuild in a loop).
 */
export const FAILED_BUILD_RETRY_MS = 60_000;

interface Built {
	bytes: Uint8Array;
	sha256: string;
}

/** The bundle's file in the build directory (the agent's `AGENT_BUNDLE_FILE`). */
const AGENT_BUNDLE_FILE = "agent.js";

const buildFromSource = async (): Promise<Uint8Array> => {
	const dir = await Effect.runPromise(buildAgentBundle);
	return new Uint8Array(await readFile(join(dir, AGENT_BUNDLE_FILE)));
};

/**
 * The API serves the agent bundle of the code it runs, so a VM it creates
 * downloads exactly the agent this build expects (no bucket to upload to
 * on every ship). The bundle is built once, on the first VM that needs
 * it, and served at `<baseUrl>/agent-bundle/<sha256>.js`; any other hash
 * is a 404, so the URL never serves different bytes than its name says.
 */
export class AgentBundleHost implements AgentBundleSource {
	private built: Promise<Built> | null = null;
	private failed: { error: unknown; until: number } | null = null;
	private readonly options: AgentBundleHostOptions;

	constructor(options: AgentBundleHostOptions) {
		this.options = options;
	}

	private bundle(): Promise<Built> {
		if (this.built) {
			return this.built;
		}
		const now = this.options.now ?? Date.now;
		if (this.failed && now() < this.failed.until) {
			return Promise.reject(this.failed.error);
		}
		this.failed = null;
		const build = this.options.build ?? buildFromSource;
		const built = build().then((bytes) => ({
			bytes,
			sha256: createHash("sha256").update(bytes).digest("hex"),
		}));
		this.built = built;
		// A failed build is retried by a caller after FAILED_BUILD_RETRY_MS.
		built.catch((error: unknown) => {
			if (this.built === built) {
				this.built = null;
				this.failed = { error, until: now() + FAILED_BUILD_RETRY_MS };
			}
		});
		return built;
	}

	async resolve(): Promise<AgentBundleRef> {
		const { sha256 } = await this.bundle();
		const base = this.options.baseUrl.replace(TRAILING_SLASHES, "");
		return { sha256, url: `${base}${AGENT_BUNDLE_ROUTE}/${sha256}.js` };
	}

	/** The bundle named `<sha256>.js` when it is the one this API serves; null otherwise. */
	async file(name: string): Promise<Uint8Array | null> {
		const sha256 = FILE_NAME.exec(name)?.[1];
		// Built on demand too: a VM may download after an API restart (the
		// same sources build the same bytes). Built once either way.
		if (!sha256) {
			return null;
		}
		const built = await this.bundle().catch(() => null);
		return built?.sha256 === sha256 ? built.bytes : null;
	}
}
