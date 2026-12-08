import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnSync } from "bun";
import {
	HETZNER_NODE_STATE_DIR,
	hetznerNodeUserData,
	hetznerVolumeDevice,
} from "../src/hetzner-node-boot";
import {
	NODE_AGENT_ENV_FILE,
	NODE_AGENT_UNIT,
	NODE_DATA_ROOT,
	nodeAgentEnv,
} from "../src/node-agent-boot";
import { BASH, shellPath } from "./bash-sandbox";

/**
 * Boot of one server of a Hetzner node (`user_data`): the Volume mounted
 * (and in fstab) before the agent, the env with this server's token in a
 * root-only file, the checked bundle and a unit that needs the Volume.
 */

const NL = "\n";
const ENV = nodeAgentEnv({
	controlPlaneUrl: "https://api.example.com",
	nodeId: "65f000000000000000000002",
	role: "node",
	stateDir: HETZNER_NODE_STATE_DIR,
	token: "tok_hetzner-1",
});
const BOOT = {
	agentBundleSha256: "b".repeat(64),
	agentBundleUrl: "https://downloads.example.com/agent/agent.js",
	agentEnv: ENV,
	volumeId: 104_857,
};
/** Hetzner's limit of `user_data`. */
const USER_DATA_LIMIT = 32 * 1024;
const BASH_TIMEOUT_MS = 30_000;

const heredoc = (script: string, marker: string): string => {
	const opening = `<<'${marker}'${NL}`;
	const start = script.indexOf(opening);
	expect(start).toBeGreaterThan(-1);
	const end = script.indexOf(`${NL}${marker}${NL}`, start);
	expect(end).toBeGreaterThan(start);
	return script.slice(start + opening.length, end + 1);
};

describe("hetznerNodeUserData", () => {
	test("mounts the Volume before the agent, then writes the env and the unit", () => {
		const script = hetznerNodeUserData(BOOT);
		expect(script.startsWith("#!/bin/bash")).toBe(true);
		const device = hetznerVolumeDevice(BOOT.volumeId);
		expect(device).toBe("/dev/disk/by-id/scsi-0HC_Volume_104857");
		expect(script).toContain(
			`${device} ${NODE_DATA_ROOT} ext4 discard,nofail,defaults 0 2`
		);
		const mount = script.indexOf(`mount ${NODE_DATA_ROOT}`);
		expect(mount).toBeGreaterThan(-1);
		expect(mount).toBeLessThan(script.indexOf("agent.js.new"));
		expect(mount).toBeLessThan(script.indexOf(`cat > ${NODE_AGENT_ENV_FILE}`));
		expect(script.indexOf(`cat > ${NODE_AGENT_ENV_FILE}`)).toBeLessThan(
			script.indexOf(`systemctl enable --now ${NODE_AGENT_UNIT}`)
		);
		expect(heredoc(script, "ALCHEMYAGENTENV")).toBe(ENV);
		expect(ENV).toContain(`AGENT_STATE_DIR=${HETZNER_NODE_STATE_DIR}`);
		const unit = heredoc(script, "ALCHEMYAGENTUNIT");
		expect(unit).toContain(`RequiresMountsFor=${NODE_DATA_ROOT}`);
		expect(unit).toContain(`EnvironmentFile=${NODE_AGENT_ENV_FILE}`);
		expect(unit).not.toContain("ExecStartPre");
		// Docker and the egress policy come from the game VM steps.
		expect(script).toContain("alchemy-egress");
		expect(script.length).toBeLessThan(USER_DATA_LIMIT);
	});

	test("refuses a missing token, a bad Volume id or a bundle that is not pinned", () => {
		expect(() =>
			hetznerNodeUserData({ ...BOOT, agentEnv: "AGENT_RUNTIME=docker\n" })
		).toThrow("no token");
		for (const volumeId of [0, -1, 1.5]) {
			expect(() => hetznerNodeUserData({ ...BOOT, volumeId })).toThrow(
				"Volume id"
			);
		}
		expect(() =>
			hetznerNodeUserData({ ...BOOT, agentBundleUrl: "http://x.example/a" })
		).toThrow("https");
		expect(() =>
			hetznerNodeUserData({
				...BOOT,
				agentEnv: `${ENV}ALCHEMYAGENTENV${NL}`,
			})
		).toThrow("heredoc marker");
	});

	test(
		"the whole script parses under bash",
		() => {
			const dir = mkdtempSync(join(tmpdir(), "hetzner-node-boot-"));
			const file = join(dir, "user-data.sh");
			writeFileSync(file, hetznerNodeUserData(BOOT));
			const parsed = spawnSync([BASH, "-n", shellPath(file)], {
				stderr: "pipe",
			});
			expect(parsed.stderr.toString()).toBe("");
			expect(parsed.exitCode).toBe(0);
		},
		BASH_TIMEOUT_MS
	);
});
