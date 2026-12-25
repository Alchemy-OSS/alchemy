import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
	AGENT_UPDATE_MARK,
	agentGuardSet,
	agentUpdateOutcome,
	azureAgentGuardScript,
	azureAgentUpdateScript,
} from "../src/azure-agent-update";
import {
	NEEDRESTART_CONF_DIR,
	NODE_AGENT_DIR,
	NODE_AGENT_UNIT,
	NODE_DATA_ROOT,
} from "../src/node-agent-boot";
import { bashSandbox, shellPath } from "./bash-sandbox";

/**
 * Issue #123: the agent update of an Azure node that exists, run under bash
 * with stub commands. The pinned bundle replaces another one, a wrong
 * download never does, and only a finished script says its outcome.
 */

const NL = "\n";
const OLD = `console.log('old agent');${NL}`;
const NEW = `console.log('new agent');${NL}`;
const BUNDLE_URL = "https://downloads.example.com/agent/agent.js";
const HTTPS_REFUSED = /https/;
/** A bash run on Windows (Git's bash) can take seconds. */
const BASH_TIMEOUT_MS = 30_000;

const sha256 = (text: string): string =>
	createHash("sha256").update(text).digest("hex");

const OPTIONS = {
	agentBundleSha256: sha256(NEW),
	agentBundleUrl: BUNDLE_URL,
	restart: true,
};

/** Run the update on a node with agent `installed`; the URL serves `served`. */
const runUpdate = (
	installed: string,
	served = NEW,
	options: { restart?: boolean; restartFails?: boolean } = {}
) => {
	const box = bashSandbox();
	const root = shellPath(box.dir);
	const agentDir = join(box.dir, "opt", "agent");
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "agent.js"), installed);
	writeFileSync(join(box.dir, "bundle.js"), served);
	const calls = shellPath(box.calls);
	box.stub(
		"curl",
		[
			`echo "curl" >> "${calls}"`,
			'out=""',
			'while [ $# -gt 0 ]; do [ "$1" = -o ] && out="$2"; shift; done',
			`cp ${root}/bundle.js "$out"`,
		].join(NL)
	);
	// `install -d -m 700` as a plain mkdir: Git's bash cannot chmod a folder.
	box.stub("install", 'for last; do :; done; mkdir -p "$last"');
	box.stub(
		"systemctl",
		`echo "systemctl $*" >> "${calls}"${options.restartFails ? `${NL}exit 1` : ""}`
	);
	const run = box.run(
		azureAgentUpdateScript({ ...OPTIONS, restart: options.restart ?? true })
			.replaceAll(NEEDRESTART_CONF_DIR, `${root}/needrestart`)
			.replaceAll(NODE_AGENT_DIR, `${root}/opt/agent`)
			.replaceAll(NODE_DATA_ROOT, `${root}/node`)
	);
	const guard = join(box.dir, "needrestart", "alchemy.conf");
	return {
		agent: readFileSync(join(agentDir, "agent.js"), "utf8"),
		guard: existsSync(guard) ? readFileSync(guard, "utf8") : null,
		outcome: agentUpdateOutcome(run.stdout),
		run,
	};
};

describe("azureAgentUpdateScript", () => {
	test(
		"replaces another agent and restarts it",
		() => {
			const { agent, outcome, run } = runUpdate(OLD);
			expect(run.exitCode).toBe(0);
			expect(agent).toBe(NEW);
			expect(outcome).toBe("updated");
			expect(run.calls).toEqual([
				"curl",
				`systemctl restart ${NODE_AGENT_UNIT}`,
			]);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"leaves the restart to a reboot that follows",
		() => {
			const { agent, outcome, run } = runUpdate(OLD, NEW, { restart: false });
			expect(agent).toBe(NEW);
			expect(outcome).toBe("updated");
			expect(run.calls).toEqual(["curl"]);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"keeps system updates from restarting the agent, also a current one",
		() => {
			for (const installed of [OLD, NEW]) {
				expect(runUpdate(installed).guard).toContain(
					"$nrconf{override_rc}->{qr(^alchemy-agent)} = 0;"
				);
			}
		},
		BASH_TIMEOUT_MS
	);

	test(
		"does nothing else when the node has the pinned agent",
		() => {
			const { agent, outcome, run } = runUpdate(NEW);
			expect(run.exitCode).toBe(0);
			expect(agent).toBe(NEW);
			expect(outcome).toBe("current");
			expect(run.calls).toEqual([]);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"a download that does not match keeps the old agent and says no outcome",
		() => {
			const { agent, outcome, run } = runUpdate(OLD, `tampered${NL}`);
			expect(run.exitCode).toBe(1);
			expect(agent).toBe(OLD);
			expect(outcome).toBeNull();
			expect(run.calls).toEqual(["curl"]);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"an agent that does not restart is no success",
		() => {
			const { outcome, run } = runUpdate(OLD, NEW, { restartFails: true });
			expect(run.exitCode).toBe(1);
			expect(outcome).toBeNull();
		},
		BASH_TIMEOUT_MS
	);

	test("refuses a bundle that is not served over https", () => {
		expect(() =>
			azureAgentUpdateScript({
				...OPTIONS,
				agentBundleUrl: "http://downloads.example.com/agent.js",
			})
		).toThrow(HTTPS_REFUSED);
	});
});

describe("azureAgentGuardScript", () => {
	/** Run the script; `blocked`: a file is where the folder has to be. */
	const runGuard = (blocked = false) => {
		const box = bashSandbox();
		const root = shellPath(box.dir);
		const calls = shellPath(box.calls);
		for (const command of ["curl", "systemctl"]) {
			box.stub(command, `echo "${command} $*" >> "${calls}"`);
		}
		box.stub("install", 'for last; do :; done; mkdir -p "$last"');
		if (blocked) {
			writeFileSync(join(box.dir, "needrestart"), "");
		}
		const run = box.run(
			azureAgentGuardScript().replaceAll(
				NEEDRESTART_CONF_DIR,
				`${root}/needrestart`
			)
		);
		return { box, run };
	};

	test(
		"writes the rule, says so, and touches neither the agent nor a service",
		() => {
			const { box, run } = runGuard();
			expect(agentGuardSet(run.stdout)).toBe(true);
			expect(
				readFileSync(join(box.dir, "needrestart", "alchemy.conf"), "utf8")
			).toContain("$nrconf{override_rc}->{qr(^alchemy-agent)} = 0;");
			expect(run.calls).toEqual([]);
		},
		BASH_TIMEOUT_MS
	);

	test(
		"says nothing when the rule could not be written",
		() => {
			expect(agentGuardSet(runGuard(true).run.stdout)).toBe(false);
		},
		BASH_TIMEOUT_MS
	);
});

describe("agentUpdateOutcome", () => {
	test("reads the outcome from Azure's text around the script's output", () => {
		const text = `Enable succeeded: ${NL}[stdout]${NL}${AGENT_UPDATE_MARK} updated${NL}${NL}[stderr]${NL}`;
		expect(agentUpdateOutcome(text)).toBe("updated");
		expect(agentUpdateOutcome("[stdout]\n[stderr]\n")).toBeNull();
		expect(agentUpdateOutcome(`${AGENT_UPDATE_MARK} maybe`)).toBeNull();
	});
});
