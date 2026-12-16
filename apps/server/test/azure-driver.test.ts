import { describe, expect, test } from "bun:test";
import type { ProvisionAction } from "@alchemy/shared/api";
import type { AzureConfig } from "../src/config-azure";
import { isStartsPausedError } from "../src/lib/starts-paused";
import { AzureVms } from "../src/nodes/azure-vm";
import { ProviderRefusal } from "../src/nodes/provider-refusal";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import type {
	DriverContext,
	DriverServer,
} from "../src/provisioner/drivers/types";
import {
	FakeArm,
	nodeNsgAzureConfig,
	testAzureConfig,
} from "./helpers/fake-arm";

/**
 * PROVISIONER_DRIVER=azure: game servers as Azure nodes, with Azure faked
 * at the HTTP boundary. Deploy creates the VM, wake starts it, hibernate
 * deallocates it, destroy leaves nothing billing, a failed create is torn
 * down by the destroy, and nothing starts while starts are paused or while
 * the cost guard says stopped; a VM that is gone is never recreated by a
 * wake or a redeploy. Most cases run with the node's own NSG
 * (`AZURE_NODE_NSG=node`), which carries the game ports.
 */

const SERVER_ID = "65f0000000000000000000bb";
const SERVER = {
	_id: { toString: () => SERVER_ID },
	extraPorts: [],
	gameId: "minecraft-java",
	sftpEnabled: false,
	slug: "castle",
	trial: false,
} as unknown as DriverServer;
const VM = `alch-gs-${SERVER_ID}-vm`;

const world = (
	options: {
		agentConnects?: boolean;
		azure?: AzureConfig;
		paused?: boolean;
		server?: Partial<DriverServer>;
	} = {}
) => {
	const config = options.azure ?? nodeNsgAzureConfig();
	const arm = new FakeArm(config);
	const driver = new AzureDriver({
		agentConnectTimeoutMs: 1000,
		azure: config,
		controlPlaneUrl: "https://api.example.com",
		sshKeys: null,
		startsPaused: options.paused ?? false,
		vms: new AzureVms(arm.client(), config),
	});
	const lines: string[] = [];
	const updates: unknown[] = [];
	const ctx = (
		action: ProvisionAction,
		scope: "network" | null = null
	): DriverContext => ({
		action,
		agentToken: `tok_${action}_0123456789`,
		log: (line) => lines.push(line),
		scope,
		server: { ...SERVER, ...options.server } as DriverServer,
		signal: new AbortController().signal,
		updateServer: (patch) => {
			updates.push(patch);
			return Promise.resolve();
		},
		waitForAgent: () => Promise.resolve(options.agentConnects ?? true),
	});
	const userData = () =>
		Buffer.from(
			String(arm.resource(VM)?.properties?.userData),
			"base64"
		).toString("utf8");
	return { arm, ctx, driver, lines, updates, userData };
};

describe("AzureDriver", () => {
	test("deploy creates the VM with the job's token and returns its IP", async () => {
		const { arm, ctx, driver, updates, userData } = world();
		expect(await driver.run(ctx("deploy"))).toEqual({ ipv4: "20.40.60.80" });
		expect(arm.resources.size).toBe(5);
		expect(userData()).toContain("AGENT_TOKEN=tok_deploy_0123456789\n");
		expect(userData()).toContain(`AGENT_SERVER_ID=${SERVER_ID}\n`);
		expect(updates).toEqual([{ ipv4: "20.40.60.80" }]);
		// Player ports are open to the internet; nothing else is.
		const rules = arm.resource(`alch-gs-${SERVER_ID}-nsg`)?.properties
			?.securityRules as { properties: Record<string, unknown> }[];
		const inbound = rules.filter(
			(rule) =>
				rule.properties.direction === "Inbound" &&
				rule.properties.access === "Allow"
		);
		expect(inbound.length).toBeGreaterThan(0);
		for (const rule of inbound) {
			expect(rule.properties.sourceAddressPrefix).toBe("Internet");
			expect(rule.properties.destinationPortRange).not.toBe("22");
		}
	});

	test("hibernate deallocates, wake starts it with a new token", async () => {
		const { arm, ctx, driver, userData } = world();
		await driver.run(ctx("deploy"));
		await driver.run(ctx("hibernate"));
		const vms = new AzureVms(arm.client(), testAzureConfig());
		const spec = { id: SERVER_ID, kind: "game_server" as const };
		expect(await vms.powerState(spec)).toBe("deallocated");
		await driver.run(ctx("wake"));
		expect(await vms.powerState(spec)).toBe("running");
		expect(userData()).toContain("AGENT_TOKEN=tok_wake_0123456789\n");
		const actions = arm.calls
			.filter((call) => call.method === "POST")
			.map((call) => call.path.split("/").at(-1));
		expect(actions).toEqual(["deallocate", "start"]);
	});

	test("redeploy of a running VM reboots it so the agent takes its new token", async () => {
		const { arm, ctx, driver } = world();
		await driver.run(ctx("deploy"));
		await driver.run(ctx("redeploy"));
		const posts = arm.calls.filter((call) => call.method === "POST");
		expect(posts.map((call) => call.path.split("/").at(-1))).toEqual([
			"restart",
		]);
	});

	test("stop (powerOff) keeps the VM; destroy leaves nothing billing", async () => {
		const { arm, ctx, driver } = world();
		await driver.run(ctx("deploy"));
		const vms = new AzureVms(arm.client(), testAzureConfig());
		const spec = { id: SERVER_ID, kind: "game_server" as const };
		await vms.stop(spec);
		expect(await vms.powerState(spec)).toBe("stopped");
		expect(await driver.run(ctx("destroy"))).toEqual({
			hostname: null,
			ipv4: null,
			ipv6: null,
		});
		expect(arm.resources.size).toBe(0);
	});

	test("a create that failed half way is torn down by the destroy", async () => {
		const { arm, ctx, driver } = world();
		arm.failWith = (request) =>
			request.method === "PUT" && request.path.endsWith(VM)
				? new Error("QuotaExceeded")
				: null;
		await expect(driver.run(ctx("deploy"))).rejects.toThrow("QuotaExceeded");
		expect(arm.resources.size).toBe(3);
		arm.failWith = null;
		await driver.run(ctx("destroy"));
		expect(arm.resources.size).toBe(0);
	});

	test("an agent that never connects fails the job", async () => {
		const { ctx, driver } = world({ agentConnects: false });
		await expect(driver.run(ctx("deploy"))).rejects.toThrow(
			"agent never connected"
		);
	});

	test("starts paused: no create and no start, hibernate and destroy still run", async () => {
		const { arm, ctx, driver } = world({ paused: true });
		for (const action of ["deploy", "wake", "redeploy"] as const) {
			const error = await driver
				.run(ctx(action))
				.catch((caught: unknown) => caught);
			expect(isStartsPausedError(error)).toBe(true);
		}
		expect(arm.calls).toEqual([]);
		await driver.run(ctx("hibernate"));
		await driver.run(ctx("destroy"));
		expect(arm.calls.every((call) => call.method !== "PUT")).toBe(true);
		expect(arm.calls.every((call) => call.method !== "POST")).toBe(true);
	});

	test("a network job only rewrites the NSG, also while paused", async () => {
		const live = world();
		await live.driver.run(live.ctx("deploy"));
		const before = live.arm.calls.length;
		await live.driver.run(live.ctx("redeploy", "network"));
		expect(live.arm.log().slice(before)).toEqual([
			`GET vm ${VM}`,
			`PUT nsg alch-gs-${SERVER_ID}-nsg`,
		]);
		const paused = world({ paused: true });
		await paused.driver.run(paused.ctx("redeploy", "network"));
		expect(paused.arm.log()).toEqual([`GET vm ${VM}`]);
	});

	test("AZURE_NODE_NSG=subnet: no NSG is made, a network job writes nothing and says who opens ports", async () => {
		const { arm, ctx, driver, lines } = world({ azure: testAzureConfig() });
		await driver.run(ctx("deploy"));
		expect(arm.resources.size).toBe(4);
		expect(arm.resource("-nsg")).toBeUndefined();
		const before = arm.calls.length;
		await driver.run(ctx("redeploy", "network"));
		expect(arm.log().slice(before)).toEqual([`GET vm ${VM}`]);
		expect(lines.at(-1)).toContain("AZURE_NODE_NSG=subnet");
		await driver.run(ctx("destroy"));
		expect(arm.resources.size).toBe(0);
	});

	test("cost guard stopped: no deploy, wake or redeploy writes anything; hibernate and destroy still run", async () => {
		const { arm, ctx, driver } = world();
		await driver.run(ctx("deploy"));
		await driver.run(ctx("hibernate"));
		arm.groupTags = { "ryu-guard-state": "stopped" };
		arm.calls.length = 0;
		for (const action of ["deploy", "wake", "redeploy"] as const) {
			const error = await driver
				.run(ctx(action))
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ProviderRefusal);
			expect((error as ProviderRefusal).code).toBe("guard_stopped");
		}
		expect(arm.writes()).toEqual([]);
		const fresh = world();
		fresh.arm.groupTags = { "ryu-guard-state": "stopped" };
		await expect(fresh.driver.run(fresh.ctx("deploy"))).rejects.toThrow(
			"ryu-guard-state=stopped"
		);
		expect(fresh.arm.resources.size).toBe(0);
		// Stopping and deleting only reduce cost: never refused.
		await driver.run(ctx("hibernate"));
		await driver.run(ctx("destroy"));
		expect(arm.resources.size).toBe(0);
	});

	test("says whether the VM still exists, asleep or removed outside Alchemy", async () => {
		const { arm, ctx, driver } = world();
		const { server } = ctx("wake");
		await driver.run(ctx("deploy"));
		expect(await driver.machineExists(server)).toBe(true);
		await driver.run(ctx("hibernate"));
		expect(await driver.machineExists(server)).toBe(true);
		const vm = [...arm.resources.keys()].find((key) => key.endsWith(VM));
		arm.resources.delete(vm as string);
		expect(await driver.machineExists(server)).toBe(false);
	});

	test("a VM removed outside Alchemy is not recreated by a wake or a redeploy; only a deploy creates", async () => {
		const first = world();
		await first.driver.run(first.ctx("deploy"));
		// The guard deleted the VM (its NIC, disk and address went with it).
		const path = [...first.arm.resources.keys()].find((key) =>
			key.endsWith(VM)
		);
		await first.arm.client().call({
			apiVersion: "2024-07-01",
			method: "DELETE",
			path: path as string,
		});
		// The server record still has the address the VM had.
		const { arm, ctx, driver } = world({ server: { ipv4: "20.40.60.80" } });
		for (const action of ["wake", "redeploy"] as const) {
			const error = await driver
				.run(ctx(action))
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ProviderRefusal);
			expect((error as ProviderRefusal).code).toBe("resource_gone");
		}
		expect(arm.writes()).toEqual([]);
		expect(arm.resources.size).toBe(0);
		await driver.run(ctx("deploy"));
		expect(arm.resource(VM)).toBeDefined();
	});

	test("every call of the driver stays inside the resource group", async () => {
		const { arm, ctx, driver } = world();
		await driver.run(ctx("deploy"));
		await driver.run(ctx("redeploy", "network"));
		await driver.run(ctx("redeploy"));
		await driver.run(ctx("hibernate"));
		await driver.run(ctx("wake"));
		await driver.run(ctx("destroy"));
		expect(arm.outOfScope).toEqual([]);
	});
});
