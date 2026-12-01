import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";

import { createLogger, errorMessage } from "../lib/logger";

const log = createLogger("scheduler.platform-job");

/**
 * A platform chore every API instance runs on a timer, with the leased
 * part done by one instance at a time (a `platform_locks` lease):
 *
 * - `refresh` runs on every instance at every check (cheap reads, such as
 *   loading what the lease holder last decided);
 * - `due` / `run` run under the lease: at the first check of the process
 *   (startup) and whenever `due` says the work is due;
 * - `followUp` runs under the lease at every check (retries, deadlines).
 *
 * A failing step is logged and retried at the next check; it never stops
 * the timer.
 */
export interface PlatformJobSpec {
	/** Whether the full run is due at `now` (the startup run is always due). */
	due: (now: Date) => Promise<boolean>;
	followUp?: (now: Date) => Promise<void>;
	/** `platform_locks` id. */
	lockName: string;
	refresh?: (now: Date) => Promise<void>;
	run: (now: Date) => Promise<void>;
}

/** The lease outlives a check by this factor (a holder that dies frees it). */
const LEASE_CHECKS = 3;

/** The lease calls, injectable for tests. */
export interface PlatformLease {
	acquire: (
		name: string,
		holder: string,
		leaseMs: number,
		now: Date
	) => Promise<boolean>;
	release: (name: string, holder: string) => Promise<void>;
}

const mongoLease: PlatformLease = {
	acquire: acquirePlatformLock,
	release: releasePlatformLock,
};

export class PlatformJob {
	readonly holder = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
	readonly intervalMs: number;
	lastTickAt: Date | null = null;
	private readonly spec: PlatformJobSpec;
	private readonly lease: PlatformLease;
	private timer: ReturnType<typeof setInterval> | null = null;
	private running = false;
	private ranOnce = false;

	constructor(
		spec: PlatformJobSpec,
		intervalMs: number,
		lease: PlatformLease = mongoLease
	) {
		this.spec = spec;
		this.intervalMs = intervalMs;
		this.lease = lease;
	}

	/** First check now (the startup run), then every `intervalMs`. */
	start(): void {
		if (this.timer) {
			return;
		}
		const check = () => {
			this.tick().catch((error) =>
				log.error("platform job check failed", {
					error: errorMessage(error),
					lock: this.spec.lockName,
				})
			);
		};
		this.timer = setInterval(check, this.intervalMs);
		this.timer.unref?.();
		check();
	}

	async stop(): Promise<void> {
		if (this.timer) {
			clearInterval(this.timer);
			this.timer = null;
		}
		await this.lease
			.release(this.spec.lockName, this.holder)
			.catch(() => undefined);
	}

	/**
	 * One check. Returns whether the full run ran (false: not due, another
	 * instance holds the lease, or a check is already running).
	 */
	async tick(now = new Date()): Promise<boolean> {
		if (this.running) {
			return false;
		}
		this.running = true;
		try {
			return await this.check(now);
		} finally {
			this.lastTickAt = now;
			this.running = false;
		}
	}

	/**
	 * Run `run` now under the lease (an operator request). Resolves false
	 * when a check is running here or another instance holds the lease;
	 * errors reach the caller.
	 */
	async runNow(
		run: (now: Date) => Promise<void>,
		now = new Date()
	): Promise<boolean> {
		if (this.running) {
			return false;
		}
		this.running = true;
		try {
			const leased = await this.lease.acquire(
				this.spec.lockName,
				this.holder,
				this.intervalMs * LEASE_CHECKS,
				now
			);
			if (!leased) {
				return false;
			}
			await run(now);
			return true;
		} finally {
			this.running = false;
		}
	}

	private async step(name: string, run: () => Promise<void>): Promise<boolean> {
		try {
			await run();
			return true;
		} catch (error) {
			log.error(`platform job ${name} failed`, {
				error: errorMessage(error),
				lock: this.spec.lockName,
			});
			return false;
		}
	}

	private async check(now: Date): Promise<boolean> {
		const { spec } = this;
		if (spec.refresh) {
			await this.step(
				"refresh",
				() => spec.refresh?.(now) ?? Promise.resolve()
			);
		}
		const leased = await this.lease.acquire(
			spec.lockName,
			this.holder,
			this.intervalMs * LEASE_CHECKS,
			now
		);
		if (!leased) {
			return false;
		}
		const startup = !this.ranOnce;
		let ran = false;
		if (startup || (await spec.due(now))) {
			ran = await this.step("run", () => spec.run(now));
			this.ranOnce = this.ranOnce || ran;
		}
		if (spec.followUp) {
			await this.step(
				"follow-up",
				() => spec.followUp?.(now) ?? Promise.resolve()
			);
		}
		return ran;
	}
}
