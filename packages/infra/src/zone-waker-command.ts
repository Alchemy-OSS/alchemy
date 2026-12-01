/**
 * The control plane's CLI invocation of the ZoneWaker stack
 * (./zone-waker.ts): one waker VM for one network zone, deployed when the
 * first server with a Static IP in a zone without a live waker starts
 * (apps/server `services/zone-wakers.ts`). Side-effect free like
 * ./commands.ts; import via `@alchemy/infra/zone-waker-command`.
 *
 * The stack reads the same variables as CustomerBase's wakers, for one
 * location: `PLATFORM_WAKER_LOCATIONS=<location>`, `WAKER_TOKEN`,
 * `PLATFORM_API_HOST`, `PLATFORM_SSH_KEYS` and `PLATFORM_SSH_ALLOWED_CIDRS`
 * (from `GS_SSH_ALLOWED_CIDRS`, the knob that already admits the control
 * plane's SSH on game servers).
 */
import { join, resolve } from "node:path";

import { INFRA_HOST_KEYS_ENV } from "@alchemy/shared/fleet";
import type { LocationId } from "@alchemy/shared/plans";

import {
	ciEnv,
	type GameServerAction,
	type GameServerCommand,
	passthroughEnv,
	stackCliArgs,
} from "./commands";

export const ZONE_WAKER_STACK_NAME = "ZoneWaker";

/** Alchemy stage of a location's zone waker: `waker-<location>`. */
export function zoneWakerStage(location: LocationId): string {
	return `waker-${location}`;
}

/** Absolute path of the ZoneWaker stack entrypoint. */
export function zoneWakerStackPath(repoRoot: string): string {
	return join(resolve(repoRoot), "packages", "infra", "src", "zone-waker.ts");
}

export interface ZoneWakerCommandOptions {
	/** Host the waker calls (the control plane's public API host). */
	apiHost: string;
	/** Customer project token: the waker must share the Floating IPs' project. */
	hcloudToken: string;
	/** `INFRA_HOST_KEYS=1`: pin the waker's SSH host key (v7 L5). */
	hostKeys: boolean;
	location: LocationId;
	repoRoot: string;
	/** Operator public keys (`GS_SSH_KEYS`), written to authorized_keys. */
	sshKeys: string | null;
	/** Master `WAKER_TOKEN` (the waker only receives its derived token). */
	token: string;
}

/**
 * Build the CLI invocation that deploys (or destroys) the waker of one
 * location. Run `cmd` with `cwd` and exactly `env`, like
 * `buildGameServerCommand`. A deploy prints the outputs `serverId` and
 * `ipv4`.
 */
export function buildZoneWakerCommand(
	action: GameServerAction,
	opts: ZoneWakerCommandOptions
): GameServerCommand {
	if (!opts.apiHost) {
		throw new Error("apiHost is required");
	}
	if (!opts.token) {
		throw new Error("The waker token is required");
	}
	const repoRoot = resolve(opts.repoRoot);
	const env = passthroughEnv();
	Object.assign(env, {
		PLATFORM_API_HOST: opts.apiHost,
		PLATFORM_WAKER_LOCATIONS: opts.location,
		WAKER_TOKEN: opts.token,
		...(env.GS_SSH_ALLOWED_CIDRS
			? { PLATFORM_SSH_ALLOWED_CIDRS: env.GS_SSH_ALLOWED_CIDRS }
			: {}),
		...(opts.sshKeys ? { PLATFORM_SSH_KEYS: opts.sshKeys } : {}),
		...(opts.hostKeys ? { [INFRA_HOST_KEYS_ENV]: "1" } : {}),
		...ciEnv(opts.hcloudToken),
	});
	return {
		cmd: stackCliArgs(
			repoRoot,
			action,
			zoneWakerStackPath(repoRoot),
			zoneWakerStage(opts.location)
		),
		cwd: repoRoot,
		env,
	};
}
