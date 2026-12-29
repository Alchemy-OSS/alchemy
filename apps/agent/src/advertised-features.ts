import type { AgentFeature } from "@alchemy/shared/agent-features";

/**
 * Capabilities this agent build implements, sent in `hello.features`. Only
 * list a feature of `AGENT_FEATURES` once it is implemented: the control
 * plane gates RPCs, config fields and expected events on this list.
 */
export const BUILD_FEATURES: readonly AgentFeature[] = [
	"players",
	"extract-guard",
	"streaming-upload",
	"disk-events",
	"owned-reads",
	"hardened-runtime",
	"offsite-backups",
	"worlds",
	"sftp",
	"agent-health",
	"agent-requests",
	"prepare-shutdown",
	"crash-report",
	"fs-search",
	"stop-timeout",
	"extra-mounts",
	"backup-exclude",
	"backup-changes",
	"hung-detect",
	"databases",
	"players-a2s",
	"custom-image",
];
