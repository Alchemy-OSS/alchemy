import { describe, expect, test } from "bun:test";
import { ROUTE_TOOL_SPECS } from "../src/generated/tools";
import { normalizePath } from "../src/tool-kit";
import { serverInstructions } from "../src/tools";
import {
	apiError,
	file,
	KEY,
	parse,
	SERVER_ID,
	server,
	toolbox,
} from "./helpers";

const READ_TOOLS = [
	"list_servers",
	"get_server",
	"get_console",
	"list_players",
	"list_files",
	"read_file",
	"list_backups",
	"list_schedules",
	"get_activity",
	"get_plans",
];
const ACTION_TOOLS = [
	"start_server",
	"stop_server",
	"restart_server",
	"sleep_server",
	"wake_server",
	"send_console_command",
	"create_backup",
	"write_file",
];
const ACTION_ARGS: Record<string, Record<string, unknown>> = {
	create_backup: { name: "Before update", serverId: SERVER_ID },
	restart_server: { serverId: SERVER_ID },
	send_console_command: { command: "say hi", serverId: SERVER_ID },
	sleep_server: { serverId: SERVER_ID },
	start_server: { serverId: SERVER_ID },
	stop_server: { serverId: SERVER_ID },
	wake_server: { serverId: SERVER_ID },
	write_file: { content: "motd=Hi\n", path: "a.txt", serverId: SERVER_ID },
};
const ROUTE_READS = ROUTE_TOOL_SPECS.filter((spec) => spec.kind === "read").map(
	(spec) => spec.name
);
const ROUTE_ACTIONS = ROUTE_TOOL_SPECS.filter(
	(spec) => spec.kind === "action" && !spec.purchase
).map((spec) => spec.name);
const PURCHASES = ROUTE_TOOL_SPECS.filter((spec) => spec.purchase).map(
	(spec) => spec.name
);
/** Things only a person in the panel may do, never an agent. */
const NEVER_OFFERED =
	/api_key|session|sftp_password|account_deletion|delete_account|consent|ws_ticket|trial/;
/** Argument names that would hand an agent a credential, a captcha or a trial. */
const FORBIDDEN_ARGUMENT =
	/key|token|password|secret|session|cookie|trial|staticIp/i;
/** Not a credential: it only makes a repeated create call safe. */
const HARMLESS_ARGUMENTS = new Set(["idempotencyKey"]);

describe("what is offered", () => {
	test("only reading tools by default: the hand-written ones, then one per route", () => {
		const { box } = toolbox();
		expect(box.tools.map((tool) => tool.name)).toEqual([
			...READ_TOOLS,
			...ROUTE_READS,
		]);
		expect(box.tools.every((tool) => tool.kind === "read")).toBe(true);
		expect(ROUTE_READS).toContain("get_catalog");
	});

	test("the action tools too when actions are on, but nothing that spends money", () => {
		const { box } = toolbox({}, { actionsEnabled: true });
		expect(box.tools.map((tool) => tool.name)).toEqual([
			...READ_TOOLS,
			...ACTION_TOOLS,
			...ROUTE_TOOL_SPECS.filter((spec) => !spec.purchase).map(
				(spec) => spec.name
			),
		]);
		expect(ROUTE_ACTIONS).toContain("install_modpack");
		expect(box.tools.some((tool) => tool.purchase)).toBe(false);
	});

	test("tools that spend money need both settings", () => {
		expect(PURCHASES).toEqual([
			"create_server",
			"turn_on_addon",
			"reopen_checkout",
			"change_plan",
		]);
		const alone = toolbox({}, { purchasesEnabled: true }).box.tools;
		expect(alone.some((tool) => tool.purchase || tool.kind === "action")).toBe(
			false
		);
		const both = toolbox({}, { actionsEnabled: true, purchasesEnabled: true })
			.box.tools;
		expect(
			both.filter((tool) => tool.purchase).map((tool) => tool.name)
		).toEqual(PURCHASES);
		expect(both.every((tool) => !tool.purchase || tool.kind === "action")).toBe(
			true
		);
	});

	test("nothing that only a signed-in person may do", () => {
		const { box } = toolbox(
			{},
			{ actionsEnabled: true, purchasesEnabled: true }
		);
		for (const tool of box.tools) {
			expect(tool.name).not.toMatch(NEVER_OFFERED);
		}
	});

	test("every action says that it changes things, and no read does", () => {
		const { box } = toolbox(
			{},
			{ actionsEnabled: true, purchasesEnabled: true }
		);
		for (const tool of box.tools) {
			expect(tool.description.startsWith("CHANGES")).toBe(
				tool.kind === "action"
			);
			expect(tool.title.length).toBeGreaterThan(0);
		}
	});

	test("deleting and other changes that cannot be undone are marked", () => {
		const { box } = toolbox({}, { actionsEnabled: true });
		const destructive = new Set(
			box.tools.filter((tool) => tool.destructive).map((tool) => tool.name)
		);
		for (const name of [
			"delete_server",
			"delete_files",
			"delete_backup",
			"restore_backup",
			"reset_world",
			"reinstall_server",
		]) {
			expect(destructive.has(name)).toBe(true);
		}
		expect(destructive.has("create_folder")).toBe(false);
		for (const tool of box.tools) {
			if (tool.destructive && !ACTION_TOOLS.includes(tool.name)) {
				expect(tool.description).toContain("CANNOT BE UNDONE");
			}
		}
	});

	test("no tool takes a key, a token, a captcha or a free trial", () => {
		const { box } = toolbox(
			{},
			{ actionsEnabled: true, purchasesEnabled: true }
		);
		for (const tool of box.tools) {
			for (const argument of Object.keys(tool.input)) {
				if (!HARMLESS_ARGUMENTS.has(argument)) {
					expect(argument).not.toMatch(FORBIDDEN_ARGUMENT);
				}
			}
		}
	});

	test("the instructions say whether actions and purchases are on", () => {
		expect(serverInstructions(false)).toContain("Actions are OFF");
		expect(serverInstructions(false)).toContain("ALCHEMY_MCP_ACTIONS=1");
		expect(serverInstructions(true)).toContain("Actions are ON");
		expect(serverInstructions(true)).toContain("untrusted");
		expect(serverInstructions(true)).toContain("Purchases are OFF");
		expect(serverInstructions(false, true)).toContain("Purchases are OFF");
		expect(serverInstructions(true, true)).toContain("Purchases are ON");
	});
});

describe("actions are off by default", () => {
	for (const name of ACTION_TOOLS) {
		test(`${name} is refused and the API is not called`, async () => {
			const { box, calls } = toolbox();
			const answer = await box.call(name, ACTION_ARGS[name]);
			expect(answer.isError).toBe(true);
			expect(parse(answer).error?.message).toContain("Actions are turned off");
			expect(parse(answer).error?.message).toContain("ALCHEMY_MCP_ACTIONS=1");
			expect(calls).toEqual([]);
		});
	}

	test("read tools still work", async () => {
		const { box, calls } = toolbox();
		const answer = await box.call("list_servers", {});
		expect(answer.isError).toBe(false);
		expect(calls).toEqual([["servers.list"]]);
	});
});

describe("refused calls", () => {
	test("a tool that does not exist", async () => {
		const { box, calls } = toolbox({}, { actionsEnabled: true });
		for (const name of ["create_api_key", "call_route", "drop_database"]) {
			const answer = await box.call(name, { serverId: SERVER_ID });
			expect(answer.isError).toBe(true);
			expect(parse(answer).error).toEqual({
				code: "unknown_tool",
				message: "There is no such tool.",
			});
		}
		expect(calls).toEqual([]);
	});

	test("a server id that is not an id", async () => {
		const { box, calls } = toolbox();
		for (const serverId of ["../account", "", "abc", `${SERVER_ID}/power`]) {
			const answer = await box.call("get_server", { serverId });
			expect(answer.isError).toBe(true);
			expect(parse(answer).error?.message).toContain("list_servers");
		}
		expect(calls).toEqual([]);
	});

	test("an argument the tool does not know, such as a key", async () => {
		const { box, calls } = toolbox();
		const answer = await box.call("get_server", {
			apiKey: "agc_another_key_0123456789",
			serverId: SERVER_ID,
		});
		expect(answer.isError).toBe(true);
		expect(answer.text).not.toContain("agc_another");
		expect(calls).toEqual([]);
	});

	test("missing arguments", async () => {
		const { box, calls } = toolbox();
		expect((await box.call("get_server", undefined)).isError).toBe(true);
		expect((await box.call("read_file", { serverId: SERVER_ID })).isError).toBe(
			true
		);
		expect(calls).toEqual([]);
	});

	test("paths that leave the server's files", () => {
		for (const path of ["../etc/passwd", "a/../../b", "a/./b", "a//b"]) {
			expect(() => normalizePath(path, false)).toThrow();
		}
		expect(() => normalizePath("", false)).toThrow();
		expect(() => normalizePath("a\nb", false)).toThrow();
		expect(normalizePath("", true)).toBe("");
		expect(normalizePath("/plugins/Essentials/", true)).toBe(
			"plugins/Essentials"
		);
		expect(normalizePath("plugins\\x.yml", false)).toBe("plugins/x.yml");
	});
});

describe("secrets and errors", () => {
	test("the API key never reaches an answer or a log line", async () => {
		const leak = `Authorization: Bearer ${KEY}`;
		const { box, logs } = toolbox(
			{
				backups: [
					{
						createdAt: leak,
						error: leak,
						id: leak,
						location: leak,
						name: leak,
						sizeBytes: 1,
						status: leak,
					},
				],
				console: [leak, `ALCHEMY_API_KEY=${KEY}`],
				fileContent: `${leak}\nplain=${KEY}\n`,
				files: [file({ name: "server.properties" }), file({ name: KEY })],
				server: server({ name: leak, statusMessage: leak }),
			},
			{ actionsEnabled: true }
		);
		const calls: [string, Record<string, unknown>][] = [
			["list_servers", {}],
			["get_server", { serverId: SERVER_ID }],
			["get_console", { serverId: SERVER_ID }],
			["list_files", { serverId: SERVER_ID }],
			["read_file", { path: "server.properties", serverId: SERVER_ID }],
			["list_backups", { serverId: SERVER_ID }],
			[
				"send_console_command",
				{ command: `say ${KEY}\nx`, serverId: SERVER_ID },
			],
			[`no_such_tool_${KEY}`, {}],
		];
		for (const [name, args] of calls) {
			const answer = await box.call(name, args);
			expect(answer.text).not.toContain(KEY);
			expect(answer.text).not.toContain("agc_test");
		}
		expect(logs.length).toBeGreaterThan(0);
		for (const line of logs) {
			expect(line).not.toContain("agc_test");
		}
	});

	test("an API error that repeats the key is cleaned", async () => {
		const { box, logs } = toolbox({
			failure: apiError(500, "internal", `bad header Bearer ${KEY}`),
		});
		const answer = await box.call("list_servers", {});
		expect(answer.isError).toBe(true);
		expect(answer.text).not.toContain("agc_test");
		expect(logs.join("\n")).not.toContain("agc_test");
		expect(parse(answer).cautionFields).toEqual(["detail"]);
	});

	test("common failures are explained in plain words", async () => {
		const cases: [unknown, string][] = [
			[apiError(401, "unauthorized"), "did not accept the API key"],
			[apiError(403, "forbidden"), "not allowed"],
			[apiError(404, "not_found"), "Not found"],
			[apiError(409, "agent_offline"), "asleep"],
			[apiError(429, "rate_limited"), "Too many requests"],
			[Object.assign(new Error("x"), { name: "TimeoutError" }), "in time"],
			[Object.assign(new Error("x"), { name: "ConnectionError" }), "reach"],
			[new Error("boom"), "Alchemy answered with an error"],
			["a string", "Alchemy answered with an error"],
		];
		for (const [failure, words] of cases) {
			const { box } = toolbox({ failure });
			const answer = await box.call("list_backups", { serverId: SERVER_ID });
			expect(answer.isError).toBe(true);
			expect(parse(answer).error?.message).toContain(words);
		}
	});

	test("a change without an answer is not to be repeated blindly", async () => {
		const failures = [
			Object.assign(new Error("x"), { name: "TimeoutError" }),
			Object.assign(new Error("x"), { name: "ConnectionError" }),
			apiError(524, "http_error"),
		];
		for (const failure of failures) {
			const { box } = toolbox({ failure }, { actionsEnabled: true });
			const answer = await box.call("create_backup", {
				name: "before update",
				serverId: SERVER_ID,
			});
			expect(answer.isError).toBe(true);
			const { error } = parse(answer);
			expect(error?.message).toContain("may be done or still running");
			expect(error?.next).toContain("get_activity");
			expect(JSON.stringify(error)).not.toContain("ry again");
		}
	});

	test("a long error message is cut", async () => {
		const { box } = toolbox({
			failure: apiError(500, "internal", "e".repeat(5000)),
		});
		const answer = await box.call("list_servers", {});
		expect(answer.text.length).toBeLessThan(1500);
	});
});
