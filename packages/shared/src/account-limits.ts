import { z } from "zod";

/**
 * The server limit of one account (#108), for operators:
 *
 *   GET    /api/admin/accounts/{userId}/server-limit -> AccountServerLimitDto
 *   PUT    /api/admin/accounts/{userId}/server-limit SetAccountServerLimitInput
 *   DELETE /api/admin/accounts/{userId}/server-limit back to the default
 *
 * Every account may hold `MAX_SERVERS_PER_USER` servers; an operator can
 * raise that for one account. Operator sessions only: no API key and not the
 * platform token. Every change goes to the operator's activity log.
 */

export const ACCOUNT_SERVER_LIMIT_MAX = 1000;
export const ACCOUNT_SERVER_LIMIT_REASON_MAX = 500;

export const AccountServerLimitDtoSchema = z.object({
	/** The limit of every account without its own (`MAX_SERVERS_PER_USER`). */
	defaultMaxServers: z.number().int(),
	/** What applies to the account now. */
	maxServers: z.number().int(),
	/** The limit an operator set, or null. */
	raised: z
		.object({
			maxServers: z.number().int(),
			reason: z.string(),
			updatedAt: z.string(),
			updatedBy: z.string(),
		})
		.nullable(),
	/** Servers the account owns now. */
	servers: z.number().int(),
	userId: z.string(),
});
export type AccountServerLimitDto = z.infer<typeof AccountServerLimitDtoSchema>;

export const SetAccountServerLimitInputSchema = z.object({
	maxServers: z.number().int().min(1).max(ACCOUNT_SERVER_LIMIT_MAX),
	/** Why the limit changes, for the audit log. */
	reason: z.string().trim().min(1).max(ACCOUNT_SERVER_LIMIT_REASON_MAX),
});
export type SetAccountServerLimitInput = z.infer<
	typeof SetAccountServerLimitInputSchema
>;
