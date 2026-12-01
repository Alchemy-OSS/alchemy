import {
	ZoneWakerDeploy,
	type ZoneWakerDeployFields,
} from "@alchemy/db/models/zone-waker-deploy.model";
import { ZONE_WAKER_LOCATION } from "@alchemy/infra/server-types";
import { buildZoneWakerCommand } from "@alchemy/infra/zone-waker-command";
import {
	type LocationId,
	LocationIdSchema,
	type NetworkZone,
	networkZoneOf,
} from "@alchemy/shared/plans";

import type { AppConfig } from "../config";
import { createLogger, errorMessage } from "../lib/logger";
import { parseStackOutputs } from "../provisioner/drivers/alchemy";
import {
	ALCHEMY_TIMEOUT_MS,
	runAlchemyCli,
} from "../provisioner/drivers/alchemy-cli";
import { Redactor } from "../provisioner/job-log";
import { wakerCandidates } from "./wakers";

const log = createLogger("zone-wakers");

/**
 * go-live: every region sells, so every network zone gets its waker
 * (wake-on-connect) without an operator. The first deploy of a server
 * with a Static IP in a zone that has no live waker starts the ZoneWaker
 * stack for that zone (`@alchemy/infra/zone-waker-command`) in the
 * background. Until the waker calls in, the zone's servers work as before
 * without one: they run normally, sleep when idle, and wake from the panel
 * (the panel offers wake-on-connect only where a waker is live), so no
 * customer is ever stranded.
 */

/** A deploy not finished after this long is dead (the CLI limit plus slack). */
export const ZONE_WAKER_LEASE_MS = ALCHEMY_TIMEOUT_MS + 15 * 60_000;
const FIRST_RETRY_MS = 30 * 60_000;
const MAX_RETRY_MS = 6 * 60 * 60_000;

/** Wait after the `attempts`-th failed deploy: 30 min, doubling, at most 6 h. */
export function zoneWakerRetryDelayMs(attempts: number): number {
	return Math.min(
		FIRST_RETRY_MS * 2 ** Math.max(0, attempts - 1),
		MAX_RETRY_MS
	);
}

/** A claimed deploy (finish it with the same claim). */
export interface ZoneWakerClaim {
	attempts: number;
	startedAt: Date;
}

export type ZoneWakerOutcome =
	| { ok: true; serverId: string | null }
	| { error: string; ok: false; retryAt: Date };

/** Where deploys are claimed and recorded (Mongo in production). */
export interface ZoneWakerStore {
	/**
	 * Claim the zone's deploy, or null while another deploy of it runs, a
	 * failure waits for its retry time, or a finished deploy is younger than
	 * {@link ZONE_WAKER_LEASE_MS} (its waker may still be booting).
	 */
	claim: (
		zone: NetworkZone,
		location: LocationId,
		now: Date
	) => Promise<ZoneWakerClaim | null>;
	finish: (
		zone: NetworkZone,
		claim: ZoneWakerClaim,
		outcome: ZoneWakerOutcome,
		now: Date
	) => Promise<void>;
}

const DUPLICATE_KEY = 11_000;

/** {@link ZoneWakerStore} on the `zone_waker_deploys` collection. */
export const mongoZoneWakerStore: ZoneWakerStore = {
	async claim(zone, location, now) {
		const stale = new Date(now.getTime() - ZONE_WAKER_LEASE_MS);
		try {
			const doc = await ZoneWakerDeploy.findOneAndUpdate(
				{
					_id: zone,
					$or: [
						{ nextAttemptAt: { $lte: now }, status: "failed" },
						{ startedAt: { $lte: stale }, status: { $ne: "failed" } },
					],
				},
				{
					$inc: { attempts: 1 },
					$set: {
						finishedAt: null,
						location,
						nextAttemptAt: null,
						startedAt: now,
						status: "deploying",
					},
				},
				{ returnDocument: "after", upsert: true }
			)
				.lean<ZoneWakerDeployFields>()
				.exec();
			return doc ? { attempts: doc.attempts, startedAt: doc.startedAt } : null;
		} catch (error) {
			// The zone exists and is not claimable (the upsert collided).
			if ((error as { code?: unknown }).code === DUPLICATE_KEY) {
				return null;
			}
			throw error;
		}
	},
	async finish(zone, claim, outcome, now) {
		await ZoneWakerDeploy.updateOne(
			{ _id: zone, startedAt: claim.startedAt, status: "deploying" },
			{
				$set: outcome.ok
					? {
							finishedAt: now,
							hetznerServerId: outcome.serverId,
							lastError: null,
							status: "deployed",
						}
					: {
							finishedAt: now,
							lastError: outcome.error,
							nextAttemptAt: outcome.retryAt,
							status: "failed",
						},
			}
		).exec();
	},
};

export interface ZoneWakerDeps {
	/** Deploy the waker of `location`; resolves with its Hetzner id, if printed. */
	deploy: (location: LocationId) => Promise<string | null>;
	/** Whether the network zone of `location` has a live waker now. */
	hasLiveWaker: (location: LocationId) => Promise<boolean>;
	now?: () => Date;
	/** A deploy failed (operators are told; it is retried at `retryAt`). */
	onFailed?: (info: {
		attempts: number;
		error: string;
		location: LocationId;
		retryAt: Date;
		zone: NetworkZone;
	}) => void;
	store: ZoneWakerStore;
}

/** What {@link ZoneWakers.ensure} did. */
export type ZoneWakerRequest = "busy" | "live" | "started" | "unknown_location";

export class ZoneWakers {
	private readonly deps: ZoneWakerDeps;
	private readonly running = new Set<Promise<void>>();

	constructor(deps: ZoneWakerDeps) {
		this.deps = deps;
	}

	/**
	 * Make sure the zone of `location` has a waker: nothing when one is
	 * live, else claim the zone and deploy its waker in the background (the
	 * caller never waits for the deploy).
	 */
	async ensure(location: string): Promise<ZoneWakerRequest> {
		const parsed = LocationIdSchema.safeParse(location);
		if (!parsed.success) {
			return "unknown_location";
		}
		if (await this.deps.hasLiveWaker(parsed.data)) {
			return "live";
		}
		const zone = networkZoneOf(parsed.data);
		const wakerLocation = ZONE_WAKER_LOCATION[zone];
		const claim = await this.deps.store.claim(zone, wakerLocation, this.now());
		if (!claim) {
			return "busy";
		}
		log.info("deploying the waker of a zone without one", {
			attempts: claim.attempts,
			location: wakerLocation,
			zone,
		});
		const run = this.deploy(zone, wakerLocation, claim).finally(() => {
			this.running.delete(run);
		});
		this.running.add(run);
		return "started";
	}

	/** Resolves once every deploy started here has finished. */
	async settled(): Promise<void> {
		await Promise.all([...this.running]);
	}

	private now(): Date {
		return this.deps.now?.() ?? new Date();
	}

	private async deploy(
		zone: NetworkZone,
		location: LocationId,
		claim: ZoneWakerClaim
	): Promise<void> {
		let outcome: ZoneWakerOutcome;
		try {
			const serverId = await this.deps.deploy(location);
			outcome = { ok: true, serverId };
			log.info("zone waker deployed", { location, serverId, zone });
		} catch (error) {
			const retryAt = new Date(
				this.now().getTime() + zoneWakerRetryDelayMs(claim.attempts)
			);
			outcome = { error: errorMessage(error), ok: false, retryAt };
			log.error("zone waker deploy failed", {
				attempts: claim.attempts,
				error: outcome.error,
				location,
				retryAt: retryAt.toISOString(),
				zone,
			});
			this.deps.onFailed?.({
				attempts: claim.attempts,
				error: outcome.error,
				location,
				retryAt,
				zone,
			});
		}
		await this.deps.store
			.finish(zone, claim, outcome, this.now())
			.catch((error) =>
				log.error("recording the zone waker deploy failed", {
					error: errorMessage(error),
					zone,
				})
			);
	}
}

export interface AlchemyZoneWakerOptions {
	/** The control plane's public URL (the waker calls its host). */
	apiUrl: string;
	hcloudToken: string;
	hostKeys: boolean;
	/** Removes platform secrets from an error before it is stored or mailed. */
	redact: (text: string) => string;
	repoRoot: string;
	sshKeys: string | null;
	timeoutMs?: number;
	/** Master `WAKER_TOKEN`. */
	token: string;
}

/** {@link ZoneWakerDeps.deploy} running the ZoneWaker stack with the alchemy CLI. */
export function alchemyZoneWakerDeploy(
	options: AlchemyZoneWakerOptions
): ZoneWakerDeps["deploy"] {
	return async (location) => {
		const command = buildZoneWakerCommand("deploy", {
			apiHost: new URL(options.apiUrl).host,
			hcloudToken: options.hcloudToken,
			hostKeys: options.hostKeys,
			location,
			repoRoot: options.repoRoot,
			sshKeys: options.sshKeys,
			token: options.token,
		});
		try {
			const output = await runAlchemyCli(command, {
				action: "deploy",
				log: (line) => log.debug(options.redact(line), { location }),
				signal: new AbortController().signal,
				timeoutMs: options.timeoutMs,
			});
			return parseStackOutputs(output).serverId ?? null;
		} catch (error) {
			throw new Error(options.redact(errorMessage(error)));
		}
	};
}

/**
 * The production {@link ZoneWakers}: alchemy driver with a customer
 * project token and a waker token, else null (no wakers to deploy).
 * Failures are mailed to operators.
 */
export function createZoneWakers(
	config: Pick<
		AppConfig,
		| "hcloudToken"
		| "infraHostKeys"
		| "provisionerDriver"
		| "publicApiUrl"
		| "repoRoot"
		| "sshKeys"
		| "wakerServerIds"
		| "wakerToken"
	>,
	deps: {
		emailOperators: (subject: string, text: string) => Promise<void>;
		/** Platform secrets, redacted from errors (v3 H7). */
		secrets: readonly (string | null | undefined)[];
	}
): ZoneWakers | null {
	const { hcloudToken, wakerToken } = config;
	if (!(config.provisionerDriver === "alchemy" && hcloudToken && wakerToken)) {
		return null;
	}
	const redactor = new Redactor(deps.secrets);
	return new ZoneWakers({
		deploy: alchemyZoneWakerDeploy({
			apiUrl: config.publicApiUrl,
			hcloudToken,
			hostKeys: config.infraHostKeys,
			redact: (text) => redactor.redact(text),
			repoRoot: config.repoRoot,
			sshKeys: config.sshKeys,
			token: wakerToken,
		}),
		hasLiveWaker: async (location) =>
			(await wakerCandidates(config, location)).length > 0,
		onFailed: (info) => {
			deps
				.emailOperators(
					`Waker deploy failed in ${info.zone}`,
					`The control plane could not deploy the waker of ${info.zone} (${info.location}), attempt ${info.attempts}: ${info.error}

Servers there sleep without wake-on-connect until a waker is up. The next try is at ${info.retryAt.toISOString()}; an operator can also deploy it with PLATFORM_WAKER_LOCATIONS=${info.zone} on the CustomerBase stack.`
				)
				.catch(() => undefined);
		},
		store: mongoZoneWakerStore,
	});
}
