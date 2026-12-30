import { z } from "zod";

import {
	CreateDatabaseInputSchema,
	DatabaseResponseSchema,
	DatabaseSecretResponseSchema,
	DatabasesResponseSchema,
	LoadDatabaseDumpInputSchema,
	UpdateDatabaseInputSchema,
} from "./databases";
import { PLAN_ADDON_ROUTES } from "./openapi-plan-addons";
import { PLAN_STORAGE_ROUTES } from "./openapi-plan-storage";
import { type ApiRoute, Ok, route, SERVER_PATH as S } from "./openapi-route";
import {
	EnablePrioritySupportInputSchema,
	PriorityAccountsResponseSchema,
	PrioritySupportDtoSchema,
} from "./priority-support";
import type { ReleaseFeature } from "./release";

/** The databases routes serve three add-ons; any one released opens them. */
const DATABASE_ADDON_IDS: readonly ReleaseFeature[] = [
	"database-mysql",
	"database-postgres",
	"database-redis",
];

/**
 * Add-ons wave: priority support, an account add-on
 * (`@alchemy/shared/priority-support`). Listed before `V7_ROUTES`,
 * which stay last in `API_ROUTES` (`openapi.ts`).
 */
export const PRIORITY_SUPPORT_ROUTES: readonly ApiRoute[] = [
	route({
		auth: "user",
		method: "GET",
		path: "/api/account/addons/priority-support",
		release: "priority-support",
		response: PrioritySupportDtoSchema,
		since: "v7",
		summary:
			"Priority support of the caller's account: on, paid until, and whether support requests carry the priority mark now",
		tag: "Account",
	}),
	route({
		auth: "user",
		body: EnablePrioritySupportInputSchema,
		method: "PUT",
		path: "/api/account/addons/priority-support",
		release: "priority-support",
		response: PrioritySupportDtoSchema,
		since: "v7",
		summary:
			"Switch priority support on, paid with the plan or with credits (API keys: owner key on all servers with settings and billing)",
		tag: "Account",
	}),
	route({
		auth: "user",
		method: "DELETE",
		path: "/api/account/addons/priority-support",
		release: "priority-support",
		response: PrioritySupportDtoSchema,
		since: "v7",
		summary:
			"Switch priority support off (no further charges; a month paid with credits keeps the mark until it ends)",
		tag: "Account",
	}),
	route({
		auth: "operator",
		method: "GET",
		path: "/api/admin/priority-support",
		release: "priority-support",
		response: PriorityAccountsResponseSchema,
		since: "v7",
		summary: "Accounts whose support requests carry the priority mark now",
		tag: "Operator",
	}),
	// ---- databases add-on (MySQL, PostgreSQL, Redis beside the game) -------
	route({
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/databases`,
		release: DATABASE_ADDON_IDS,
		response: DatabasesResponseSchema,
		since: "v7",
		summary:
			"List the server's databases, the limit per engine and the memory each engine uses",
		tag: "Databases",
	}),
	route({
		access: ["settings", "billing"],
		auth: "user",
		body: CreateDatabaseInputSchema,
		method: "POST",
		path: `${S}/databases`,
		release: DATABASE_ADDON_IDS,
		response: DatabaseSecretResponseSchema,
		since: "v7",
		successStatus: 201,
		summary:
			"Create a MySQL, PostgreSQL or Redis database beside the game; the password is returned once, in this answer only",
		tag: "Databases",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "GET",
		path: `${S}/databases/{databaseId}`,
		release: DATABASE_ADDON_IDS,
		response: DatabaseResponseSchema,
		since: "v7",
		summary:
			"One database and how the game connects to it (never the password)",
		tag: "Databases",
	}),
	route({
		access: "settings",
		auth: "user",
		body: UpdateDatabaseInputSchema,
		method: "PATCH",
		path: `${S}/databases/{databaseId}`,
		release: DATABASE_ADDON_IDS,
		response: DatabaseResponseSchema,
		since: "v7",
		summary:
			"Set the outside access allow-list of a database's engine (turning outside access on is refused for now)",
		tag: "Databases",
	}),
	route({
		access: ["settings", "billing"],
		auth: "user",
		method: "DELETE",
		path: `${S}/databases/{databaseId}`,
		release: DATABASE_ADDON_IDS,
		response: z.object({ engineRemoved: z.boolean(), ok: z.literal(true) }),
		since: "v7",
		summary: "Delete a database, its user and all its data; cannot be undone",
		tag: "Databases",
	}),
	route({
		access: "settings",
		auth: "user",
		method: "POST",
		path: `${S}/databases/{databaseId}/rotate-password`,
		release: DATABASE_ADDON_IDS,
		response: DatabaseSecretResponseSchema,
		since: "v7",
		summary:
			"Give a database's user a new password; the old one stops working and the new one is returned once",
		tag: "Databases",
	}),
	route({
		access: "settings",
		auth: "user",
		body: LoadDatabaseDumpInputSchema,
		method: "POST",
		path: `${S}/databases/{databaseId}/load-dump`,
		release: DATABASE_ADDON_IDS,
		response: Ok,
		since: "v7",
		summary:
			"Load the dump a restored backup put on the server over the live database; replaces its data",
		tag: "Databases",
	}),
];

/** Routes of the add-on products: the per-server ones and the plan add-ons. */
export const ADDON_ROUTES: readonly ApiRoute[] = [
	...PRIORITY_SUPPORT_ROUTES,
	...PLAN_ADDON_ROUTES,
	...PLAN_STORAGE_ROUTES,
];
