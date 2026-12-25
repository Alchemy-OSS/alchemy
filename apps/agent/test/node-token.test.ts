import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AGENT_CONNECT_PATH } from "@alchemy/shared/protocol";

import { nodeTokenReader } from "../src/node-token";
import { Tunnel } from "../src/tunnel";
import { tempDir } from "./helpers";

const OLD = "old-token-123456789";
const NEW = "new-token-123456789";

// Issue #123: the agent of a node that read its old token at boot.
describe("a refused token", () => {
	let dir = "";
	let cleanup: () => Promise<void> = async () => undefined;
	const stops: (() => void)[] = [];
	beforeEach(async () => {
		({ cleanup, dir } = await tempDir());
	});
	afterEach(async () => {
		for (const stop of stops.splice(0)) {
			stop();
		}
		await cleanup();
	});

	/** A control plane that only takes the new token, and an agent with the old one. */
	function connect(refreshToken?: () => Promise<string | null>) {
		const seen: (string | null)[] = [];
		let accepted: () => void = () => undefined;
		const connected = new Promise<void>((resolve) => {
			accepted = resolve;
		});
		const server = Bun.serve({
			fetch: (req, srv) => {
				const authorization = req.headers.get("authorization");
				seen.push(authorization);
				if (authorization !== `Bearer ${NEW}`) {
					return new Response("no", { status: 401 });
				}
				return srv.upgrade(req, { data: undefined })
					? undefined
					: new Response("no", { status: 400 });
			},
			hostname: "127.0.0.1",
			port: 0,
			websocket: {
				message: () => undefined,
				open: () => accepted(),
			},
		});
		const tunnel = new Tunnel({
			buildHello: async () => ({
				agentVersion: "test",
				hostname: "h",
				protocolVersion: 1,
				publicIpv4: null,
				publicIpv6: null,
				serverId: "srv",
				state: "stopped",
				type: "hello",
			}),
			onMessage: () => undefined,
			refreshAfter: 1,
			refreshToken,
			serverId: "srv",
			token: OLD,
			url: `ws://127.0.0.1:${server.port}${AGENT_CONNECT_PATH}`,
		});
		tunnel.start();
		stops.push(() => {
			tunnel.stop();
			server.stop(true);
		});
		return { connected, seen };
	}

	test("is read again, and the agent connects with the new one", async () => {
		const agent = connect(async () => NEW);
		await agent.connected;
		expect(agent.seen).toEqual([`Bearer ${OLD}`, `Bearer ${NEW}`]);
	});

	test("stays when it cannot be read again, and the agent keeps trying", async () => {
		let reads = 0;
		const agent = connect(() => {
			reads += 1;
			return reads === 1
				? Promise.reject(new Error("no metadata"))
				: Promise.resolve(NEW);
		});
		await agent.connected;
		expect(agent.seen).toEqual([
			`Bearer ${OLD}`,
			`Bearer ${OLD}`,
			`Bearer ${NEW}`,
		]);
	});

	test("the reader runs the node's script and takes the token it wrote", async () => {
		const file = join(dir, "env");
		const script = join(dir, "node-env");
		expect(nodeTokenReader({ file, script })).toBeUndefined();
		await writeFile(
			script,
			`#!/bin/sh\nprintf 'AGENT_ROLE=game\\nAGENT_TOKEN=${NEW}\\n' > '${file}'\n`
		);
		await chmod(script, 0o755);
		expect(await nodeTokenReader({ file, script })?.()).toBe(NEW);
		await writeFile(script, "#!/bin/sh\nexit 1\n");
		expect(await nodeTokenReader({ file, script })?.()).toBeNull();
	});
});
