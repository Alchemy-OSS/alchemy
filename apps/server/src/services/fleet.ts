import { randomInt } from "node:crypto";

import {
	FleetRollout,
	type FleetRolloutLean,
	type RolloutBatchFields,
} from "@alchemy/db/models/fleet-rollout.model";
import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ServerStatus } from "@alchemy/shared/api";
import {
	type FleetRedeployInput,
	FleetRedeployInputSchema,
	type FleetResponse,
	type FleetRolloutDto,
	JOB_PRIORITY,
	planRolloutBatches,
} from "@alchemy/shared/fleet";
import type { QueryFilter, Types } from "mongoose";

import type { AppConfig } from "../config";
import { conflict, notFound } from "../lib/errors";
import { createLogger, errorMessage } from "../lib/logger";
import { assertStartsAllowed } from "../lib/starts-paused";
import type { JobQueue } from "../provisioner/queue";
import { isOutdated, type ServerLean, toRolloutDto } from "./fleet-dto";
import { fleetOverview } from "./fleet-overview";
import { settleBatch } from "./fleet-settle";

const log = createLogger("fleet");

const ROLLOUT_TICK_MS = 30_000;
const OBJECT_ID = /^[a-f\d]{24}$/i;
const ROLLOUT_LEASE_MS = 2 * 60_000;
/** Only running servers are redeployed (hibernated ones get the new agent on wake). */
const REDEPLOYABLE: ServerStatus[] = ["active", "installing"];

/** Fisher-Yates with a CSPRNG (rollout order must not be predictable by tenants). */
export function shuffle<T>(items: readonly T[]): T[] {
	const out = [...items];
	for (let index = out.length - 1; index > 0; index -= 1) {
		const other = randomInt(index + 1);
		[out[index], out[other]] = [out[other] as T, out[index] as T];
	}
	return out;
}

/**
 * Fleet visibility and staged redeploys (v4 F4, operators only): agent
 * builds and egress health per server, and rollouts that redeploy running
 * servers in canary + batches, halting on too many failures.
 */
export class FleetService {
	private readonly config: Pick<
		AppConfig,
		"agentBuildId" | "provisionerGlobalConcurrency"
	>;
	private readonly queue: JobQueue;
	private timer: ReturnType<typeof setInterval> | null = null;
	private ticking = false;
	readonly instanceId =
		`fleet:${process.pid}:${Math.random().toString(36).slice(2, 8)}`;
	lastTickAt: Date | null = null;

	constructor(options: {
		config: Pick<AppConfig, "agentBuildId" | "provisionerGlobalConcurrency">;
		queue: JobQueue;
	}) {
		this.config = options.config;
		this.queue = options.queue;
	}

	get currentBuildId(): string | null {
		return this.config.agentBuildId;
	}

	overview(
		filters: { egress?: string; outdated?: boolean; q?: string } = {}
	): Promise<FleetResponse> {
		return fleetOverview(this.config, this.currentBuildId, filters);
	}

	/** Running servers a rollout would redeploy. */
	private async select(
		input: ReturnType<typeof FleetRedeployInputSchema.parse>
	) {
		const { selector } = input;
		// Never an adopted server: Alchemy runs no jobs on it.
		const filter: Record<string, unknown> = {
			adopted: null,
			desiredState: "running",
			status: { $in: REDEPLOYABLE },
		};
		if (selector.gameIds?.length) {
			filter.gameId = { $in: selector.gameIds };
		}
		if (selector.locations?.length) {
			filter.location = { $in: selector.locations };
		}
		if (selector.serverIds?.length) {
			filter._id = {
				$in: selector.serverIds.filter((id) => OBJECT_ID.test(id)),
			};
		}
		const servers = await GameServer.find(
			filter as QueryFilter<GameServerFields>
		)
			.select({ _id: 1, agent: 1 })
			.lean<Pick<ServerLean, "_id" | "agent">[]>()
			.exec();
		return servers
			.filter(
				(server) =>
					!selector.outdatedOnly || isOutdated(server, this.currentBuildId)
			)
			.map((server) => server._id.toString());
	}

	async redeploy(
		raw: FleetRedeployInput,
		createdBy: string
	): Promise<FleetRolloutDto> {
		const input = FleetRedeployInputSchema.parse(raw);
		const target = this.currentBuildId;
		if (!target) {
			throw conflict(
				"The current agent build is unknown (set AGENT_BUILD_ID)",
				"build_unknown"
			);
		}
		const batches = planRolloutBatches(shuffle(await this.select(input)), {
			batchSize: input.batchSize,
			canaryPercent: input.canaryPercent,
		});
		const now = new Date();
		const batchDocs: RolloutBatchFields[] = batches.map((serverIds, index) => ({
			failed: 0,
			index,
			runAfter: index === 0 ? now : null,
			serverIds,
			startedAt: null,
			status: "pending",
			succeeded: 0,
		}));
		if (input.dryRun) {
			return toRolloutDto({
				_id: { toString: () => "dry-run" } as Types.ObjectId,
				batches: batchDocs,
				createdAt: now,
				createdBy,
				haltedReason: null,
				input,
				lockedUntil: null,
				status: batchDocs.length > 0 ? "running" : "completed",
				targetBuildId: target,
				updatedAt: now,
			});
		}
		// Starts paused: a rollout restarts every game it redeploys (503
		// `starts_paused`); a dry run above still plans.
		assertStartsAllowed(this.queue);
		const rollout = await FleetRollout.create({
			batches: batchDocs,
			createdBy,
			input,
			status: batchDocs.length > 0 ? "running" : "completed",
			targetBuildId: target,
		});
		log.info("fleet rollout created", {
			batches: batchDocs.length,
			rolloutId: rollout._id.toString(),
			servers: batchDocs.reduce(
				(sum, batch) => sum + batch.serverIds.length,
				0
			),
		});
		await this.advance(rollout._id, now);
		return this.get(rollout._id.toString());
	}

	async get(rolloutId: string): Promise<FleetRolloutDto> {
		const rollout = await this.load(rolloutId);
		return toRolloutDto(rollout);
	}

	private async load(rolloutId: string): Promise<FleetRolloutLean> {
		const rollout = OBJECT_ID.test(rolloutId)
			? await FleetRollout.findById(rolloutId).lean<FleetRolloutLean>().exec()
			: null;
		if (!rollout) {
			throw notFound("Rollout not found");
		}
		return rollout;
	}

	async halt(rolloutId: string): Promise<FleetRolloutDto> {
		const rollout = await this.load(rolloutId);
		if (rollout.status !== "running") {
			throw conflict(`The rollout is ${rollout.status}`, "invalid_state");
		}
		await this.cancelQueuedJobs(rollout._id, "Rollout halted");
		await FleetRollout.updateOne(
			{ _id: rollout._id, status: "running" },
			{ $set: { haltedReason: "manual", status: "halted" } }
		).exec();
		return this.get(rolloutId);
	}

	async resume(rolloutId: string): Promise<FleetRolloutDto> {
		const rollout = await this.load(rolloutId);
		if (rollout.status !== "halted") {
			throw conflict(`The rollout is ${rollout.status}`, "invalid_state");
		}
		const batches = rollout.batches.map((batch) =>
			batch.status === "running" || batch.status === "failed"
				? { ...batch, startedAt: null, status: "pending" as const }
				: batch
		);
		await FleetRollout.updateOne(
			{ _id: rollout._id, status: "halted" },
			{ $set: { batches, haltedReason: null, status: "running" } }
		).exec();
		await this.advance(rollout._id, new Date());
		return this.get(rolloutId);
	}

	async cancel(rolloutId: string): Promise<FleetRolloutDto> {
		const rollout = await this.load(rolloutId);
		if (rollout.status === "completed" || rollout.status === "canceled") {
			throw conflict(`The rollout is ${rollout.status}`, "invalid_state");
		}
		await this.cancelQueuedJobs(rollout._id, "Rollout canceled");
		const batches = rollout.batches.map((batch) =>
			batch.status === "pending" || batch.status === "running"
				? { ...batch, status: "canceled" as const }
				: batch
		);
		await FleetRollout.updateOne(
			{ _id: rollout._id },
			{ $set: { batches, status: "canceled" } }
		).exec();
		return this.get(rolloutId);
	}

	private async cancelQueuedJobs(rolloutId: Types.ObjectId, reason: string) {
		await ProvisionJob.updateMany(
			{ rolloutId, status: "queued" },
			{ $set: { error: reason, finishedAt: new Date(), status: "canceled" } }
		).exec();
	}

	start(): void {
		if (this.timer) {
			return;
		}
		this.timer = setInterval(() => {
			this.tick().catch((error) =>
				log.warn("fleet tick failed", { error: errorMessage(error) })
			);
		}, ROLLOUT_TICK_MS);
		this.timer.unref?.();
	}

	stop(): void {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
	}

	/** Advance every running rollout. */
	async tick(now = new Date()): Promise<void> {
		if (this.ticking) {
			return;
		}
		this.ticking = true;
		try {
			const running = await FleetRollout.find({ status: "running" })
				.select({ _id: 1 })
				.lean()
				.exec();
			for (const rollout of running) {
				await this.advance(rollout._id, now);
			}
			this.lastTickAt = new Date();
		} finally {
			this.ticking = false;
		}
	}

	/**
	 * One step of a rollout, under its lease: settle the running batch
	 * (jobs finished and agents back on the target build), halt over the
	 * failure threshold, else start the next batch after the interval.
	 */
	async advance(rolloutId: Types.ObjectId, now = new Date()): Promise<void> {
		// The lease's expiry doubles as its token: only the holder writes the
		// step's result or releases the lease.
		const leaseUntil = new Date(now.getTime() + ROLLOUT_LEASE_MS);
		const leased = await FleetRollout.findOneAndUpdate(
			{
				_id: rolloutId,
				$or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }],
				status: "running",
			},
			{ $set: { lockedUntil: leaseUntil } },
			{ returnDocument: "after" }
		)
			.lean<FleetRolloutLean>()
			.exec();
		if (!leased) {
			return;
		}
		try {
			await this.step(leased, now, leaseUntil);
		} finally {
			await FleetRollout.updateOne(
				{ _id: rolloutId, lockedUntil: leaseUntil },
				{ $set: { lockedUntil: null } }
			).exec();
		}
	}

	/** Whether the rollout is still running (not halted / canceled meanwhile). */
	private async stillRunning(rolloutId: Types.ObjectId): Promise<boolean> {
		return (
			(await FleetRollout.exists({
				_id: rolloutId,
				status: "running",
			}).exec()) !== null
		);
	}

	private async step(
		rollout: FleetRolloutLean,
		now: Date,
		leaseUntil: Date
	): Promise<void> {
		const input = FleetRedeployInputSchema.parse(rollout.input);
		const batches = rollout.batches.map((batch) => ({ ...batch }));
		const interval = input.batchIntervalSeconds * 1000;
		const state: Pick<FleetRolloutLean, "haltedReason" | "status"> = {
			haltedReason: rollout.haltedReason,
			status: rollout.status,
		};
		const active = batches.find((batch) => batch.status === "running");
		if (active) {
			await settleBatch(rollout, active, batches, input, state, now);
		}
		if (
			state.status === "running" &&
			!batches.some((b) => b.status === "running")
		) {
			const next = batches.find((batch) => batch.status === "pending");
			if (!next) {
				state.status = "completed";
			} else if (!next.runAfter) {
				next.runAfter = new Date(now.getTime() + interval);
			} else if (next.runAfter <= now) {
				await this.startBatch(rollout, next, now);
			}
		}
		// Only while still running under this lease: a halt / cancel during
		// the step (or a lease taken over after it expired) wins.
		const written = await FleetRollout.updateOne(
			{ _id: rollout._id, lockedUntil: leaseUntil, status: "running" },
			{ $set: { batches, ...state } }
		).exec();
		if (written.matchedCount === 0 && !(await this.stillRunning(rollout._id))) {
			// Jobs this step enqueued after the operator's cancel must not run.
			await this.cancelQueuedJobs(rollout._id, "Rollout halted");
		}
	}

	private async startBatch(
		rollout: FleetRolloutLean,
		batch: RolloutBatchFields,
		now: Date
	): Promise<void> {
		if (this.queue.startsPaused) {
			// Starts paused: a rollout redeploy restarts every game of the
			// batch. The batch stays pending and starts once the switch is off.
			log.info("starts paused: rollout batch not started", {
				rolloutId: rollout._id.toString(),
				servers: batch.serverIds.length,
			});
			return;
		}
		batch.status = "running";
		batch.startedAt = now;
		for (const serverId of batch.serverIds) {
			// A halt / cancel during a large batch stops further enqueues.
			if (!(await this.stillRunning(rollout._id))) {
				return;
			}
			try {
				await this.queue.enqueue(serverId, "redeploy", {
					context: {
						reason: "fleet_rollout",
						rolloutId: rollout._id.toString(),
					},
					priority: JOB_PRIORITY.fleet,
					rolloutId: rollout._id,
					runAfter: now,
				});
			} catch (error) {
				log.warn("rollout enqueue failed", {
					error: errorMessage(error),
					serverId,
				});
			}
		}
	}
}
