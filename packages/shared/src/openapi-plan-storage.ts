import { type ApiRoute, route, SERVER_PATH as S } from "./openapi-route";
import {
	PlanStorageApplyInputSchema,
	PlanStorageApplyResultSchema,
	PlanStorageDtoSchema,
	PlanStorageInputSchema,
	PlanStorageQuoteSchema,
} from "./plan-storage";

/**
 * Extra storage on a monthly plan (`./plan-storage`, #82). Gated by the
 * `plan-storage` release (`./release`): until released the routes are not
 * mounted and not listed.
 */
export const PLAN_STORAGE_ROUTES: readonly ApiRoute[] = [
	route({
		access: "owner",
		auth: "user",
		method: "GET",
		path: `${S}/plan-storage`,
		release: "plan-storage",
		response: PlanStorageDtoSchema,
		since: "v7",
		summary:
			"The extra storage of a server on a monthly plan: what is paid, what is on the disk and what can be added",
		tag: "Servers",
	}),
	route({
		access: "owner",
		auth: "user",
		body: PlanStorageInputSchema,
		method: "POST",
		path: `${S}/plan-storage/quote`,
		release: "plan-storage",
		response: PlanStorageQuoteSchema,
		since: "v7",
		summary:
			"What more extra storage costs now, prorated to the end of the billing period; nothing is changed",
		tag: "Servers",
	}),
	route({
		access: "owner",
		agent: { purchase: true },
		auth: "session",
		body: PlanStorageApplyInputSchema,
		method: "PUT",
		path: `${S}/plan-storage`,
		release: "plan-storage",
		response: PlanStorageApplyResultSchema,
		since: "v7",
		summary:
			"Set the extra storage in GB; it can only grow, and the owner confirms the quoted amount (a checkout URL is returned for the first purchase)",
		tag: "Servers",
	}),
];
