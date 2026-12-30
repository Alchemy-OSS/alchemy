import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

/**
 * The CLI as a script or an AI agent runs it: a child process whose stdout
 * is a pipe, not a terminal. The API is a fake on 127.0.0.1 in this test
 * process; nothing leaves the machine.
 */

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const KEY = "agc_test_0123456789abcdefghijklmnopqrstuvwxyzABCDEF";
const SERVER_ID = "64f0c0ffee0123456789abcd";
const APPROVAL_URL = "https://alchemy.test/approve/7";

const SERVER = {
	connectAddress: "play.test:25565",
	id: SERVER_ID,
	name: "Survival",
	planId: "small",
	slug: "survival",
	status: "active",
	subdomain: "survival",
};

let api: ReturnType<typeof Bun.serve>;
/** Path and query of every request, in order. */
const requests: string[] = [];
/** The game's state in each answer of the single server; the last one stays. */
let powerStates = ["running"];

beforeAll(() => {
	api = Bun.serve({
		fetch(request) {
			const { pathname, search } = new URL(request.url);
			requests.push(pathname + search);
			if (request.headers.get("authorization") !== `Bearer ${KEY}`) {
				return Response.json(
					{ error: { code: "unauthorized", message: "Bad key" } },
					{ status: 401 }
				);
			}
			if (pathname === "/api/servers") {
				return Response.json({ servers: [SERVER] });
			}
			if (pathname === `/api/servers/${SERVER_ID}/wake`) {
				return Response.json({ ...SERVER, status: "waking" });
			}
			if (pathname === `/api/servers/${SERVER_ID}`) {
				const [powerState] = powerStates;
				if (powerStates.length > 1) {
					powerStates = powerStates.slice(1);
				}
				return Response.json({ ...SERVER, powerState });
			}
			if (pathname === `/api/servers/${SERVER_ID}/console`) {
				return Response.json({ lines: ["Done"] });
			}
			if (pathname === `/api/servers/${SERVER_ID}/plan`) {
				return Response.json(
					{
						error: {
							code: "approval_required",
							details: { approvalUrl: APPROVAL_URL },
							message: "The owner must approve this plan change",
						},
					},
					{ status: 402 }
				);
			}
			return Response.json(
				{ error: { code: "not_found", message: "No such route" } },
				{ status: 404 }
			);
		},
		hostname: "127.0.0.1",
		port: 0,
	});
});

afterAll(() => {
	api.stop(true);
});

/** Only what the child needs to start; never the developer's own settings. */
function childEnv(extra: Record<string, string>): Record<string, string> {
	const env: Record<string, string> = {};
	for (const name of ["PATH", "Path", "SystemRoot", "TEMP", "TMP", "HOME"]) {
		const value = process.env[name];
		if (value !== undefined) {
			env[name] = value;
		}
	}
	return { ...env, ...extra };
}

async function cli(args: string[], env: Record<string, string> = {}) {
	const child = Bun.spawn([process.execPath, CLI, ...args], {
		env: childEnv(env),
		stderr: "pipe",
		stdout: "pipe",
	});
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { code, stderr, stdout };
}

function withApi(key = KEY): Record<string, string> {
	return {
		ALCHEMY_API_KEY: key,
		ALCHEMY_API_URL: `http://127.0.0.1:${api.port}`,
	};
}

describe("the CLI for scripts and agents", () => {
	test("the help documents every exit code", async () => {
		const { code, stdout } = await cli(["--help"]);
		expect(code).toBe(0);
		expect(stdout).toContain("Exit codes:");
		for (const line of [
			"0  Done",
			"1  The API refused",
			"2  Wrong command line",
			"3  A person must approve or pay first",
		]) {
			expect(stdout).toContain(line);
		}
	});

	test("output is JSON when stdout is not a terminal", async () => {
		const { code, stdout } = await cli(["servers"], withApi());
		expect(code).toBe(0);
		expect(JSON.parse(stdout)).toEqual([SERVER]);
	});

	test("a missing setting is a usage error: exit 2, one JSON error, nothing sent", async () => {
		const { code, stdout } = await cli(["servers"]);
		expect(code).toBe(2);
		const { error } = JSON.parse(stdout);
		expect(error.code).toBe("usage_error");
		expect(error.message).toContain("ALCHEMY_API_URL");
		expect(error.next).toContain("--help");
	});

	test("an unknown option, a missing command or an unknown command is exit 2", async () => {
		for (const args of [["servers", "--nope"], [], ["fly"]]) {
			const { code, stdout } = await cli(args, withApi());
			expect(code).toBe(2);
			expect(JSON.parse(stdout).error.code).toBe("usage_error");
		}
	});

	test("an answer that needs approval is exit 3 with the link", async () => {
		const { code, stdout } = await cli(
			["plan", "survival", "large", "--json"],
			withApi()
		);
		expect(code).toBe(3);
		expect(JSON.parse(stdout).error).toMatchObject({
			code: "approval_required",
			link: APPROVAL_URL,
		});
	});

	test("any other API error is exit 1 with the API's code", async () => {
		const refused = await cli(["servers"], withApi("agc_wrong_key_000000"));
		expect(refused.code).toBe(1);
		expect(JSON.parse(refused.stdout).error.code).toBe("unauthorized");
	});

	test("a line count the API would refuse is exit 2 and nothing is sent (#281)", async () => {
		requests.length = 0;
		const wrong = ["5001", "0", "abc", "10x", "1.5"];
		const answers = await Promise.all(
			wrong.map((count) => cli(["logs", "survival", "-n", count], withApi()))
		);
		for (const { code, stdout } of answers) {
			expect(code).toBe(2);
			const { error } = JSON.parse(stdout);
			expect(error.code).toBe("usage_error");
			expect(error.message).toContain("from 1 to 5000");
		}
		expect(requests).toEqual([]);

		const most = await cli(["logs", "survival", "-n", "5000"], withApi());
		expect(most.code).toBe(0);
		expect(requests).toContain(`/api/servers/${SERVER_ID}/console?lines=5000`);
	}, 20_000);

	test("wake --wait returns when the game runs, not when the machine is up (#279)", async () => {
		powerStates = ["starting", "running"];
		const { code, stdout } = await cli(
			["wake", "survival", "--wait"],
			withApi()
		);
		expect(code).toBe(0);
		expect(JSON.parse(stdout)).toMatchObject({
			powerState: "running",
			status: "active",
		});
	}, 20_000);

	test("a server name that matches nothing is exit 2", async () => {
		const missing = await cli(["status", "creative"], withApi());
		expect(missing.code).toBe(2);
		expect(JSON.parse(missing.stdout).error.message).toContain(
			'No server matches "creative"'
		);
	});
});
