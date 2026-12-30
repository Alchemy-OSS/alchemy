import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
	agentStatus,
	isKeyCallable,
	nameFromSummary,
	routeKey,
} from "@alchemy/shared/agent-routes";
import { API_ROUTES, type ApiRoute } from "@alchemy/shared/openapi";
import { z } from "zod";
import { generateToolsSource, planTools } from "../scripts/generate-tools";
import { ROUTE_TOOL_SPECS } from "../src/generated/tools";
import { HAND_WRITTEN_ROUTES } from "../src/hand-written";

/**
 * Names and kinds of the generated tools. A change here renames or
 * re-classifies a tool that agents and docs already use: review it, then
 * update this list. ("secret" marks an answer with a secret shown once.)
 */
const EXPECTED = [
	"get_catalog read",
	"list_minecraft_versions read",
	"get_account read",
	"check_subdomain read",
	"create_server action purchase",
	"update_server action",
	"turn_on_addon action purchase",
	"turn_off_addon action destructive",
	"delete_server action destructive",
	"reinstall_server action destructive",
	"redeploy_server action",
	"get_metrics read",
	"list_jobs read",
	"get_job read",
	"reopen_checkout action purchase",
	"change_plan action purchase",
	"create_folder action",
	"rename_file action",
	"copy_file action",
	"delete_files action destructive",
	"change_file_mode action",
	"compress_files action",
	"extract_archive action",
	"pull_file_from_url action",
	"get_sftp_details read",
	"copy_backup_offsite action",
	"restore_backup action destructive",
	"delete_backup action destructive",
	"get_backup_exclusions read",
	"set_backup_exclusions action",
	"get_backup_space read",
	"update_backup_space action",
	"keep_backup action",
	"list_worlds read",
	"activate_world action",
	"reset_world action destructive",
	"import_world action",
	"export_world action",
	"delete_world action destructive",
	"get_version read",
	"change_version action",
	"search_modpacks read",
	"list_modpack_versions read",
	"check_modpack action",
	"install_modpack action destructive",
	"list_mods read",
	"search_mods read",
	"list_mod_versions read",
	"install_mod action",
	"remove_mod action",
	"get_source_mods read",
	"install_plugin_framework action",
	"remove_plugin_framework action destructive",
	"install_source_catalog_plugin action",
	"remove_source_catalog_plugin action",
	"toggle_plugin action",
	"delete_plugin action",
	"refresh_plugins action",
	"list_game_admins read",
	"save_game_admins action",
	"list_datapacks read",
	"search_datapacks read",
	"list_datapack_versions read",
	"install_datapack action",
	"remove_datapack action",
	"player_action action",
	"get_player_lists read",
	"create_schedule action",
	"update_schedule action",
	"delete_schedule action destructive",
	"run_schedule action",
	"list_members read",
	"invite_member action secret",
	"revoke_invite action destructive",
	"update_member action",
	"remove_member action destructive",
	"get_ownership_transfer read",
	"cancel_ownership_transfer action destructive",
	"list_notification_channels read",
	"create_notification_channel action secret",
	"update_notification_channel action",
	"delete_notification_channel action destructive",
	"test_notification_channel action",
	"list_domains read",
	"add_custom_domain action",
	"verify_custom_domain action",
	"remove_custom_domain action destructive",
	"get_public_status read",
	"wake_public_server action",
	"get_plan_availability read",
	"join_waitlist action",
	"get_legal_documents read",
	"accept_eula action",
	"get_platform_status read",
	"get_plan_addons read",
	"quote_plan_addons action",
	"steam_game_update_settings read",
	"change_auto_update_on_start action",
	"update_game_now action",
	"get_wake_link read",
	"create_wake_link action",
	"delete_wake_link action destructive",
	"get_value_stock read",
	"list_crashes read",
	"search_files read",
	"get_unresponsive_setting read",
	"set_unresponsive_setting action",
];

function label(spec: {
	destructive: boolean;
	kind: string;
	name: string;
	purchase: boolean;
	secretFields: readonly string[];
}): string {
	return [
		spec.name,
		spec.kind,
		spec.destructive ? "destructive" : "",
		spec.purchase ? "purchase" : "",
		spec.secretFields.length > 0 ? "secret" : "",
	]
		.filter(Boolean)
		.join(" ");
}

function fakeRoute(overrides: Partial<ApiRoute>): ApiRoute {
	return {
		auth: "user",
		method: "GET",
		path: "/api/widgets",
		since: "v7",
		summary: "List the widgets",
		tag: "Widgets",
		...overrides,
	};
}

describe("generated MCP tools", () => {
	test("the committed file is up to date with API_ROUTES", () => {
		const committed = readFileSync(
			new URL("../src/generated/tools.ts", import.meta.url),
			"utf8"
		).replace(/\r\n/g, "\n");
		// Run `bun run generate` in packages/mcp when this fails.
		expect(committed === generateToolsSource()).toBe(true);
	});

	test("names and kinds stay the same", () => {
		expect(ROUTE_TOOL_SPECS.map(label)).toEqual(EXPECTED);
	});

	test("every generated input is a valid strict object schema", () => {
		for (const spec of ROUTE_TOOL_SPECS) {
			expect(() => z.strictObject(spec.input)).not.toThrow();
		}
	});

	test("a route a hand-written tool covers gets no second tool", () => {
		const generated = new Set(
			ROUTE_TOOL_SPECS.map((spec) => `${spec.method} ${spec.path}`)
		);
		for (const key of Object.keys(HAND_WRITTEN_ROUTES)) {
			expect(generated.has(key)).toBe(false);
		}
	});

	test("every denied route a key may call has a reason", () => {
		const denied = API_ROUTES.filter(
			(route) => isKeyCallable(route) && route.agent?.deny !== undefined
		);
		expect(denied.length).toBeGreaterThan(0);
		for (const route of denied) {
			const status = agentStatus(route);
			expect(status.kind).toBe("denied");
			expect(status.kind === "denied" && status.reason.length).toBeGreaterThan(
				20
			);
		}
	});

	test("a new route gets a tool by itself, named from its summary", () => {
		const route = fakeRoute({ summary: "List the widgets (beta)" });
		const planned = planTools([...API_ROUTES, route]);
		const added = planned.find((tool) => tool.path === "/api/widgets");
		expect(added?.name).toBe("list_widgets");
		expect(added?.kind).toBe("read");
		expect(nameFromSummary("Kick, ban, op or whitelist a player")).toBe(
			"kick_ban_op_whitelist_player"
		);
	});

	test("a route that does not answer JSON must be denied with a reason", () => {
		const stream = fakeRoute({ responseKind: "stream" });
		expect(() => planTools([stream])).toThrow("agent.deny");
		const denied = fakeRoute({
			agent: { deny: "A stream for the web panel only." },
			responseKind: "stream",
		});
		expect(planTools([denied])).toEqual([]);
	});

	test("two routes with the same tool name are refused", () => {
		const one = fakeRoute({ path: "/api/widgets" });
		const two = fakeRoute({ method: "POST", path: "/api/widgets/list" });
		expect(() => planTools([one, two])).toThrow("taken");
	});

	test("session and operator routes never become tools", () => {
		const planned = new Set(
			planTools().map((tool) =>
				routeKey({ method: tool.method, path: tool.path })
			)
		);
		for (const route of API_ROUTES) {
			if (!isKeyCallable(route)) {
				expect(planned.has(routeKey(route))).toBe(false);
			}
		}
	});
});
