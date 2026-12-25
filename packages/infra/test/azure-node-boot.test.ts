import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { spawnSync } from "bun";
import {
	AZURE_AGENT_ENV_SCRIPT,
	AZURE_USER_DATA_URL,
	azureNodeCustomData,
} from "../src/azure-node-boot";
import {
	NODE_AGENT_DIR,
	NODE_AGENT_ENV_FILE,
	NODE_AGENT_UNIT,
	NODE_DATA_ROOT,
	nodeAgentEnv,
} from "../src/node-agent-boot";
import { BASH, bashSandbox, shellPath } from "./bash-sandbox";

/**
 * Boot of an Azure node: the agent env (the VM's userData, rotated before
 * each start), the first-boot script (customData) with its checked bundle
 * install, and the env script the agent unit runs before each start. The
 * shell parts run under bash with stub commands (bash-sandbox.ts).
 */

const NL = "\n";
const SHA = "a".repeat(64);
const BOOT = {
	agentBundleSha256: SHA,
	agentBundleUrl: "https://downloads.example.com/agent/agent.js",
	authorizedKeys: [
		"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOperatorKey ops@example",
	],
};
const ENV = {
	controlPlaneUrl: "https://api.example.com",
	nodeId: "65f000000000000000000001",
	token: "tok_abc-DEF.123",
};
/** A bash run on Windows (Git's bash) can take seconds. */
const BASH_TIMEOUT_MS = 30_000;
/** `install -d -m 700` as a plain mkdir: Git's bash on Windows cannot chmod a folder. */
const INSTALL_STUB = 'for last; do :; done; mkdir -p "$last"';

const AGENT_LINE = /^AGENT_[A-Z0-9_]+=/;
const TOKEN_REFUSED = /unexpected characters \(AGENT_TOKEN\)/;
const URL_REFUSED = /AGENT_CONTROL_PLANE_URL/;
const TOKEN_LINE = /^AGENT_TOKEN=/m;
const HTTPS_REFUSED = /https/;
const SHA_REFUSED = /sha256/;
const SHEBANG = /^#!.*\n/;

/** The text of the heredoc `<<'<marker>'` (up to its closing marker line). */
const heredoc = (script: string, marker: string): string => {
	const opening = `<<'${marker}'${NL}`;
	const start = script.indexOf(opening);
	expect(start).toBeGreaterThan(-1);
	const end = script.indexOf(`${NL}${marker}${NL}`, start);
	expect(end).toBeGreaterThan(start);
	return script.slice(start + opening.length, end + 1);
};

/** A file's text, or null when it does not exist. */
const readOrNull = (path: string): string | null => {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return null;
	}
};

describe("nodeAgentEnv", () => {
	test("AGENT_* lines with the node id, the token and docker", () => {
		const env = nodeAgentEnv(ENV);
		const lines = env.trimEnd().split(NL);
		expect(env.endsWith(NL)).toBe(true);
		expect(lines).toContain("AGENT_CONTROL_PLANE_URL=https://api.example.com");
		expect(lines).toContain(`AGENT_SERVER_ID=${ENV.nodeId}`);
		expect(lines).toContain(`AGENT_TOKEN=${ENV.token}`);
		expect(lines).toContain("AGENT_RUNTIME=docker");
		expect(lines).toContain("AGENT_REQUIRE_IMAGE_DIGEST=true");
		// No Hetzner metadata lookup on Azure.
		expect(lines).toContain("AGENT_METADATA_URL=");
		for (const line of lines) {
			expect(line).toMatch(AGENT_LINE);
		}
	});

	test("refuses values that could inject a line or shell syntax", () => {
		for (const token of [
			`a${NL}AGENT_RUNTIME=process`,
			"a b",
			"$(id)",
			"a'b",
		]) {
			expect(() => nodeAgentEnv({ ...ENV, token })).toThrow(TOKEN_REFUSED);
		}
		expect(() =>
			nodeAgentEnv({
				...ENV,
				controlPlaneUrl: `https://x.example${NL}EVIL=1`,
			})
		).toThrow(URL_REFUSED);
		// The error names the variable, never the value.
		expect(() => nodeAgentEnv({ ...ENV, token: "secret value" })).not.toThrow(
			"secret value"
		);
	});
});

describe("azureNodeCustomData", () => {
	test("installs the checked bundle, the env script and the unit", () => {
		const script = azureNodeCustomData(BOOT);
		expect(script.startsWith("#!/bin/bash")).toBe(true);
		expect(script).toContain(BOOT.agentBundleUrl);
		expect(script).toContain(`${SHA}  ${NODE_AGENT_DIR}/agent.js.new`);
		expect(script).toContain(`systemctl enable --now ${NODE_AGENT_UNIT}`);
		expect(script).toContain(BOOT.authorizedKeys[0] as string);
		// Docker and the egress policy come from the game VM steps.
		expect(script).toContain("alchemy-egress");
		// System updates never restart the agent: that would stop the game.
		expect(heredoc(script, "ALCHEMYNEEDRESTART")).toContain(
			"$nrconf{override_rc}->{qr(^alchemy-agent)} = 0;"
		);
		const unit = heredoc(script, "ALCHEMYAGENTUNIT");
		expect(unit).toContain(`ExecStartPre=${AZURE_AGENT_ENV_SCRIPT}`);
		// Optional ("-"): systemd loads env files before ExecStartPre too, and
		// on the first boot the pre step has not written it yet.
		expect(unit).toContain(`EnvironmentFile=-${NODE_AGENT_ENV_FILE}\n`);
		expect(unit.indexOf(`ExecStartPre=${AZURE_AGENT_ENV_SCRIPT}`)).toBeLessThan(
			unit.indexOf("EnvironmentFile=")
		);
		expect(unit).toContain(
			`ExecStart=/usr/local/bin/bun ${NODE_AGENT_DIR}/agent.js`
		);
	});

	test("the game's user can pass through the data root, and only that", () => {
		const script = azureNodeCustomData(BOOT);
		expect(script).toContain(`install -d -m 711 ${NODE_DATA_ROOT}\n`);
		expect(script).toContain(
			`install -d -m 700 ${NODE_DATA_ROOT}/data ${NODE_DATA_ROOT}/backups\n`
		);
	});

	test("no token in the first-boot script (it cannot be rotated there)", () => {
		const script = azureNodeCustomData(BOOT);
		// Only the env script's check for a token line names the variable.
		expect(script).not.toMatch(TOKEN_LINE);
		expect(script).not.toContain(ENV.token);
	});

	test("refuses a plain-http bundle or a malformed checksum", () => {
		expect(() =>
			azureNodeCustomData({ ...BOOT, agentBundleUrl: "http://x.example/a.js" })
		).toThrow(HTTPS_REFUSED);
		expect(() =>
			azureNodeCustomData({ ...BOOT, agentBundleSha256: "abc" })
		).toThrow(SHA_REFUSED);
	});

	test(
		"the whole script parses under bash",
		() => {
			const dir = mkdtempSync(join(tmpdir(), "azure-node-boot-"));
			const file = join(dir, "custom-data.sh");
			writeFileSync(file, azureNodeCustomData(BOOT));
			const parsed = spawnSync([BASH, "-n", shellPath(file)], {
				stderr: "pipe",
			});
			expect(parsed.stderr.toString()).toBe("");
			expect(parsed.exitCode).toBe(0);
		},
		BASH_TIMEOUT_MS
	);
});

describe("the bundle install (first boot)", () => {
	const BUNDLE = `console.log('agent');${NL}`;
	const BUNDLE_SHA = createHash("sha256").update(BUNDLE).digest("hex");

	/** The agent section with its folders moved into the sandbox; curl serves `bundle`. */
	const runInstall = (bundle: string) => {
		const box = bashSandbox();
		const root = shellPath(box.dir);
		const script = azureNodeCustomData({
			...BOOT,
			agentBundleSha256: BUNDLE_SHA,
		});
		const section = script
			.slice(
				script.indexOf("# Alchemy agent:"),
				script.indexOf(`cat > ${AZURE_AGENT_ENV_SCRIPT}`)
			)
			.replaceAll(NODE_AGENT_DIR, `${root}/opt/agent`)
			.replaceAll(NODE_DATA_ROOT, `${root}/node`);
		const served = join(box.dir, "bundle.js");
		writeFileSync(served, bundle);
		box.stub(
			"curl",
			[
				'out=""',
				'while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done',
				`cp ${shellPath(served)} "$out"`,
			].join(NL)
		);
		box.stub("install", INSTALL_STUB);
		const run = box.run(["(", section, "echo REACHED_END", ")"].join(NL));
		return {
			installed: readOrNull(join(box.dir, "opt", "agent", "agent.js")),
			run,
		};
	};

	test(
		"a bundle with the pinned sha256 is installed",
		() => {
			const { installed, run } = runInstall(BUNDLE);
			expect(run.exitCode).toBe(0);
			expect(installed).toBe(BUNDLE);
			expect(run.stdout).toContain("REACHED_END");
		},
		BASH_TIMEOUT_MS
	);

	test(
		"a bundle that does not match stops the boot script, nothing installed",
		() => {
			const { installed, run } = runInstall(`tampered${NL}`);
			expect(run.exitCode).toBe(1);
			expect(installed).toBeNull();
			expect(run.stdout).toContain("sha256 mismatch");
			expect(run.stdout).not.toContain("REACHED_END");
		},
		BASH_TIMEOUT_MS
	);
});

describe("the env script (ExecStartPre)", () => {
	/** The env script with its paths moved into the sandbox; curl serves `userData`. */
	const runEnvScript = (userData: string) => {
		const box = bashSandbox();
		const envFile = `${shellPath(box.dir)}/etc/alchemy-agent/env`;
		const script = heredoc(azureNodeCustomData(BOOT), "ALCHEMYNODEENV")
			.replaceAll(NODE_AGENT_ENV_FILE, envFile)
			.replace(SHEBANG, "");
		const served = join(box.dir, "user-data.b64");
		writeFileSync(served, Buffer.from(userData).toString("base64"));
		box.stub(
			"curl",
			[
				`echo "curl $*" >> ${shellPath(box.calls)}`,
				`cat ${shellPath(served)}`,
			].join(NL)
		);
		box.stub("install", INSTALL_STUB);
		const run = box.run(["(", script, ")"].join(NL));
		return {
			env: readOrNull(join(box.dir, "etc", "alchemy-agent", "env")),
			run,
		};
	};

	test(
		"writes the AGENT_* lines of the userData, from the metadata service",
		() => {
			const { env, run } = runEnvScript(nodeAgentEnv(ENV));
			expect(run.exitCode).toBe(0);
			expect(env).toBe(nodeAgentEnv(ENV));
			expect(run.calls.join(NL)).toContain(AZURE_USER_DATA_URL);
			expect(run.calls.join(NL)).toContain("Metadata:true");
		},
		BASH_TIMEOUT_MS
	);

	test(
		"drops anything that is not a well-formed AGENT_* line",
		() => {
			const userData = [
				`AGENT_TOKEN=${ENV.token}`,
				"PATH=/tmp/evil",
				"AGENT_X=$(reboot)",
				"AGENT_Y=a b",
				"LD_PRELOAD=/tmp/x.so",
				"",
			].join(NL);
			const { env, run } = runEnvScript(userData);
			expect(run.exitCode).toBe(0);
			expect(env).toBe(`AGENT_TOKEN=${ENV.token}${NL}`);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"fails (the agent does not start) when the userData has no token",
		() => {
			const { env, run } = runEnvScript(`AGENT_RUNTIME=docker${NL}`);
			expect(run.exitCode).not.toBe(0);
			expect(env).toBeNull();
		},
		BASH_TIMEOUT_MS
	);
});
