/**
 * The wake-on-connect wakers of the customer Hetzner project (./wakers.ts),
 * shared by the two stacks that declare them: CustomerBase
 * (./customer-base.ts, the operator's `PLATFORM_WAKER_LOCATIONS`) and
 * ZoneWaker (./zone-waker.ts, one location, deployed by the control plane
 * when a network zone needs its first waker). Both read the same
 * variables: `PLATFORM_WAKER_LOCATIONS`, `PLATFORM_WAKER_SERVER_TYPE`,
 * `WAKER_TOKEN`, `PLATFORM_API_HOST` (or `PLATFORM_DOMAIN` -> api.<domain>),
 * `PLATFORM_SSH_KEYS` and `PLATFORM_SSH_ALLOWED_CIDRS`. No stack is
 * declared here, so either stack can import it.
 */
import type { LocationId } from "@alchemy/shared/plans";
import { Effect } from "effect";

import { normalizeDomain } from "./dns";
import { declareHostKeySeed, hostKeysEnabled } from "./host-keys";
import type { WakerInputs } from "./wakers";
import {
	configuredWakerTypeLocations,
	customerBaseOwnsWakers,
	deployWaker,
	planWakerNodes,
	readWakerInputs,
} from "./wakers";

export const CIDR = /^[0-9a-fA-F:.]+\/\d{1,3}$/;
const LIST_SEPARATOR = /[,\n]/;

/** A comma or newline separated variable as trimmed, non-empty items. */
export const splitList = (value: string | undefined): string[] =>
	(value ?? "")
		.split(LIST_SEPARATOR)
		.map((item) => item.trim())
		.filter((item) => item.length > 0);

export interface CustomerWakerInputs {
	/** Host the wakers call (`PLATFORM_API_HOST`, else `api.<PLATFORM_DOMAIN>`). */
	readonly apiHost: string;
	/** `PLATFORM_SSH_KEYS`, written to each waker's authorized_keys. */
	readonly authorizedKeys: string[];
	/** Locations whose waker type is set explicitly. */
	readonly configured: LocationId[];
	readonly inputs: WakerInputs;
	/**
	 * `PLATFORM_SSH_ALLOWED_CIDRS` (tcp/22; must admit what deploys the
	 * waker unit: the CI runner, or the control plane for a ZoneWaker).
	 */
	readonly sshAllowedCidrs: string[];
}

/**
 * The waker inputs of CustomerBase (and of one ZoneWaker); null when the
 * environment declares no waker here (no locations, or the customer VMs
 * share the platform's project, whose Platform stack declares them).
 */
export const readCustomerWakerInputs = (
	env: NodeJS.ProcessEnv
): CustomerWakerInputs | null => {
	const inputs = readWakerInputs(env);
	if (inputs.nodes.length === 0 || !customerBaseOwnsWakers(env)) {
		return null;
	}
	const domain = env.PLATFORM_DOMAIN?.trim();
	const apiHost =
		env.PLATFORM_API_HOST?.trim() ||
		(domain ? `api.${normalizeDomain(domain)}` : undefined);
	if (!apiHost) {
		throw new Error(
			"CustomerBase: PLATFORM_API_HOST or PLATFORM_DOMAIN is required with PLATFORM_WAKER_LOCATIONS (the wakers call the control plane)"
		);
	}
	const sshAllowedCidrs = splitList(env.PLATFORM_SSH_ALLOWED_CIDRS);
	for (const cidr of sshAllowedCidrs) {
		if (!CIDR.test(cidr)) {
			throw new Error(
				`PLATFORM_SSH_ALLOWED_CIDRS entry "${cidr}" is not a CIDR`
			);
		}
	}
	return {
		apiHost,
		authorizedKeys: splitList(env.PLATFORM_SSH_KEYS),
		configured: configuredWakerTypeLocations(env),
		inputs,
		sshAllowedCidrs,
	};
};

/**
 * Declare the wakers of `wakerInputs` in the customer project, by
 * location (CustomerBase's, or the one location of a ZoneWaker).
 * `projectToken` (the customer project's `HCLOUD_TOKEN`) looks up the
 * types of existing wakers and the live stock.
 */
export const deployCustomerWakers = (
	wakerInputs: CustomerWakerInputs,
	projectToken: string | undefined
) =>
	Effect.gen(function* () {
		const wakers: Record<string, Record<string, unknown>> = {};
		const wakerToken = wakerInputs.inputs.token;
		if (!wakerToken) {
			return wakers;
		}
		const nodes = yield* planWakerNodes({
			configured: wakerInputs.configured,
			token: projectToken,
			wakers: wakerInputs.inputs,
		});
		if (wakerInputs.sshAllowedCidrs.length === 0) {
			yield* Effect.logWarning(
				"Wakers: SSH (tcp/22) on the waker Firewalls is open to anywhere. Set PLATFORM_SSH_ALLOWED_CIDRS (it must include what deploys the waker unit: the CI runner, or the control plane for a zone waker)."
			);
		}
		// v7 L5: INFRA_HOST_KEYS=1 pins each waker's SSH host key. The seed
		// is declared even when off, so turning the flag on later replaces
		// the wakers instead of updating them in place (see platform.ts).
		const declaredSeed = yield* declareHostKeySeed;
		const hostKeySeed = hostKeysEnabled(process.env) ? declaredSeed : undefined;
		for (const node of nodes) {
			wakers[node.location] = yield* deployWaker(node, {
				apiHost: wakerInputs.apiHost,
				authorizedKeys: wakerInputs.authorizedKeys,
				...(hostKeySeed ? { hostKeySeed } : {}),
				sshAllowedCidrs: wakerInputs.sshAllowedCidrs,
				token: wakerToken,
			});
		}
		return wakers;
	});
