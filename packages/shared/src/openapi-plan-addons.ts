import { CreateServerResponseSchema } from "./api";
import { type ApiRoute, route, SERVER_PATH as S } from "./openapi-route";
import {
	CreateExtraServerInputSchema,
	PlanAddonsApplyInputSchema,
	PlanAddonsApplyResultSchema,
	PlanAddonsDtoSchema,
	PlanAddonsInputSchema,
	PlanAddonsQuoteSchema,
} from "./plan-addons";

/**
 * Plan add-ons: extra memory and extra servers on a server's plan
 * (`@alchemy/shared/plan-addons`). Gated by the `plan-addons` release
 * (`./release`): until released they are not mounted and not listed.
 */
export const PLAN_ADDON_ROUTES: readonly ApiRoute[] = [
	route({
		access: "owner",
		auth: "user",
		method: "GET",
		path: `${S}/plan-addons`,
		release: "plan-addons",
		response: PlanAddonsDtoSchema,
		since: "v7",
		summary:
			"The server's extra memory and extra servers, what they cost and what can be added",
		tag: "Servers",
	}),
	route({
		access: "owner",
		auth: "user",
		body: PlanAddonsInputSchema,
		method: "POST",
		path: `${S}/plan-addons/quote`,
		release: "plan-addons",
		response: PlanAddonsQuoteSchema,
		since: "v7",
		summary:
			"What a change of extra memory and extra servers costs now, prorated to the end of the billing period; nothing is changed",
		tag: "Servers",
	}),
	route({
		access: "owner",
		agent: { purchase: true },
		auth: "session",
		body: PlanAddonsApplyInputSchema,
		method: "PUT",
		path: `${S}/plan-addons`,
		release: "plan-addons",
		response: PlanAddonsApplyResultSchema,
		since: "v7",
		summary:
			"Set the extra memory and the number of extra servers; the owner confirms the quoted amount (a checkout URL is returned for the first unit)",
		tag: "Servers",
	}),
	route({
		access: "owner",
		agent: { purchase: true },
		auth: "session",
		body: CreateExtraServerInputSchema,
		method: "POST",
		path: `${S}/plan-addons/servers`,
		release: "plan-addons",
		response: CreateServerResponseSchema,
		since: "v7",
		successStatus: 201,
		summary:
			"Create one of the extra servers the server has paid for, on the same plan and location",
		tag: "Servers",
	}),
];
