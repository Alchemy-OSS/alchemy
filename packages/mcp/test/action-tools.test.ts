import { describe, expect, test } from "bun:test";
import { HIDDEN, LIMITS } from "../src/safety";
import { ESC, parse, SERVER_ID, toolbox } from "./helpers";

describe("actions, when they are on", () => {
	const on = { actionsEnabled: true };

	test("power, sleep and wake call the matching route", async () => {
		const expected: Record<string, string> = {
			restart_server: "servers.restart",
			sleep_server: "servers.hibernate",
			start_server: "servers.start",
			stop_server: "servers.stop",
			wake_server: "servers.wake",
		};
		for (const [tool, route] of Object.entries(expected)) {
			const { box, calls } = toolbox({}, on);
			const answer = await box.call(tool, { serverId: SERVER_ID });
			expect(answer.isError).toBe(false);
			expect(parse(answer).data.ok).toBe(true);
			expect(calls).toEqual([[route, SERVER_ID]]);
		}
	});

	test("send_console_command sends exactly one line", async () => {
		const { box, calls } = toolbox({}, on);
		const answer = await box.call("send_console_command", {
			command: "  say Restart in 5 minutes ",
			serverId: SERVER_ID,
		});
		expect(answer.isError).toBe(false);
		expect(calls).toEqual([
			["servers.command", SERVER_ID, "say Restart in 5 minutes"],
		]);
	});

	test("send_console_command refuses line breaks, control characters and long text", async () => {
		const { box, calls } = toolbox({}, on);
		const bad = [
			"say hi\nop griefer",
			"say hi\rstop",
			`say ${ESC}[2J`,
			"   ",
			"",
			"x".repeat(LIMITS.commandChars + 1),
		];
		for (const command of bad) {
			const answer = await box.call("send_console_command", {
				command,
				serverId: SERVER_ID,
			});
			expect(answer.isError).toBe(true);
		}
		expect(calls).toEqual([]);
	});

	test("create_backup sends the name and nothing else", async () => {
		const { box, calls } = toolbox({}, on);
		const answer = await box.call("create_backup", {
			name: "Before update",
			serverId: SERVER_ID,
		});
		expect(answer.isError).toBe(false);
		expect(calls).toEqual([
			["backups.create", SERVER_ID, { name: "Before update" }],
		]);
		const extra = await box.call("create_backup", {
			name: "x",
			offsite: true,
			serverId: SERVER_ID,
		});
		expect(extra.isError).toBe(true);
		expect(calls.length).toBe(1);
	});

	test("write_file writes one text file", async () => {
		const { box, calls } = toolbox({}, on);
		const answer = await box.call("write_file", {
			content: "motd=Hi\n",
			path: "/server.properties",
			serverId: SERVER_ID,
		});
		expect(answer.isError).toBe(false);
		expect(calls).toEqual([
			["files.write", SERVER_ID, "server.properties", "motd=Hi\n"],
		]);
	});

	test("write_file refuses large content, hidden secrets and bad paths", async () => {
		const { box, calls } = toolbox({}, on);
		const bad = [
			{ content: "z".repeat(LIMITS.fileWriteBytes + 1), path: "a.txt" },
			{ content: "é".repeat(LIMITS.fileWriteBytes / 2 + 1), path: "a.txt" },
			{ content: `rcon.password=${HIDDEN}\n`, path: "server.properties" },
			{ content: "x", path: "../outside.txt" },
			{ content: "x", path: "" },
		];
		for (const args of bad) {
			const answer = await box.call("write_file", {
				...args,
				serverId: SERVER_ID,
			});
			expect(answer.isError).toBe(true);
		}
		expect(calls).toEqual([]);
	});
});
