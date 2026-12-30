import { z } from "zod";

import type { LongTask } from "./long-tasks";

/** Schemas of `GET /api/servers/:id/tasks` (see `./long-tasks`). */

export const LongTasksQuerySchema = z.object({
	/** Adds the answer of this task, for the person who started it. */
	task: z
		.string()
		.regex(/^[0-9a-f]{24}$/)
		.optional(),
});

export const LongTaskDtoSchema = z.object({
	answer: z.object({ body: z.string(), status: z.number().int() }).optional(),
	error: z.string().nullable(),
	finishedAt: z.string().nullable(),
	id: z.string(),
	startedAt: z.string(),
	status: z.enum(["done", "failed", "running"]),
	title: z.string(),
}) satisfies z.ZodType<LongTask>;

export const LongTasksResponseSchema = z.object({
	tasks: z.array(LongTaskDtoSchema),
});
export type LongTasksResponse = z.infer<typeof LongTasksResponseSchema>;
