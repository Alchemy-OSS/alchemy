import { describe, expect, test } from "bun:test";
import {
	CLIENT_CAPABILITIES_HEADER,
	CURRENT_VISIBLE_CAPABILITIES,
	formatClientCapabilities,
} from "@alchemy/shared/client-capabilities";
import { Alchemy, API_KEY_ENV as SDK_API_KEY_ENV } from "@amajorai/alchemy-sdk";
import type { AlchemyApi } from "../src/api";
import { API_KEY_ENV } from "../src/config";
import { createToolbox } from "../src/tools";
import { KEY, parse, SERVER_ID, server } from "./helpers";

/**
 * The tools over the real SDK client, with a fetch that answers from a
 * table. Shows which request each tool sends, and that the key travels in
 * the request header and nowhere else.
 */

interface Call {
	authorization: string | null;
	body: string | null;
	method: string;
	url: string;
}

function setup(
	routes: Record<string, unknown>,
	options: { actionsEnabled?: boolean } = {}
) {
	const calls: Call[] = [];
	const capabilities: (string | null)[] = [];
	const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		const method = init?.method ?? "GET";
		const headers = new Headers(init?.headers);
		capabilities.push(headers.get(CLIENT_CAPABILITIES_HEADER));
		calls.push({
			authorization: headers.get("authorization"),
			body: typeof init?.body === "string" ? init.body : null,
			method,
			url,
		});
		const key = `${method} ${url.replace("https://api.test", "")}`;
		if (!(key in routes)) {
			return Promise.resolve(
				Response.json(
					{ error: { code: "not_found", message: `No route ${key}` } },
					{ status: 404 }
				)
			);
		}
		return Promise.resolve(Response.json(routes[key]));
	}) as typeof globalThis.fetch;
	const client = new Alchemy({
		apiKey: KEY,
		baseUrl: "https://api.test",
		fetch,
		maxRetries: 0,
	});
	const api: AlchemyApi = client;
	const box = createToolbox({
		actionsEnabled: options.actionsEnabled ?? false,
		api,
		secrets: [KEY],
	});
	return { box, calls, capabilities };
}

describe("over the real SDK client", () => {
	test("the SDK reads the same variable for the key", () => {
		expect(SDK_API_KEY_ENV).toBe(API_KEY_ENV);
	});

	test("list_servers sends one authenticated GET", async () => {
		const { box, calls } = setup({
			"GET /api/servers": { servers: [server()] },
		});
		const answer = await box.call("list_servers", {});
		expect(answer.isError).toBe(false);
		expect(parse(answer).data.servers[0].name).toBe("Friends SMP");
		expect(calls).toEqual([
			{
				authorization: `Bearer ${KEY}`,
				body: null,
				method: "GET",
				url: "https://api.test/api/servers",
			},
		]);
		expect(answer.text).not.toContain("agc_");
	});

	test("the API is told what the SDK reads, so no server is left out", async () => {
		const { box, capabilities } = setup({
			"GET /api/servers": { servers: [server()] },
		});
		await box.call("list_servers", {});
		expect(capabilities).toEqual([
			formatClientCapabilities(CURRENT_VISIBLE_CAPABILITIES),
		]);
	});

	test("get_console asks for the capped number of lines", async () => {
		const { box, calls } = setup({
			[`GET /api/servers/${SERVER_ID}/console?lines=50`]: { lines: ["hi"] },
		});
		const answer = await box.call("get_console", { serverId: SERVER_ID });
		expect(parse(answer).data.lines).toEqual(["hi"]);
		expect(calls.length).toBe(1);
	});

	test("read_file lists the folder, then reads the file", async () => {
		const { box, calls } = setup({
			[`GET /api/servers/${SERVER_ID}/files/content?path=plugins%2Fa.yml`]: {
				content: "a: 1\n",
				size: 5,
			},
			[`GET /api/servers/${SERVER_ID}/files?path=plugins`]: {
				entries: [
					{
						editable: true,
						mode: "644",
						modifiedAt: 1,
						name: "a.yml",
						path: "plugins/a.yml",
						size: 5,
						type: "file",
					},
				],
			},
		});
		const answer = await box.call("read_file", {
			path: "plugins/a.yml",
			serverId: SERVER_ID,
		});
		expect(parse(answer).data.content).toBe("a: 1\n");
		expect(calls.map((call) => call.method)).toEqual(["GET", "GET"]);
	});

	test("actions send the documented requests", async () => {
		const base = `/api/servers/${SERVER_ID}`;
		const { box, calls } = setup(
			{
				[`POST ${base}/backups`]: { id: "b1", status: "creating" },
				[`POST ${base}/command`]: { ok: true },
				[`POST ${base}/hibernate`]: server({ status: "hibernating" }),
				[`POST ${base}/power`]: { ok: true },
				[`POST ${base}/wake`]: server({ status: "waking" }),
				[`PUT ${base}/files/content`]: { ok: true },
			},
			{ actionsEnabled: true }
		);
		const args = { serverId: SERVER_ID };
		const answers = [
			await box.call("start_server", args),
			await box.call("stop_server", args),
			await box.call("restart_server", args),
			await box.call("sleep_server", args),
			await box.call("wake_server", args),
			await box.call("send_console_command", { ...args, command: "list" }),
			await box.call("create_backup", { ...args, name: "Before update" }),
			await box.call("write_file", { ...args, content: "x", path: "a.txt" }),
		];
		expect(answers.map((answer) => answer.isError)).toEqual(
			answers.map(() => false)
		);
		expect(parse(answers[3] as (typeof answers)[0]).data.status).toBe(
			"hibernating"
		);
		expect(
			calls.map((call) => [
				call.method,
				call.url.replace(`https://api.test${base}`, ""),
				call.body,
			])
		).toEqual([
			["POST", "/power", '{"action":"start"}'],
			["POST", "/power", '{"action":"stop"}'],
			["POST", "/power", '{"action":"restart"}'],
			["POST", "/hibernate", null],
			["POST", "/wake", null],
			["POST", "/command", '{"command":"list"}'],
			["POST", "/backups", '{"name":"Before update"}'],
			["PUT", "/files/content", '{"content":"x","path":"a.txt"}'],
		]);
	});

	test("with actions off no request leaves the computer", async () => {
		const { box, calls } = setup({});
		const answer = await box.call("stop_server", { serverId: SERVER_ID });
		expect(answer.isError).toBe(true);
		expect(calls).toEqual([]);
	});

	test("an API refusal is explained and holds no key", async () => {
		const { box } = setup({});
		const answer = await box.call("list_backups", { serverId: SERVER_ID });
		expect(answer.isError).toBe(true);
		expect(parse(answer).error?.message).toContain("Not found");
		expect(answer.text).not.toContain("agc_");
	});
});
