import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { agentBundleOptions } from "@alchemy/infra/agent-bundle-options";
import { type BunBundleOptions, buildBunBundle } from "@alchemy/infra/bun-bundle";
import { OVH_AGENT_FILE } from "@alchemy/infra/ovh-boot";

/** The agent bundle as OVH VMs download it. */
export interface AgentBundle {
	bytes: Uint8Array;
	/** SHA-256 (hex) the first-boot script pins. */
	sha256: string;
}

export interface AgentBundleSource {
	current(): Promise<AgentBundle>;
}

/**
 * v8: the agent bundle OVH VMs fetch on first boot
 * (`GET /agent/v1/bundle`). Built from this checkout with the same
 * options as the Hetzner stack's bundle (`agentBundleOptions`, shared
 * bundle cache), once per source hash: the driver pins the SHA-256 of
 * exactly the bytes the route serves.
 */
export class AgentBundleStore implements AgentBundleSource {
	private readonly build: (options: BunBundleOptions) => Promise<string>;
	private cached: { key: string; bundle: Promise<AgentBundle> } | null = null;
	private readonly options: () => BunBundleOptions;

	constructor(input: {
		build?: (options: BunBundleOptions) => Promise<string>;
		options?: () => BunBundleOptions;
		repoRoot: string;
	}) {
		this.build = input.build ?? buildBunBundle;
		this.options =
			input.options ??
			(() =>
				agentBundleOptions({ fileName: OVH_AGENT_FILE, repoRoot: input.repoRoot }));
	}

	current(): Promise<AgentBundle> {
		const options = this.options();
		const key = options.inputHash ?? "";
		if (this.cached?.key !== key || key === "") {
			const bundle = this.load(options);
			this.cached = { bundle, key };
			// A failed build is not cached: the next call builds again.
			bundle.catch(() => {
				if (this.cached?.bundle === bundle) {
					this.cached = null;
				}
			});
		}
		return (this.cached as { bundle: Promise<AgentBundle> }).bundle;
	}

	private async load(options: BunBundleOptions): Promise<AgentBundle> {
		const dir = await this.build(options);
		const bytes = new Uint8Array(await readFile(join(dir, options.fileName)));
		return {
			bytes,
			sha256: createHash("sha256").update(bytes).digest("hex"),
		};
	}
}
