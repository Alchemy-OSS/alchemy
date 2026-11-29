import { describe, expect, test } from "bun:test";
import { API_ROUTES } from "@alchemy/shared/openapi";
import { RPC_METHOD_FEATURES } from "@alchemy/shared/protocol";

import { findApiRoute, requiresSession } from "../src/lib/route-registry";
import { backupExcludeSummary } from "../src/routes/backup-exclude";
import { rpcTimeoutFor } from "../src/tunnel/rpc";

describe("backup exclude routes", () => {
	test("both routes are in the registry under the backups permission", () => {
		const rows = API_ROUTES.filter(
			(route) => route.path === "/api/servers/{id}/backups/exclude"
		);
		expect(
			rows.map((route) => [route.method, route.access, route.auth])
		).toEqual([
			["GET", "backups", "user"],
			["PUT", "backups", "user"],
		]);
		expect(
			findApiRoute("PUT", "/api/servers/abc/backups/exclude")?.access
		).toBe("backups");
		// Backup ids never shadow it: DELETE stays the backup route.
		expect(
			findApiRoute("DELETE", "/api/servers/abc/backups/exclude")?.path
		).toBe("/api/servers/{id}/backups/{backupId}");
		expect(requiresSession("PUT", "/api/servers/abc/backups/exclude")).toBe(
			false
		);
	});

	test("the RPCs are gated by the agent feature and use the short timeout", () => {
		expect(RPC_METHOD_FEATURES["backup.getExclude"]).toBe("backup-exclude");
		expect(RPC_METHOD_FEATURES["backup.setExclude"]).toBe("backup-exclude");
		expect(rpcTimeoutFor("backup.setExclude")).toBe(30_000);
	});

	test("activity summary in plain words", () => {
		expect(
			backupExcludeSummary({
				settings: { patterns: [], presets: ["logs", "crash-reports"] },
			})
		).toBe("Logs, Crash reports");
		expect(
			backupExcludeSummary({
				settings: { patterns: ["*.zip"], presets: ["map-tiles"] },
			})
		).toBe("Map tiles (Dynmap, BlueMap), 1 own pattern");
		expect(
			backupExcludeSummary({ settings: { patterns: ["a", "b"], presets: [] } })
		).toBe("2 own patterns");
		expect(
			backupExcludeSummary({ settings: { patterns: [], presets: [] } })
		).toBe("nothing");
	});
});
