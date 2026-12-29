import type {
	PlanStorageApplyInput,
	PlanStorageApplyResult,
	PlanStorageDto,
	PlanStorageInput,
	PlanStorageQuote,
} from "@alchemy/shared/plan-storage";

import { request } from "@/lib/api-request";

/** Extra storage of a server on a monthly plan [owner]. */
export const planStorageApi = {
	apply: (id: string, input: PlanStorageApplyInput) =>
		request<PlanStorageApplyResult>(
			"PUT",
			`/servers/${id}/plan-storage`,
			input
		),
	get: (id: string) =>
		request<PlanStorageDto>("GET", `/servers/${id}/plan-storage`),
	/** What a change costs; nothing is changed. */
	quote: (id: string, input: PlanStorageInput) =>
		request<PlanStorageQuote>(
			"POST",
			`/servers/${id}/plan-storage/quote`,
			input
		),
};
