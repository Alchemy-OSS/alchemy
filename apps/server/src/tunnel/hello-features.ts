import {
	AGENT_FEATURES,
	type AgentFeature,
} from "@alchemy/shared/agent-features";

const KNOWN_FEATURES = new Set<string>(AGENT_FEATURES);

/** Keep only the `hello.features` this control plane knows. */
export function parseFeatures(
	features: readonly string[] | undefined
): AgentFeature[] {
	return (features ?? []).filter((feature): feature is AgentFeature =>
		KNOWN_FEATURES.has(feature)
	);
}
