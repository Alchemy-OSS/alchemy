import type { GameServerDto } from "@alchemy/shared/api";
import type {
	CreateExtraServerInput,
	PlanAddonsApplyInput,
	PlanAddonsApplyResult,
	PlanAddonsDto,
	PlanAddonsInput,
	PlanAddonsQuote,
} from "@alchemy/shared/plan-addons";

import { request } from "@/lib/api-request";

/** Plan add-ons of a server: extra memory and extra servers [owner]. */
export const planAddonsApi = {
	apply: (id: string, input: PlanAddonsApplyInput) =>
		request<PlanAddonsApplyResult>("PUT", `/servers/${id}/plan-addons`, input),
	/** One of the extra servers already paid for. */
	createServer: (id: string, input: CreateExtraServerInput) =>
		request<{ checkoutUrl: string | null; server: GameServerDto }>(
			"POST",
			`/servers/${id}/plan-addons/servers`,
			input
		),
	get: (id: string) =>
		request<PlanAddonsDto>("GET", `/servers/${id}/plan-addons`),
	/** What a change costs; nothing is changed. */
	quote: (id: string, input: PlanAddonsInput) =>
		request<PlanAddonsQuote>("POST", `/servers/${id}/plan-addons/quote`, input),
};
