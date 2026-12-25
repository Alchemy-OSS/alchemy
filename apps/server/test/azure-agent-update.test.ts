import { describe, expect, test } from "bun:test";
import { AGENT_UPDATE_MARK } from "@alchemy/infra/azure-agent-update";
import type { ProvisionAction } from "@alchemy/shared/api";
import { AzureVms } from "../src/nodes/azure-vm";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import type {
	DriverContext,
	DriverServer,
} from "../src/provisioner/drivers/types";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";

/**
 * Issue #123: a game server on Azure keeps the agent it was created with,
 * because its first-boot script runs once. A wake or redeploy of a server
 * whose agent is not the current build installs that build through Azure's
 * Run Command, and a failed update never keeps the server down.
 */

const SERVER_ID = "65f0000000000000000000bc";
const CURRENT = "build-new";
const RESTART = "systemctl restart";

const world = (agentBuildId: string | null = "build-old") => {
	const config = testAzureConfig();
	const arm = new FakeArm(config);
	const driver = new AzureDriver({
		agentBuildId: () => CURRENT,
		agentConnectTimeoutMs: 1000,
		azure: config,
		controlPlaneUrl: "https://api.example.com",
		sshKeys: null,
		startsPaused: false,
		vms: new AzureVms(arm.client(), config),
	});
	const lines: string[] = [];
	const run = (action: ProvisionAction) =>
		driver.run({
			action,
			agentToken: `tok_${action}_0123456789`,
			log: (line) => lines.push(line),
			scope: null,
			server: {
				_id: { toString: () => SERVER_ID },
				agent: agentBuildId ? { buildId: agentBuildId } : null,
				extraPorts: [],
				gameId: "minecraft-java",
				sftpEnabled: false,
				slug: "castle",
				trial: false,
			} as unknown as DriverServer,
			signal: new AbortController().signal,
			updateServer: () => Promise.resolve(),
			waitForAgent: () => Promise.resolve(true),
		} satisfies DriverContext);
	/** The VM actions since the last call, in order. */
	const actions = () => {
		const names = arm.calls
			.filter((call) => call.method === "POST")
			.map((call) => call.path.split("/").at(-1));
		arm.calls.length = 0;
		return names;
	};
	const scripts: string[] = [];
	arm.runScript = (script) => {
		scripts.push(script);
		return `${AGENT_UPDATE_MARK} updated`;
	};
	return { actions, arm, config, lines, run, scripts };
};

describe("agent update of an Azure server", () => {
	test("a deploy needs none: the new VM installs the current agent", async () => {
		const { actions, run, scripts } = world(null);
		await run("deploy");
		expect(actions()).toEqual([]);
		expect(scripts).toEqual([]);
	});

	test("a redeploy of a running VM updates the agent, then reboots", async () => {
		const { actions, config, lines, run, scripts } = world();
		await run("deploy");
		await run("redeploy");
		expect(actions()).toEqual(["runCommand", "restart"]);
		expect(scripts).toHaveLength(1);
		expect(scripts[0]).toContain(config.agentBundleUrl as string);
		expect(scripts[0]).toContain(config.agentBundleSha256 as string);
		// The reboot loads the new agent, and Azure keeps the script's text.
		expect(scripts[0]).not.toContain(RESTART);
		expect(scripts[0]).not.toContain("tok_");
		expect(lines).toContain("Azure: the agent is updated.");
	});

	test("a wake updates the agent once the VM is up, and restarts the agent", async () => {
		const { actions, run, scripts } = world();
		await run("deploy");
		await run("hibernate");
		actions();
		await run("wake");
		expect(actions()).toEqual(["start", "runCommand"]);
		expect(scripts[0]).toContain(RESTART);
	});

	test("an agent that never said its build is updated too", async () => {
		const { actions, run } = world(null);
		await run("deploy");
		await run("redeploy");
		expect(actions()).toEqual(["runCommand", "restart"]);
	});

	test("the current agent is left alone", async () => {
		const { actions, run, scripts } = world(CURRENT);
		await run("deploy");
		await run("redeploy");
		await run("hibernate");
		await run("wake");
		expect(actions()).toEqual(["restart", "deallocate", "start"]);
		expect(scripts).toEqual([]);
	});

	test("Azure answers with a long-running operation", async () => {
		const { actions, arm, lines, run } = world();
		await run("deploy");
		arm.asyncOperations = true;
		await run("redeploy");
		expect(actions()).toEqual(["runCommand", "restart"]);
		expect(lines).toContain("Azure: the agent is updated.");
	});

	test("a script that did not finish: the server still starts, and the log says it", async () => {
		const { actions, arm, lines, run } = world();
		await run("deploy");
		arm.runScript = () => "agent bundle download failed";
		await run("redeploy");
		expect(actions()).toEqual(["runCommand", "restart"]);
		expect(lines.join("\n")).toContain(
			"the agent could not be updated (the install did not finish)"
		);
		expect(lines).not.toContain("Azure: the agent is updated.");
	});

	test("Azure refuses the script: the server still starts", async () => {
		const { arm, lines, run } = world();
		await run("deploy");
		arm.runScript = () => {
			throw new Error("busy");
		};
		await run("redeploy");
		expect(lines.join("\n")).toContain("the agent could not be updated (");
	});
});
