import { AGENT_BUNDLE_FILE } from "@alchemy/agent/service";
import { Effect } from "effect";

import { agentBundleOptions } from "./agent-bundle-options";
import { buildBunBundle } from "./bun-bundle";

/** Expression the agent bundle reads its build id from (baked in at build time). */
export { AGENT_BUILD_ID_DEFINE } from "./agent-bundle-options";

/**
 * Build the agent into a single Bun-target ESM file (`<dir>/agent.js`) at
 * plan time (see {@link buildBunBundle} and {@link agentBundleOptions}).
 * `process.env.AGENT_BUILD_ID` is a compile-time constant inside the
 * bundle, and the bundle is cached by the hash of its sources under
 * `ALCHEMY_BUNDLE_CACHE` when that is set (v3 F4).
 */
export const buildAgentBundle: Effect.Effect<string> = Effect.promise(() =>
	buildBunBundle(agentBundleOptions({ fileName: AGENT_BUNDLE_FILE }))
);
