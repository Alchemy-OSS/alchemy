import {
	type LogDrainConfig,
	parseLogDrains,
} from "@alchemy/shared/observability";

import type { AppConfig } from "./config";

/**
 * v6 OBS-1: parse LOG_DRAIN. In production an unknown drain or a missing
 * drain variable fails the boot; elsewhere `warn` is told and the bad
 * entries are dropped.
 */
export function logDrainConfig(
	env: Record<string, string | undefined>,
	nodeEnv: AppConfig["nodeEnv"],
	warn: (message: string) => void = () => undefined
): LogDrainConfig {
	const parsed = parseLogDrains(env);
	const problems = [
		...parsed.unknown.map((name) => `unknown drain "${name}"`),
		...parsed.missing.map(({ env: name, kind }) => `${kind} needs ${name}`),
	];
	if (problems.length === 0) {
		return parsed;
	}
	const message = `LOG_DRAIN: ${problems.join("; ")}`;
	if (nodeEnv === "production") {
		throw new Error(message);
	}
	warn(message);
	const missingKinds = new Set(parsed.missing.map(({ kind }) => kind));
	return {
		kinds: parsed.kinds.filter((kind) => !missingKinds.has(kind)),
		missing: parsed.missing,
		unknown: parsed.unknown,
	};
}
