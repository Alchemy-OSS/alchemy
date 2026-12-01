/**
 * Routes that a hand-written tool in `tools.ts` covers, so the generator
 * makes no second tool for them. These tools stay because they add safety
 * the generated ones cannot: cleaned console lines, file size limits and
 * path checks, secret variables hidden with the catalog's help.
 *
 * `get_plans` reads `GET /api/catalog` but shows only the plans, so that
 * route also gets a generated `get_catalog` tool and is not listed here.
 *
 * The coverage check (`scripts/check-agent-coverage.ts`) fails when a tool
 * named here does not exist, or when a route named here is gone.
 */
export const HAND_WRITTEN_ROUTES: Readonly<Record<string, readonly string[]>> =
	{
		"GET /api/servers": ["list_servers"],
		"GET /api/servers/{id}": ["get_server"],
		"GET /api/servers/{id}/activity": ["get_activity"],
		"GET /api/servers/{id}/backups": ["list_backups"],
		"GET /api/servers/{id}/console": ["get_console"],
		"GET /api/servers/{id}/files": ["list_files"],
		"GET /api/servers/{id}/files/content": ["read_file"],
		"GET /api/servers/{id}/players": ["list_players"],
		"GET /api/servers/{id}/schedules": ["list_schedules"],
		"GET /api/servers/{id}/stats": ["get_server"],
		"POST /api/servers/{id}/backups": ["create_backup"],
		"POST /api/servers/{id}/command": ["send_console_command"],
		"POST /api/servers/{id}/hibernate": ["sleep_server"],
		"POST /api/servers/{id}/power": [
			"start_server",
			"stop_server",
			"restart_server",
		],
		"POST /api/servers/{id}/wake": ["wake_server"],
		"PUT /api/servers/{id}/files/content": ["write_file"],
	};
