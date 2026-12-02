/**
 * `docker pull` of the game image: progress from the layer lines, and
 * bounded retries while Docker Hub answers 429 (v5 H2). Used by ./docker.ts.
 */
import { AgentError } from "../errors";
import { createLogger } from "../log";
import { readLines } from "../util";
import type { ProgressSink } from "./types";

const log = createLogger("runtime:docker");

const LAYER_LINE = /^([a-f0-9]{12,64}): (.+)$/;

/** Tracks layer states in `docker pull` output to compute a 0..1 progress. */
export class PullProgress {
	private readonly layers = new Map<string, number>();

	/** Feed a line; returns the overall progress if the line was a layer update. */
	update(line: string): number | null {
		const match = LAYER_LINE.exec(line.trim());
		if (!(match?.[1] && match[2])) {
			return null;
		}
		const status = match[2].toLowerCase();
		let value = this.layers.get(match[1]) ?? 0;
		if (
			status.startsWith("pull complete") ||
			status.startsWith("already exists")
		) {
			value = 1;
		} else if (status.startsWith("extracting")) {
			value = Math.max(value, 0.75);
		} else if (
			status.startsWith("download complete") ||
			status.startsWith("verifying")
		) {
			value = Math.max(value, 0.6);
		} else if (status.startsWith("downloading")) {
			value = Math.max(value, 0.2);
		}
		this.layers.set(match[1], value);
		let sum = 0;
		for (const v of this.layers.values()) {
			sum += v;
		}
		return this.layers.size === 0 ? 0 : sum / this.layers.size;
	}
}

/**
 * Backoff of `docker pull` retries after a Docker Hub 429 (v5 H2): bounded,
 * so an install fails within about three minutes instead of hanging.
 */
export const PULL_RATE_LIMIT_RETRY_DELAYS_MS = [
	15_000, 45_000, 120_000,
] as const;

/** Docker Hub's pull rate limit answer ("toomanyrequests", HTTP 429). */
const PULL_RATE_LIMIT_PATTERN =
	/toomanyrequests|429 too many requests|pull rate limit/i;

/** Whether `docker pull` stderr is Docker Hub's rate limit (HTTP 429). */
export function isPullRateLimited(stderr: string): boolean {
	return PULL_RATE_LIMIT_PATTERN.test(stderr);
}

export interface PullOutcome {
	attempts: number;
	code: number;
	errors: string;
	rateLimited: boolean;
}

/** Sleep `ms`, resolving early when `signal` aborts. */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
	if (signal.aborted) {
		return Promise.resolve();
	}
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(timer);
			signal.removeEventListener("abort", done);
			resolve();
		};
		const timer = setTimeout(done, ms);
		signal.addEventListener("abort", done, { once: true });
	});
}

/** One `docker pull` with progress; returns its exit code and stderr. */
async function pullOnce(
	docker: string,
	image: string,
	onProgress: ProgressSink,
	signal: AbortSignal
): Promise<{ code: number; errors: string }> {
	const proc = Bun.spawn([docker, "pull", image], {
		stderr: "pipe",
		stdin: "ignore",
		stdout: "pipe",
	});
	const onAbort = () => proc.kill("SIGKILL");
	signal.addEventListener("abort", onAbort, { once: true });
	const progress = new PullProgress();
	let lastEmit = 0;
	let lastValue = 0;
	const errors: string[] = [];
	const handle = (line: string) => {
		const value = progress.update(line);
		if (value === null) {
			if (line.trim()) {
				onProgress(line.trim(), lastValue);
			}
			return;
		}
		lastValue = value;
		const now = Date.now();
		if (now - lastEmit > 500 || value === 1) {
			lastEmit = now;
			onProgress(line.trim(), Math.min(0.99, value));
		}
	};
	try {
		await Promise.all([
			readLines(proc.stdout, handle),
			readLines(proc.stderr, (line) => {
				errors.push(line);
				handle(line);
			}),
		]);
		const code = await proc.exited;
		return { code, errors: errors.join("\n") };
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
}

/**
 * `docker pull`, retried with backoff while Docker Hub answers 429 (v5
 * H2), one retry per entry of `retryDelaysMs`. Logs the pull duration and
 * every rate-limited attempt.
 */
export async function pullImage(
	docker: string,
	image: string,
	onProgress: ProgressSink,
	signal: AbortSignal,
	retryDelaysMs: readonly number[]
): Promise<PullOutcome> {
	const startedAt = performance.now();
	let attempts = 0;
	let rateLimitedAttempts = 0;
	for (;;) {
		attempts += 1;
		const result = await pullOnce(docker, image, onProgress, signal);
		if (signal.aborted) {
			throw new AgentError("busy", "Install cancelled");
		}
		const rateLimited = result.code !== 0 && isPullRateLimited(result.errors);
		if (rateLimited) {
			rateLimitedAttempts += 1;
			log.warn("docker pull rate limited (429)", {
				attempt: attempts,
				image,
			});
		}
		const delayMs = rateLimited ? retryDelaysMs[attempts - 1] : undefined;
		if (delayMs === undefined) {
			const durationMs = Math.round(performance.now() - startedAt);
			const fields = {
				attempts,
				code: result.code,
				durationMs,
				image,
				rateLimitedAttempts,
			};
			if (result.code === 0) {
				log.info("image pulled", fields);
			} else {
				log.warn("image pull failed", fields);
			}
			return {
				attempts,
				code: result.code,
				errors: result.errors,
				rateLimited,
			};
		}
		onProgress(
			`Docker Hub rate limit reached; retrying in ${Math.ceil(delayMs / 1000)}s (attempt ${attempts + 1}/${retryDelaysMs.length + 1})`,
			0
		);
		await abortableSleep(delayMs, signal);
		if (signal.aborted) {
			throw new AgentError("busy", "Install cancelled");
		}
	}
}
