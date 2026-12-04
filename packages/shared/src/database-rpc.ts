import { z } from "zod";

import {
	DATABASE_ENGINES,
	DATABASE_NAME_MAX_CHARS,
	DatabaseEngineSchema,
	DatabasePasswordSchema,
} from "./databases";

/** Databases add-on: parameters and results of the agent RPCs (feature "databases"). */

const EngineNameParams = z.object({
	engine: DatabaseEngineSchema,
	name: z.string().min(1).max(DATABASE_NAME_MAX_CHARS),
});

export const DatabaseCreateParamsSchema = EngineNameParams.extend({
	/** Memory limit of the engine container when it must be started. */
	memoryMb: z.number().int().min(64).max(65_536),
	password: DatabasePasswordSchema,
	user: z.string().min(1).max(DATABASE_NAME_MAX_CHARS),
});
export const DatabaseCreateResultSchema = z.object({
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const DatabaseSetPasswordParamsSchema = EngineNameParams.extend({
	password: DatabasePasswordSchema,
});
export const DatabaseSetPasswordResultSchema = z.object({
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const DatabaseDeleteParamsSchema = EngineNameParams;
export const DatabaseDeleteResultSchema = z.object({
	/** The last database of the engine went: its container and data are gone. */
	engineRemoved: z.boolean(),
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const DatabaseLoadDumpParamsSchema = EngineNameParams;
export const DatabaseLoadDumpResultSchema = z.object({
	ok: z.literal(true),
	simulated: z.boolean(),
});

export const AgentDatabaseSchema = z.object({
	createdAt: z.number(),
	/** When the dump on the data disk was taken (ms), or null. */
	dumpAt: z.number().nullable(),
	name: z.string().max(64),
	user: z.string().max(64),
});
export type AgentDatabase = z.infer<typeof AgentDatabaseSchema>;

export const DatabaseListResultSchema = z.object({
	engines: z
		.array(
			z.object({
				databases: z.array(AgentDatabaseSchema).max(100),
				engine: DatabaseEngineSchema,
			})
		)
		.max(DATABASE_ENGINES.length),
	simulated: z.boolean(),
});
export type DatabaseListResult = z.infer<typeof DatabaseListResultSchema>;
