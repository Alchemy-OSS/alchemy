import { z } from "zod";

/** Health endpoints of the API (v3 H12): `/health/live` and `/health/ready`. */

/** GET /health/live. */
export const HealthLiveDtoSchema = z.object({ ok: z.literal(true) });
export type HealthLiveDto = z.infer<typeof HealthLiveDtoSchema>;

const LoopHealthSchema = z.object({
	/** ISO time of the loop's last completed tick; null before the first. */
	lastTickAt: z.string().nullable(),
});

/**
 * GET /health/ready. `ok` is false (HTTP 503) when Mongo is unreachable or
 * any loop's last tick is older than 3x its interval, or while draining.
 */
export const HealthReadyDtoSchema = z.object({
	agents: z.object({
		connected: z.number().int().min(0),
		unreachable: z.number().int().min(0),
	}),
	/** Servers whose agent build is older than the current bundle (F4); absent until F4 ships. */
	agentsOutdated: z.number().int().min(0).optional(),
	/** SIGTERM received: the provisioner stopped claiming and waits for running jobs. */
	draining: z.boolean(),
	mongo: z.object({
		latencyMs: z.number().nullable(),
		ok: z.boolean(),
	}),
	ok: z.boolean(),
	provisioner: LoopHealthSchema.extend({
		/** Age of the oldest queued job in seconds; null when none is queued. */
		oldestQueuedAgeSec: z.number().nullable(),
		queued: z.number().int().min(0),
		running: z.number().int().min(0),
	}),
	scheduler: LoopHealthSchema,
	/** Alchemy state backend and its last backup (H13); `lastBackupAt` null when unknown. */
	state: z.object({
		kind: z.string(),
		lastBackupAt: z.string().nullable(),
	}),
	usage: z.object({
		/** Usage records not reported to Polar for over an hour. */
		pendingOlderThan1h: z.number().int().min(0),
	}),
	/** Seconds since each location's waker last polled. */
	wakers: z.record(z.string(), z.number()),
});
export type HealthReadyDto = z.infer<typeof HealthReadyDtoSchema>;
