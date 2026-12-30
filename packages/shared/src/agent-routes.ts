import type { ApiRoute } from "./openapi";

/**
 * Agent coverage: which routes of {@link ApiRoute} an AI agent may call, and
 * the name each one gets as an MCP tool (`packages/mcp`) and as an SDK
 * method (`packages/sdk`). Both generators and the coverage check
 * (`scripts/check-agent-coverage.ts`) read this file, so a new route gets
 * agent support by being added to `API_ROUTES`; nobody has to remember.
 */

/** `"GET /api/servers/{id}"`: one route, as the coverage table lists it. */
export type RouteKey = `${ApiRoute["method"]} ${string}`;

export function routeKey(route: Pick<ApiRoute, "method" | "path">): RouteKey {
	return `${route.method} ${route.path}`;
}

/**
 * Whether an API key may call the route. Session routes refuse API keys
 * with 403 `session_required` and operator routes need an operator
 * session, so neither is ever an agent tool.
 */
export function isKeyCallable(route: Pick<ApiRoute, "auth">): boolean {
	return route.auth === "user" || route.auth === "public";
}

/**
 * Tool names of today's routes. A route missing here gets a name made from
 * its summary ({@link nameFromSummary}); the generator tests pin every name,
 * so a rename is always a reviewed change.
 */
export const TOOL_NAMES: Readonly<Record<string, string>> = {
	"DELETE /api/servers/{id}": "delete_server",
	"DELETE /api/servers/{id}/addons/{addonId}": "turn_off_addon",
	"DELETE /api/servers/{id}/backups/{backupId}": "delete_backup",
	"DELETE /api/servers/{id}/domains/{host}": "remove_custom_domain",
	"DELETE /api/servers/{id}/members/{memberId}": "remove_member",
	"DELETE /api/servers/{id}/members/invites/{inviteId}": "revoke_invite",
	"DELETE /api/servers/{id}/members/transfer": "cancel_ownership_transfer",
	"DELETE /api/servers/{id}/notifications/{nid}": "delete_notification_channel",
	"DELETE /api/servers/{id}/schedules/{scheduleId}": "delete_schedule",
	"DELETE /api/servers/{id}/wake-link": "delete_wake_link",
	"DELETE /api/servers/{id}/worlds/{name}": "delete_world",
	"GET /api/account": "get_account",
	"GET /api/catalog": "get_catalog",
	"GET /api/catalog/minecraft/versions": "list_minecraft_versions",
	"GET /api/catalog/value": "get_value_stock",
	"GET /api/legal": "get_legal_documents",
	"GET /api/plans/availability": "get_plan_availability",
	"GET /api/public/servers/{label}": "get_public_status",
	"GET /api/servers": "list_servers",
	"GET /api/servers/{id}": "get_server",
	"GET /api/servers/{id}/activity": "get_activity",
	"GET /api/servers/{id}/backup-storage": "get_backup_space",
	"GET /api/servers/{id}/backups": "list_backups",
	"GET /api/servers/{id}/backups/exclude": "get_backup_exclusions",
	"GET /api/servers/{id}/console": "get_console",
	"GET /api/servers/{id}/crashes": "list_crashes",
	"GET /api/servers/{id}/datapacks": "list_datapacks",
	"GET /api/servers/{id}/datapacks/projects/{projectId}/versions":
		"list_datapack_versions",
	"GET /api/servers/{id}/datapacks/search": "search_datapacks",
	"GET /api/servers/{id}/domains": "list_domains",
	"GET /api/servers/{id}/files": "list_files",
	"GET /api/servers/{id}/files/content": "read_file",
	"GET /api/servers/{id}/files/search": "search_files",
	"GET /api/servers/{id}/jobs": "list_jobs",
	"GET /api/servers/{id}/jobs/{jobId}": "get_job",
	"GET /api/servers/{id}/members": "list_members",
	"GET /api/servers/{id}/members/transfer": "get_ownership_transfer",
	"GET /api/servers/{id}/metrics": "get_metrics",
	"GET /api/servers/{id}/modpacks/{source}/{packId}/versions":
		"list_modpack_versions",
	"GET /api/servers/{id}/modpacks/search": "search_modpacks",
	"GET /api/servers/{id}/mods": "list_mods",
	"GET /api/servers/{id}/mods/projects/{projectId}/versions":
		"list_mod_versions",
	"GET /api/servers/{id}/mods/search": "search_mods",
	"GET /api/servers/{id}/notifications": "list_notification_channels",
	"GET /api/servers/{id}/plan-addons": "get_plan_addons",
	"GET /api/servers/{id}/players": "list_players",
	"GET /api/servers/{id}/players/lists": "get_player_lists",
	"GET /api/servers/{id}/schedules": "list_schedules",
	"GET /api/servers/{id}/sftp": "get_sftp_details",
	"GET /api/servers/{id}/source-mods": "get_source_mods",
	"GET /api/servers/{id}/source-mods/admins": "list_game_admins",
	"GET /api/servers/{id}/stats": "get_stats",
	"GET /api/servers/{id}/steam-updates": "steam_game_update_settings",
	"GET /api/servers/{id}/unresponsive": "get_unresponsive_setting",
	"GET /api/servers/{id}/version": "get_version",
	"GET /api/servers/{id}/wake-link": "get_wake_link",
	"GET /api/servers/{id}/worlds": "list_worlds",
	"GET /api/status": "get_platform_status",
	"GET /api/subdomains/{label}/available": "check_subdomain",
	"PATCH /api/servers/{id}": "update_server",
	"PATCH /api/servers/{id}/backup-storage": "update_backup_space",
	"PATCH /api/servers/{id}/backup-storage/backups/{backupId}": "keep_backup",
	"PATCH /api/servers/{id}/backup-storage/quantity":
		"set_backup_space_quantity",
	"PATCH /api/servers/{id}/members/{memberId}": "update_member",
	"PATCH /api/servers/{id}/notifications/{nid}": "update_notification_channel",
	"PATCH /api/servers/{id}/schedules/{scheduleId}": "update_schedule",
	"PATCH /api/servers/{id}/steam-updates": "change_auto_update_on_start",
	"POST /api/public/servers/{label}/wake": "wake_public_server",
	"POST /api/servers": "create_server",
	"POST /api/servers/{id}/addons/{addonId}": "turn_on_addon",
	"POST /api/servers/{id}/backups": "create_backup",
	"POST /api/servers/{id}/backups/{backupId}/offsite": "copy_backup_offsite",
	"POST /api/servers/{id}/backups/{backupId}/restore": "restore_backup",
	"POST /api/servers/{id}/checkout": "reopen_checkout",
	"POST /api/servers/{id}/command": "send_console_command",
	"POST /api/servers/{id}/datapacks/install": "install_datapack",
	"POST /api/servers/{id}/datapacks/remove": "remove_datapack",
	"POST /api/servers/{id}/domains": "add_custom_domain",
	"POST /api/servers/{id}/domains/{host}/verify": "verify_custom_domain",
	"POST /api/servers/{id}/eula": "accept_eula",
	"POST /api/servers/{id}/files/chmod": "change_file_mode",
	"POST /api/servers/{id}/files/compress": "compress_files",
	"POST /api/servers/{id}/files/copy": "copy_file",
	"POST /api/servers/{id}/files/delete": "delete_files",
	"POST /api/servers/{id}/files/extract": "extract_archive",
	"POST /api/servers/{id}/files/mkdir": "create_folder",
	"POST /api/servers/{id}/files/pull": "pull_file_from_url",
	"POST /api/servers/{id}/files/rename": "rename_file",
	"POST /api/servers/{id}/hibernate": "sleep_server",
	"POST /api/servers/{id}/members/invites": "invite_member",
	"POST /api/servers/{id}/modpacks/install": "install_modpack",
	"POST /api/servers/{id}/modpacks/preflight": "check_modpack",
	"POST /api/servers/{id}/mods/install": "install_mod",
	"POST /api/servers/{id}/mods/remove": "remove_mod",
	"POST /api/servers/{id}/notifications": "create_notification_channel",
	"POST /api/servers/{id}/notifications/{nid}/test":
		"test_notification_channel",
	"POST /api/servers/{id}/plan": "change_plan",
	"POST /api/servers/{id}/plan-addons/quote": "quote_plan_addons",
	"POST /api/servers/{id}/players/action": "player_action",
	"POST /api/servers/{id}/power": "set_power",
	"POST /api/servers/{id}/redeploy": "redeploy_server",
	"POST /api/servers/{id}/reinstall": "reinstall_server",
	"POST /api/servers/{id}/schedules": "create_schedule",
	"POST /api/servers/{id}/schedules/{scheduleId}/run": "run_schedule",
	"POST /api/servers/{id}/source-mods/catalog/install":
		"install_source_catalog_plugin",
	"POST /api/servers/{id}/source-mods/catalog/remove":
		"remove_source_catalog_plugin",
	"POST /api/servers/{id}/source-mods/framework/install":
		"install_plugin_framework",
	"POST /api/servers/{id}/source-mods/framework/remove":
		"remove_plugin_framework",
	"POST /api/servers/{id}/source-mods/plugins/refresh": "refresh_plugins",
	"POST /api/servers/{id}/source-mods/plugins/remove": "delete_plugin",
	"POST /api/servers/{id}/source-mods/plugins/toggle": "toggle_plugin",
	"POST /api/servers/{id}/steam-updates/update": "update_game_now",
	"POST /api/servers/{id}/version": "change_version",
	"POST /api/servers/{id}/wake": "wake_server",
	"POST /api/servers/{id}/wake-link": "create_wake_link",
	"POST /api/servers/{id}/worlds/activate": "activate_world",
	"POST /api/servers/{id}/worlds/download": "export_world",
	"POST /api/servers/{id}/worlds/import": "import_world",
	"POST /api/servers/{id}/worlds/reset": "reset_world",
	"POST /api/waitlist": "join_waitlist",
	"PUT /api/servers/{id}/backups/exclude": "set_backup_exclusions",
	"PUT /api/servers/{id}/files/content": "write_file",
	"PUT /api/servers/{id}/source-mods/admins": "save_game_admins",
	"PUT /api/servers/{id}/unresponsive": "set_unresponsive_setting",
};

const TOOL_NAME = /^[a-z][a-z0-9_]{1,62}[a-z0-9]$/;
const PARENTHESES = /\([^)]*\)/g;
const NOT_WORD = /[^a-z0-9]+/g;
const EDGE_UNDERSCORES = /^_+|_+$/g;
const FILLER = new Set(["a", "an", "and", "of", "or", "the"]);
const MAX_SUMMARY_WORDS = 5;

/**
 * `"Search modpacks"` -> `search_modpacks`: lower case words, without text
 * in parentheses or filler words, at most five words.
 */
export function nameFromSummary(summary: string): string {
	const words = summary
		.toLowerCase()
		.replace(PARENTHESES, " ")
		.split(NOT_WORD)
		.filter((word) => word !== "" && !FILLER.has(word))
		.slice(0, MAX_SUMMARY_WORDS);
	return words.join("_").replace(EDGE_UNDERSCORES, "");
}

/** The MCP tool name of a route (snake case). */
export function toolName(route: ApiRoute): string {
	return TOOL_NAMES[routeKey(route)] ?? nameFromSummary(route.summary);
}

/** The SDK method name of a route: the tool name in camel case. */
export function sdkMethodName(route: ApiRoute): string {
	return toolName(route).replace(/_([a-z0-9])/g, (_, char: string) =>
		char.toUpperCase()
	);
}

export function isValidToolName(name: string): boolean {
	return TOOL_NAME.test(name);
}

/** `read` for GET (changes nothing), `action` for every other method. */
export function toolKind(route: Pick<ApiRoute, "method">): "action" | "read" {
	return route.method === "GET" ? "read" : "action";
}

export function isDestructive(route: ApiRoute): boolean {
	return route.method === "DELETE" || route.agent?.destructive === true;
}

export function isPurchase(route: ApiRoute): boolean {
	return route.agent?.purchase === true;
}

/**
 * Request fields an agent is never offered, with the reason. They are left
 * out of every generated input schema, wherever they appear.
 */
export const OMITTED_INPUT_FIELDS: Readonly<Record<string, string>> = {
	staticIp:
		"The Static IP add-on costs money; agents buy it through the purchase tools.",
	trial: "Trial paths are never offered to agents.",
	turnstileToken:
		"A captcha token that a person gets by solving the check in a browser.",
};

/** Where a key-callable route stands for agents. */
export type AgentStatus =
	/** An API key cannot call it (session or operator route). */
	| { kind: "not_key_callable" }
	/** On the deny list, with the reason. */
	| { kind: "denied"; reason: string }
	/** A generated MCP tool and SDK method. */
	| { kind: "generated"; name: string };

export function agentStatus(route: ApiRoute): AgentStatus {
	if (!isKeyCallable(route)) {
		return { kind: "not_key_callable" };
	}
	const reason = route.agent?.deny?.trim();
	if (reason !== undefined) {
		return { kind: "denied", reason };
	}
	return { kind: "generated", name: toolName(route) };
}

// ---- Rules both generators share ---------------------------------------------

/** Only a full stop, a question or an exclamation mark ends a sentence. */
const SENTENCE_END = /[.!?]$/;

/**
 * A route summary as a sentence for a tool description or a doc comment:
 * "Provisioning jobs (summaries)" gets its full stop after the bracket.
 */
export function summarySentence(route: Pick<ApiRoute, "summary">): string {
	const summary = route.summary.trim();
	return SENTENCE_END.test(summary) ? summary : `${summary}.`;
}

/**
 * Generated tools and methods describe JSON answers only; a route that
 * answers otherwise (a redirect, a stream) needs `agent.deny` with a reason.
 */
export function assertJsonAnswer(route: ApiRoute): void {
	if (route.responseKind !== undefined && route.responseKind !== "json") {
		throw new Error(
			`${routeKey(route)} answers with ${route.responseKind}, not JSON: give it agent.deny with a reason`
		);
	}
}

type JsonSchemaNode = Record<string, unknown>;

/**
 * A JSON schema without the {@link OMITTED_INPUT_FIELDS}, wherever they
 * appear: top-level and nested object properties, `required` lists, array
 * items and every `anyOf` / `oneOf` / `allOf` member.
 */
export function withoutOmittedFields(schema: JsonSchemaNode): JsonSchemaNode {
	const out: JsonSchemaNode = { ...schema };
	if (out.properties && typeof out.properties === "object") {
		const properties: JsonSchemaNode = {};
		for (const [name, value] of Object.entries(
			out.properties as JsonSchemaNode
		)) {
			if (!Object.hasOwn(OMITTED_INPUT_FIELDS, name)) {
				properties[name] = withoutOmittedFields(value as JsonSchemaNode);
			}
		}
		out.properties = properties;
	}
	if (Array.isArray(out.required)) {
		out.required = (out.required as string[]).filter(
			(name) => !Object.hasOwn(OMITTED_INPUT_FIELDS, name)
		);
	}
	if (out.items && typeof out.items === "object") {
		out.items = withoutOmittedFields(out.items as JsonSchemaNode);
	}
	for (const key of ["anyOf", "oneOf", "allOf"]) {
		if (Array.isArray(out[key])) {
			out[key] = (out[key] as JsonSchemaNode[]).map(withoutOmittedFields);
		}
	}
	return out;
}
