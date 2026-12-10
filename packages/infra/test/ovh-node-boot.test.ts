import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnSync } from "bun";
import {
	NODE_AGENT_ENV_FILE,
	NODE_AGENT_UNIT,
	NODE_DATA_ROOT,
	nodeAgentEnv,
} from "../src/node-agent-boot";
import { OVH_INBOUND_SCRIPT_PATH, OVH_INBOUND_UNIT } from "../src/ovh-inbound";
import {
	OVH_NODE_STATE_DIR,
	ovhNodeUserData,
	ovhVolumeDevice,
} from "../src/ovh-node-boot";
import { BASH, shellPath } from "./bash-sandbox";

/**
 * Boot of one OVH instance (user data): the inbound filter first, then the
 * volume mounted (and in fstab, formatted only while blank) before the
 * agent, the env with this instance's token in a root-only file, the
 * checked bundle and a unit that needs the volume and the filter.
 */

const NL = "\n";
const VOLUME_ID = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const ENV = nodeAgentEnv({
	controlPlaneUrl: "https://api.example.com",
	nodeId: "65f000000000000000000003",
	role: "node",
	stateDir: OVH_NODE_STATE_DIR,
	token: "tok_ovh-1",
});
const BOOT = {
	agentBundleSha256: "b".repeat(64),
	agentBundleUrl: "https://downloads.example.com/agent/agent.js",
	agentEnv: ENV,
	inbound: [
		{
			ipv6Everyone: false,
			port: 7980,
			protocol: "tcp" as const,
			sources: ["198.51.100.7/32"],
		},
	],
	volumeId: VOLUME_ID,
};
/** Nova's limit of base64 user data. */
const USER_DATA_LIMIT = 65_535;
const BASH_TIMEOUT_MS = 30_000;

const heredoc = (script: string, marker: string): string => {
	const opening = `<<'${marker}'${NL}`;
	const start = script.indexOf(opening);
	expect(start).toBeGreaterThan(-1);
	const end = script.indexOf(`${NL}${marker}${NL}`, start);
	expect(end).toBeGreaterThan(start);
	return script.slice(start + opening.length, end + 1);
};

describe("ovhNodeUserData", () => {
	test("filter, then the volume, then the env and the unit", () => {
		const script = ovhNodeUserData(BOOT);
		expect(script.startsWith("#!/bin/bash")).toBe(true);
		const device = ovhVolumeDevice(VOLUME_ID);
		expect(device).toBe("/dev/disk/by-id/virtio-0f1e2d3c-4b5a-6978-8");
		expect(script).toContain(
			`${device} ${NODE_DATA_ROOT} ext4 discard,nofail,defaults 0 2`
		);
		// A volume with a filesystem is never formatted again.
		expect(script).toContain(`if ! blkid ${device}`);
		const filter = script.indexOf(`if ! ${OVH_INBOUND_SCRIPT_PATH}; then`);
		const mount = script.indexOf(`mount ${NODE_DATA_ROOT}`);
		const env = script.indexOf(`cat > ${NODE_AGENT_ENV_FILE}`);
		expect(filter).toBeGreaterThan(script.indexOf("alchemy-egress"));
		expect(filter).toBeLessThan(mount);
		expect(mount).toBeLessThan(script.indexOf("agent.js.new"));
		expect(mount).toBeLessThan(env);
		expect(env).toBeLessThan(
			script.indexOf(`systemctl enable --now ${NODE_AGENT_UNIT}`)
		);
		expect(script).toContain(`systemctl enable ${OVH_INBOUND_UNIT}`);
		expect(heredoc(script, "ALCHEMYAGENTENV")).toBe(ENV);
		expect(ENV).toContain(`AGENT_STATE_DIR=${OVH_NODE_STATE_DIR}`);
		const unit = heredoc(script, "ALCHEMYAGENTUNIT");
		expect(unit).toContain(`RequiresMountsFor=${NODE_DATA_ROOT}`);
		expect(unit).toContain(`ExecStartPre=${OVH_INBOUND_SCRIPT_PATH}`);
		expect(unit).toContain(`EnvironmentFile=${NODE_AGENT_ENV_FILE}`);
		expect(Buffer.from(script).toString("base64").length).toBeLessThan(
			USER_DATA_LIMIT
		);
	});

	test("refuses a missing token, a bad volume id or a bundle that is not pinned", () => {
		expect(() =>
			ovhNodeUserData({ ...BOOT, agentEnv: "AGENT_RUNTIME=docker\n" })
		).toThrow("no token");
		for (const volumeId of [
			"",
			"short",
			"a b c d e f g h",
			"$(reboot)-volume",
		]) {
			expect(() => ovhNodeUserData({ ...BOOT, volumeId })).toThrow("volume id");
		}
		expect(() =>
			ovhNodeUserData({ ...BOOT, agentBundleUrl: "http://x.example/a" })
		).toThrow("https");
	});

	test(
		"the whole script parses under bash",
		() => {
			const dir = mkdtempSync(join(tmpdir(), "ovh-node-boot-"));
			const file = join(dir, "user-data.sh");
			writeFileSync(file, ovhNodeUserData(BOOT));
			const parsed = spawnSync([BASH, "-n", shellPath(file)], {
				stderr: "pipe",
			});
			expect(parsed.stderr.toString()).toBe("");
			expect(parsed.exitCode).toBe(0);
		},
		BASH_TIMEOUT_MS
	);
});
