import type { GameServer, PlanId, Stats } from "./types";

/**
 * Autoscaling of one server's plan: move it up the plan ladder when it has
 * been under load for a while, and back down when it has been quiet.
 *
 * A plan change replaces the machine, so the game restarts. By default a
 * change waits until nobody is online. {@link decideScale} is the pure
 * decision; {@link Autoscaler} samples a server and applies it.
 */
export interface AutoscalePolicy {
	/**
	 * `"empty"` (default) applies a change only while no player is online.
	 * `"always"` applies it at once and restarts the game under the players.
	 * Games that report no player count never count as empty.
	 */
	applyWhen?: "always" | "empty";
	/** Minimum time between two plan changes. Default 30 minutes. */
	cooldownMs?: number;
	/** How long the load must stay low before moving down. Default 60 minutes. */
	downAfterMs?: number;
	/**
	 * Load of a sample, from 0 to 1. Default: the larger of memory use and
	 * player slots in use.
	 */
	load?: (stats: Stats) => number;
	/** Plans the server may use, smallest first, for example `["spark", "ember", "blaze"]`. */
	plans: readonly PlanId[];
	/** Move down when the load stays at or below this. Default 0.35. */
	scaleDownAt?: number;
	/** Move up when the load stays at or above this. Default 0.85. */
	scaleUpAt?: number;
	/** How long the load must stay high before moving up. Default 10 minutes. */
	upAfterMs?: number;
}

export interface LoadSample {
	/** When the sample was taken (milliseconds since the epoch). */
	at: number;
	/** 0 to 1. */
	load: number;
	/** Players online, or null when the game does not report it. */
	playersOnline: number | null;
}

export type ScaleDecision =
	/** Nothing to do. */
	| { action: "none"; reason: string }
	/** A change is due but is held back (players online, cooldown). */
	| { action: "wait"; reason: string; target: PlanId }
	/** Change the plan now. */
	| { action: "down" | "up"; reason: string; target: PlanId };

export const AUTOSCALE_DEFAULTS = {
	applyWhen: "empty",
	cooldownMs: 30 * 60_000,
	downAfterMs: 60 * 60_000,
	scaleDownAt: 0.35,
	scaleUpAt: 0.85,
	upAfterMs: 10 * 60_000,
} as const;

/** Memory in use, or player slots in use, whichever is higher. */
export function defaultLoad(stats: Stats): number {
	const memory =
		stats.memoryLimitBytes > 0 ? stats.memoryBytes / stats.memoryLimitBytes : 0;
	const players =
		stats.players && stats.players.max > 0
			? stats.players.online / stats.players.max
			: 0;
	return Math.min(1, Math.max(memory, players));
}

/** How long the newest samples have all satisfied `test`, in milliseconds. */
function trailingRunMs(
	samples: readonly LoadSample[],
	now: number,
	test: (sample: LoadSample) => boolean
): number {
	let start: number | null = null;
	for (let i = samples.length - 1; i >= 0; i -= 1) {
		const sample = samples[i];
		if (!(sample && test(sample))) {
			break;
		}
		start = sample.at;
	}
	return start === null ? 0 : now - start;
}

/**
 * Decide whether to change the plan. Pure: the same input always gives the
 * same decision, so a policy can be tested without a server.
 */
export function decideScale(input: {
	currentPlan: PlanId;
	/** When this autoscaler last changed the plan, if it did. */
	lastChangeAt?: number | null;
	now: number;
	policy: AutoscalePolicy;
	/** Oldest first. */
	samples: readonly LoadSample[];
}): ScaleDecision {
	const policy = { ...AUTOSCALE_DEFAULTS, ...input.policy };
	const { now, samples } = input;
	const index = policy.plans.indexOf(input.currentPlan);
	if (index === -1) {
		return {
			action: "none",
			reason: `plan ${input.currentPlan} is not in the policy's plans`,
		};
	}
	const latest = samples.at(-1);
	if (!latest) {
		return { action: "none", reason: "no samples yet" };
	}
	const highFor = trailingRunMs(
		samples,
		now,
		(sample) => sample.load >= policy.scaleUpAt
	);
	const lowFor = trailingRunMs(
		samples,
		now,
		(sample) => sample.load <= policy.scaleDownAt
	);
	let action: "down" | "up";
	let target: PlanId | undefined;
	let reason: string;
	if (highFor >= policy.upAfterMs) {
		action = "up";
		target = policy.plans[index + 1];
		reason = `load at or above ${policy.scaleUpAt} for ${Math.round(highFor / 60_000)} min`;
	} else if (lowFor >= policy.downAfterMs) {
		action = "down";
		target = policy.plans[index - 1];
		reason = `load at or below ${policy.scaleDownAt} for ${Math.round(lowFor / 60_000)} min`;
	} else {
		return { action: "none", reason: "load is within the thresholds" };
	}
	if (!target) {
		return {
			action: "none",
			reason: `${reason}, but ${input.currentPlan} is already the ${action === "up" ? "largest" : "smallest"} plan`,
		};
	}
	if (
		typeof input.lastChangeAt === "number" &&
		now - input.lastChangeAt < policy.cooldownMs
	) {
		return { action: "wait", reason: `${reason}; cooling down`, target };
	}
	if (policy.applyWhen === "empty" && latest.playersOnline !== 0) {
		return {
			action: "wait",
			reason:
				latest.playersOnline === null
					? `${reason}; the game reports no player count`
					: `${reason}; ${latest.playersOnline} players online`,
			target,
		};
	}
	return { action, reason, target };
}

/** The part of the client an {@link Autoscaler} uses. */
export interface AutoscaleClient {
	servers: {
		changePlan: (id: string, planId: PlanId) => Promise<unknown>;
		get: (id: string) => Promise<GameServer>;
		stats: (id: string) => Promise<{ stats: Stats | null }>;
	};
}

export interface AutoscalerOptions {
	/** Decide and report, but never change the plan. */
	dryRun?: boolean;
	/** Time between samples in {@link Autoscaler.run}. Default 60 seconds. */
	intervalMs?: number;
	/** Clock (tests). */
	now?: () => number;
	/** Called after every sample with the decision that was taken. */
	onDecision?: (decision: ScaleDecision, server: GameServer) => void;
	/** Called when a sample or a plan change fails. The loop continues. */
	onError?: (error: unknown) => void;
}

const SAMPLE_INTERVAL_MS = 60_000;

/**
 * Samples one server and applies an {@link AutoscalePolicy} to it.
 *
 * ```ts
 * const scaler = new Autoscaler(client, serverId, {
 *   plans: ["spark", "ember", "blaze"],
 * });
 * await scaler.run(AbortSignal.timeout(24 * 60 * 60_000));
 * ```
 *
 * The key needs `console.read` to read stats and must be an owner key with
 * `billing` to change the plan.
 */
export class Autoscaler {
	readonly #client: AutoscaleClient;
	#lastChangeAt: number | null = null;
	readonly #options: AutoscalerOptions;
	readonly #policy: AutoscalePolicy;
	#samples: LoadSample[] = [];
	readonly #serverId: string;

	constructor(
		client: AutoscaleClient,
		serverId: string,
		policy: AutoscalePolicy,
		options: AutoscalerOptions = {}
	) {
		if (policy.plans.length < 2) {
			throw new RangeError("An autoscale policy needs at least two plans");
		}
		this.#client = client;
		this.#serverId = serverId;
		this.#policy = policy;
		this.#options = options;
	}

	/** Take one sample, decide, and apply the decision. */
	async tick(): Promise<ScaleDecision> {
		const now = (this.#options.now ?? Date.now)();
		const server = await this.#client.servers.get(this.#serverId);
		const decision = await this.#decide(server, now);
		if (
			(decision.action === "up" || decision.action === "down") &&
			!this.#options.dryRun
		) {
			// Counted before the call, so a refused change also cools down.
			this.#lastChangeAt = now;
			this.#samples = [];
			await this.#client.servers.changePlan(this.#serverId, decision.target);
		}
		this.#options.onDecision?.(decision, server);
		return decision;
	}

	/** Sample every `intervalMs` until `signal` aborts. */
	async run(signal?: AbortSignal): Promise<void> {
		const interval = this.#options.intervalMs ?? SAMPLE_INTERVAL_MS;
		while (!signal?.aborted) {
			try {
				await this.tick();
			} catch (error) {
				this.#options.onError?.(error);
			}
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, interval);
				signal?.addEventListener(
					"abort",
					() => {
						clearTimeout(timer);
						resolve();
					},
					{ once: true }
				);
			});
		}
	}

	async #decide(server: GameServer, now: number): Promise<ScaleDecision> {
		if (server.status !== "active") {
			// Asleep or changing: time spent that way is not "low load".
			this.#samples = [];
			return { action: "none", reason: `server is ${server.status}` };
		}
		if (server.pendingPlanId) {
			this.#samples = [];
			return {
				action: "none",
				reason: `a change to ${server.pendingPlanId} is in progress`,
			};
		}
		const { stats } = await this.#client.servers.stats(this.#serverId);
		if (!stats) {
			return { action: "none", reason: "no stats yet" };
		}
		const load = (this.#policy.load ?? defaultLoad)(stats);
		this.#samples.push({
			at: now,
			load,
			playersOnline: stats.players?.online ?? null,
		});
		const policy = { ...AUTOSCALE_DEFAULTS, ...this.#policy };
		const keepFrom = now - Math.max(policy.upAfterMs, policy.downAfterMs) * 2;
		this.#samples = this.#samples.filter((sample) => sample.at >= keepFrom);
		return decideScale({
			currentPlan: server.planId,
			lastChangeAt: this.#lastChangeAt,
			now,
			policy: this.#policy,
			samples: this.#samples,
		});
	}
}
