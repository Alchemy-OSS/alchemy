import { join } from "node:path";

import type { BunBundleOptions } from "./bun-bundle";
import {
	AGENT_BUNDLE_SOURCES,
	agentBuildId,
	REPO_ROOT,
	sourceTreeHash,
} from "./bundle-hash";

/** Expression the agent bundle reads its build id from (baked in at build time). */
export const AGENT_BUILD_ID_DEFINE = "process.env.AGENT_BUILD_ID";

/** Repo-relative entrypoint of the agent bundle (./agent-entry.ts). */
export const AGENT_ENTRY_PATH = "packages/infra/src/agent-entry.ts";

/**
 * `buildBunBundle` options of the agent bundle. One definition for both
 * ways the bundle reaches a VM: the Hetzner stack ships it over SSH
 * (./agent-bundle.ts) and the control plane serves it to OVH VMs, which
 * fetch it on first boot. Free of Alchemy imports so the API server can
 * use it. `process.env.AGENT_BUILD_ID` is a compile-time constant inside
 * the bundle ({@link agentBuildId}).
 */
export const agentBundleOptions = (input: {
	/** Output file name inside the bundle directory (e.g. `agent.js`). */
	fileName: string;
	/** The checkout to build from (default: this one). */
	repoRoot?: string;
}): BunBundleOptions => {
	const repoRoot = input.repoRoot ?? REPO_ROOT;
	const buildId = agentBuildId(repoRoot);
	return {
		define: { [AGENT_BUILD_ID_DEFINE]: JSON.stringify(buildId) },
		entry: join(repoRoot, AGENT_ENTRY_PATH),
		fileName: input.fileName,
		inputHash: sourceTreeHash(AGENT_BUNDLE_SOURCES, {
			extra: [`build-id ${buildId}`],
			repoRoot,
		}),
		label: "agent",
		tempPrefix: "alchemy-agent-",
	};
};
