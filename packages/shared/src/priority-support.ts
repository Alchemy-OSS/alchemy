import { z } from "zod";

/**
 * Priority support (`priority-support`, an account add-on of the add-ons
 * wave). While it is paid, the account carries a "Priority" mark:
 *
 * - operators see it next to the owner in the admin server list and in the
 *   list of priority accounts (`GET /api/admin/priority-support`);
 * - the support e-mail the panel opens for the account starts its subject
 *   with {@link PRIORITY_SUBJECT_PREFIX}.
 *
 * Nothing else changes: no response time is promised (the owner sets one
 * later), so the copy says only {@link PRIORITY_SUPPORT_PROMISE}.
 *
 *   GET    /api/account/addons/priority-support                   -> PrioritySupportDto
 *   PUT    /api/account/addons/priority-support  EnablePrioritySupportInput -> PrioritySupportDto
 *   DELETE /api/account/addons/priority-support                   -> PrioritySupportDto
 *   GET    /api/admin/priority-support                            -> PriorityAccountsResponse (operator)
 */

/** Fixed catalog id (billing filters on it): never rename. */
export const PRIORITY_SUPPORT_ADDON_ID = "priority-support" as const;

/** The mark operators see next to the account. */
export const PRIORITY_MARK = "Priority";

/** Start of the subject of a support e-mail sent from a marked account. */
export const PRIORITY_SUBJECT_PREFIX = `[${PRIORITY_MARK}]`;

/** Everything the add-on promises, word for word (no response time). */
export const PRIORITY_SUPPORT_PROMISE =
	"Your requests are marked priority and answered first.";

/**
 * Fields of the answers that carry a secret (add-ons wave, decision 7).
 * Priority support creates no secret.
 */
export const SECRET_FIELDS: readonly string[] = [];

/** How the add-on is paid: with the plan or from the account's credits. */
export const PrioritySupportPayWithSchema = z.enum(["plan", "credits"]);
export type PrioritySupportPayWith = z.infer<
	typeof PrioritySupportPayWithSchema
>;

export const EnablePrioritySupportInputSchema = z.object({
	payWith: PrioritySupportPayWithSchema,
});
export type EnablePrioritySupportInput = z.infer<
	typeof EnablePrioritySupportInputSchema
>;

export const PrioritySupportDtoSchema = z.object({
	/**
	 * Requests carry the mark now: switched on and paid. Stays true after a
	 * stop until the month already paid with credits ends.
	 */
	marked: z.boolean(),
	/** The platform sells it now (the catalog entry is available). */
	offered: z.boolean(),
	/** Switched on by the owner (it renews each month). */
	on: z.boolean(),
	/**
	 * End of the period paid with credits (ISO); null when paid with the
	 * plan or never paid with credits.
	 */
	paidUntil: z.string().nullable(),
	/** How it is (or was last) paid; null when never switched on. */
	payWith: PrioritySupportPayWithSchema.nullable(),
});
export type PrioritySupportDto = z.infer<typeof PrioritySupportDtoSchema>;

export const PriorityAccountDtoSchema = z.object({
	email: z.string().nullable(),
	name: z.string().nullable(),
	/** End of the period paid with credits (ISO); null when paid with the plan. */
	paidUntil: z.string().nullable(),
	payWith: PrioritySupportPayWithSchema,
	/** When it was switched on (ISO). */
	since: z.string(),
	userId: z.string(),
});
export type PriorityAccountDto = z.infer<typeof PriorityAccountDtoSchema>;

export const PriorityAccountsResponseSchema = z.object({
	accounts: z.array(PriorityAccountDtoSchema),
});
export type PriorityAccountsResponse = z.infer<
	typeof PriorityAccountsResponseSchema
>;

/** The stored state the mark is read from. */
export interface PriorityMarkState {
	/** End of the paid credits period; null when paid with the plan. */
	paidUntil: Date | null;
	status: "off" | "on";
}

/**
 * Whether an account carries the mark at `now`: switched on, and (when
 * paid with credits) inside the paid period. A renewal that finds too few
 * credits does not move `paidUntil`, so the mark ends with the last paid
 * period; a stop keeps it until the month already paid ends.
 */
export function isPriorityMarked(
	state: PriorityMarkState | null | undefined,
	now: Date
): boolean {
	if (!state) {
		return false;
	}
	if (state.paidUntil !== null) {
		return now.getTime() < state.paidUntil.getTime();
	}
	return state.status === "on";
}

/** A support e-mail subject, with the priority prefix for a marked account. */
export function prioritySupportSubject(
	subject: string,
	marked: boolean
): string {
	return marked ? `${PRIORITY_SUBJECT_PREFIX} ${subject}` : subject;
}
