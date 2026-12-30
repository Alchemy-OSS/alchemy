import { describe, expect, test } from "bun:test";
import { ACTION_TOOLS } from "../src/action-tools";
import { NEXT_BY_CODE } from "../src/errors";
import { ROUTE_TOOL_SPECS } from "../src/generated/tools";
import { READ_TOOLS } from "../src/read-tools";
import { HIDDEN } from "../src/safety";
import { apiError, KEY, parse, SERVER_ID, toolbox } from "./helpers";

/** A tool name in a hint: snake_case words. */
const TOOL_NAME = /\b[a-z]+(?:_[a-z]+)+\b/g;

const ESC = String.fromCharCode(27);
const BACKUP_ID = "bk_20261130";
const SIGNING_SECRET = "whsec_live_9f8e7d6c5b4a";
const on = { actionsEnabled: true };
const buying = { actionsEnabled: true, purchasesEnabled: true };

describe("generated route tools", () => {
	test("send the fixed method and path with the arguments split into path, query and body", async () => {
		const { box, calls } = toolbox({}, on);
		const deleted = await box.call("delete_backup", {
			backupId: BACKUP_ID,
			scope: "local",
			serverId: SERVER_ID,
		});
		expect(deleted.isError).toBe(false);
		const schedule = await box.call("create_schedule", {
			cron: "0 4 * * *",
			name: "Nightly restart",
			serverId: SERVER_ID,
			steps: [{ action: "restart", type: "power" }],
		});
		expect(schedule.isError).toBe(false);
		expect(calls).toEqual([
			[
				"json",
				"DELETE",
				"/api/servers/{id}/backups/{backupId}",
				{
					body: undefined,
					params: { backupId: BACKUP_ID, id: SERVER_ID },
					query: { scope: "local" },
				},
			],
			[
				"json",
				"POST",
				"/api/servers/{id}/schedules",
				{
					body: {
						cron: "0 4 * * *",
						name: "Nightly restart",
						steps: [{ action: "restart", type: "power" }],
					},
					params: { id: SERVER_ID },
					query: {},
				},
			],
		]);
	});

	test("sends the idempotency key of a create as the header, not in the body", async () => {
		const { box, calls } = toolbox({}, buying);
		const input = {
			gameId: "tf2",
			location: "fsn1",
			name: "Frag night",
			planId: "ember",
		};
		await box.call("create_server", { ...input, idempotencyKey: "frag-0001" });
		await box.call("create_server", input);
		const requests = calls.map((call) => call[3]);
		expect(requests).toEqual([
			{
				body: input,
				headers: { "Idempotency-Key": "frag-0001" },
				params: {},
				query: {},
			},
			{ body: input, params: {}, query: {} },
		]);
		// The API takes 8 characters or more: refused before anything is sent.
		const short = await box.call("create_server", {
			...input,
			idempotencyKey: "frag",
		});
		expect(parse(short).error?.code).toBe("bad_arguments");
		expect(calls).toHaveLength(2);
	});

	test("a route with a body sends an empty object when no field is given", async () => {
		const { box, calls } = toolbox({}, on);
		await box.call("reinstall_server", { serverId: SERVER_ID });
		expect(calls[0]?.[3]).toEqual({
			body: {},
			params: { id: SERVER_ID },
			query: {},
		});
	});

	test("refuses path values that could leave their place in the URL", async () => {
		const { box, calls } = toolbox({}, on);
		for (const backupId of ["..", ".", "a/b", "a\\b", "x\ny"]) {
			const answer = await box.call("restore_backup", {
				backupId,
				serverId: SERVER_ID,
			});
			expect(answer.isError).toBe(true);
			expect(parse(answer).error?.code).toBe("bad_arguments");
		}
		const badServer = await box.call("list_worlds", { serverId: "../account" });
		expect(parse(badServer).error?.code).toBe("bad_arguments");
		expect(calls).toEqual([]);
	});

	test("refuses arguments the route does not take, such as a free trial or a captcha", async () => {
		const { box, calls } = toolbox({}, buying);
		const answer = await box.call("create_server", {
			gameId: "tf2",
			location: "fsn1",
			name: "Frag night",
			planId: "ember",
			trial: true,
			turnstileToken: "x",
		});
		expect(answer.isError).toBe(true);
		expect(parse(answer).error?.code).toBe("bad_arguments");
		const update = await box.call("update_server", {
			serverId: SERVER_ID,
			staticIp: true,
		});
		expect(update.isError).toBe(true);
		expect(calls).toEqual([]);
	});

	test("answers are cleaned: secret-looking fields and variables hidden, text marked as untrusted", async () => {
		const { box } = toolbox(
			{
				routeAnswer: {
					name: `Friends${ESC}[31m SMP`,
					note: `key is ${KEY}`,
					rconPassword: "hunter2",
					variables: { MOTD: "Hello", SRCDS_RCONPW: "hunter2" },
					webhookToken: "tok_abcdef",
				},
			},
			on
		);
		const answer = await box.call("update_server", {
			name: "Friends SMP",
			serverId: SERVER_ID,
		});
		expect(answer.isError).toBe(false);
		const parsed = parse(answer);
		expect(parsed.cautionFields).toEqual(["result"]);
		expect(parsed.data.result).toEqual({
			name: "Friends SMP",
			note: `key is ${HIDDEN}`,
			rconPassword: HIDDEN,
			variables: { MOTD: HIDDEN, SRCDS_RCONPW: HIDDEN },
			webhookToken: HIDDEN,
		});
		expect(answer.text).not.toContain("hunter2");
		expect(answer.text).not.toContain("agc_test");
	});

	test("long lists are cut and say so", async () => {
		const { box } = toolbox({
			routeAnswer: { worlds: Array.from({ length: 150 }, (_, i) => `w${i}`) },
		});
		const parsed = parse(
			await box.call("list_worlds", { serverId: SERVER_ID })
		);
		expect(parsed.data.result.worlds.length).toBe(100);
		expect(parsed.data.note).toContain("cut");
	});
});

describe("secrets shown once", () => {
	test("a secret field is shown in its own answer, then never again and never logged", async () => {
		const state = {
			routeAnswer: {
				channel: { id: "ch1", kind: "webhook" },
				signingSecret: SIGNING_SECRET,
			} as unknown,
		};
		const { box, logs } = toolbox(state, on);
		const created = await box.call("create_notification_channel", {
			events: ["server.crashed"],
			kind: "webhook",
			serverId: SERVER_ID,
			target: "https://hooks.example.com/alchemy",
		});
		expect(created.isError).toBe(false);
		const parsed = parse(created);
		expect(parsed.data.result.signingSecret).toBe(SIGNING_SECRET);
		expect(parsed.data.secretNote).toContain("only this once");
		// The fake answers every later call with the same object.
		const again = await box.call("list_notification_channels", {
			serverId: SERVER_ID,
		});
		expect(again.text).not.toContain(SIGNING_SECRET);
		expect(parse(again).data.result.signingSecret).toBe(HIDDEN);
		const echo = await box.call("list_worlds", { serverId: "not-an-id" });
		expect(echo.isError).toBe(true);
		expect(logs.length).toBeGreaterThan(0);
		for (const line of logs) {
			expect(line).not.toContain(SIGNING_SECRET);
		}
	});

	test("an API error that repeats a shown secret is cleaned in the answer and the log", async () => {
		const { box, logs, state } = toolbox(
			{
				routeAnswer: {
					channel: { id: "ch1" },
					signingSecret: SIGNING_SECRET,
				},
			},
			on
		);
		const input = {
			events: ["server.crashed"],
			kind: "webhook",
			serverId: SERVER_ID,
			target: "https://hooks.example.com/alchemy",
		};
		expect((await box.call("create_notification_channel", input)).isError).toBe(
			false
		);
		state.failure = apiError(500, "internal", `bad secret ${SIGNING_SECRET}`);
		const answer = await box.call("create_notification_channel", input);
		expect(answer.isError).toBe(true);
		expect(answer.text).not.toContain(SIGNING_SECRET);
		expect(logs.length).toBe(1);
		expect(logs[0]).toContain(HIDDEN);
		expect(logs[0]).not.toContain(SIGNING_SECRET);
	});

	test("other answer fields that look secret stay hidden", async () => {
		const { box } = toolbox(
			{
				routeAnswer: {
					invite: { id: "i1" },
					inviteUrl: "https://x.example/invite/abc123",
					token: "t0k3n_value",
				},
			},
			{ actionsEnabled: true }
		);
		const parsed = parse(
			await box.call("invite_member", {
				email: "friend@example.com",
				permissions: ["console.read"],
				serverId: SERVER_ID,
			})
		);
		expect(parsed.data.result.inviteUrl).toBe(
			"https://x.example/invite/abc123"
		);
		expect(parsed.data.result.token).toBe(HIDDEN);
	});
});

describe("settings gate the generated tools", () => {
	test("actions are refused without ALCHEMY_MCP_ACTIONS and the API is not called", async () => {
		const { box, calls } = toolbox();
		const answer = await box.call("delete_server", { serverId: SERVER_ID });
		expect(answer.isError).toBe(true);
		expect(parse(answer).error?.code).toBe("actions_off");
		expect(calls).toEqual([]);
	});

	test("purchases are refused without ALCHEMY_MCP_PURCHASES, even with actions on", async () => {
		const { box, calls } = toolbox({}, on);
		for (const [name, args] of [
			["change_plan", { planId: "blaze", serverId: SERVER_ID }],
			["reopen_checkout", { serverId: SERVER_ID }],
		] as const) {
			const answer = await box.call(name, args);
			expect(answer.isError).toBe(true);
			expect(parse(answer).error?.code).toBe("purchases_off");
			expect(parse(answer).error?.message).toContain("ALCHEMY_MCP_PURCHASES=1");
		}
		expect(calls).toEqual([]);
	});

	test("purchases are refused with ALCHEMY_MCP_PURCHASES but actions off", async () => {
		const { box, calls } = toolbox({}, { purchasesEnabled: true });
		const answer = await box.call("change_plan", {
			planId: "blaze",
			serverId: SERVER_ID,
		});
		expect(parse(answer).error?.code).toBe("actions_off");
		expect(calls).toEqual([]);
	});

	test("with both settings a purchase tool calls its route", async () => {
		const { box, calls } = toolbox({}, buying);
		const answer = await box.call("change_plan", {
			planId: "blaze",
			serverId: SERVER_ID,
		});
		expect(answer.isError).toBe(false);
		expect(calls).toEqual([
			[
				"json",
				"POST",
				"/api/servers/{id}/plan",
				{ body: { planId: "blaze" }, params: { id: SERVER_ID }, query: {} },
			],
		]);
	});
});

describe("errors an agent can act on", () => {
	function failWith(failure: unknown) {
		return toolbox({ failure }, buying).box.call("change_plan", {
			planId: "blaze",
			serverId: SERVER_ID,
		});
	}

	test("the API's code is kept and the API's own next step wins", async () => {
		const failure = Object.assign(apiError(409, "plan_unavailable"), {
			details: { next: "Pick a plan from get_plan_availability." },
		});
		const { error } = parse(await failWith(failure));
		expect(error?.code).toBe("plan_unavailable");
		expect(error?.next).toBe("Pick a plan from get_plan_availability.");
	});

	test("approval_required carries the link for the user and says what to do", async () => {
		const failure = Object.assign(apiError(402, "approval_required"), {
			details: { approvalUrl: "https://panel.example.com/approve/p_1" },
		});
		const { error } = parse(await failWith(failure));
		expect(error?.code).toBe("approval_required");
		expect(error?.link).toBe("https://panel.example.com/approve/p_1");
		expect(error?.next).toContain("approve");
	});

	test("a link that is not https is never passed on", async () => {
		const failure = Object.assign(apiError(402, "approval_required"), {
			details: { approvalUrl: "javascript:alert(1)" },
		});
		expect(parse(await failWith(failure)).error?.link).toBeUndefined();
	});

	test("known codes and statuses get a next step, others only a code", async () => {
		expect(
			parse(await failWith(apiError(409, "agent_offline"))).error?.next
		).toContain("wake_server");
		expect(
			parse(await failWith(apiError(404, "server_missing"))).error?.next
		).toContain("list_servers");
		const plain = parse(await failWith(apiError(500, "internal"))).error;
		expect(plain?.code).toBe("internal");
		expect(plain?.next).toBeUndefined();
		const timeout = parse(
			await failWith(Object.assign(new Error("x"), { name: "TimeoutError" }))
		).error;
		expect(timeout?.code).toBe("timeout");
		expect(parse(await failWith("a string")).error?.code).toBe("error");
	});
});

describe("next steps name real tools", () => {
	test("every tool a hint names is offered by this server", () => {
		const tools = new Set([
			...ROUTE_TOOL_SPECS.map((tool) => tool.name),
			...READ_TOOLS.map((tool) => tool.name),
			...ACTION_TOOLS.map((tool) => tool.name),
		]);
		const named = Object.values(NEXT_BY_CODE).flatMap(
			(hint) => hint.match(TOOL_NAME) ?? []
		);
		expect(named.length).toBeGreaterThan(0);
		expect(named.filter((name) => !tools.has(name))).toEqual([]);
	});
});
