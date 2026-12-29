import { describe, expect, test } from "bun:test";
import type { GameServerPlanStorage } from "@alchemy/db/models/game-server-plan-storage";
import type { ProvisionAction } from "@alchemy/shared/api";

import { AzureVms } from "../src/nodes/azure-vm";
import { AzureDriver } from "../src/provisioner/drivers/azure";
import type { DriverServer } from "../src/provisioner/drivers/types";
import { FakeArm, nodeNsgAzureConfig } from "./helpers/fake-arm";

/**
 * Extra storage on a monthly plan (#82) on Azure, with Azure faked at the
 * HTTP boundary: a Small server's OS disk is 82 GiB (32 system, 50 plan)
 * plus the extra GB that are paid. The disk grows at a start, a failed
 * resize is repeated by the next one, and it never shrinks.
 */

const SERVER_ID = "65f0000000000000000000cc";
const DISK = `alch-gs-${SERVER_ID}-osdisk`;
const PATH = "planStorage.diskGb";

function world(
	first: Partial<GameServerPlanStorage> | null,
	planId = "spark"
) {
	const config = nodeNsgAzureConfig();
	const arm = new FakeArm(config);
	const driver = new AzureDriver({
		agentConnectTimeoutMs: 1000,
		azure: config,
		controlPlaneUrl: "https://api.example.com",
		sshKeys: null,
		startsPaused: false,
		vms: new AzureVms(arm.client(), config),
	});
	const recorded: unknown[] = [];
	const state = { planStorage: first };
	const run = (action: ProvisionAction) =>
		driver.run({
			action,
			agentToken: `tok_${action}_0123456789`,
			log: () => undefined,
			scope: null,
			server: {
				_id: { toString: () => SERVER_ID },
				extraPorts: [],
				gameId: "minecraft-java",
				location: "southeastasia",
				planId,
				planStorage: state.planStorage,
				sftpEnabled: false,
				slug: "castle",
				trial: false,
			} as unknown as DriverServer,
			signal: new AbortController().signal,
			updateServer: (patch) => {
				if (PATH in patch) {
					recorded.push((patch as Record<string, unknown>)[PATH]);
				}
				return Promise.resolve();
			},
			waitForAgent: () => Promise.resolve(true),
		});
	const diskGb = () => arm.resource(DISK)?.properties?.diskSizeGB;
	return { arm, diskGb, recorded, run, state };
}

const amounts = (gb: number, diskGb: number, lapsedAt: Date | null = null) => ({
	diskGb,
	gb,
	lapsedAt,
});

describe("AzureDriver with extra storage", () => {
	test("a server without it keeps its plan's disk and records nothing", async () => {
		const { diskGb, recorded, run } = world(null);
		await run("deploy");
		await run("wake");
		expect(diskGb()).toBe(82);
		expect(recorded).toEqual([]);
	});

	test("the next start after a payment grows the disk, once", async () => {
		const { arm, diskGb, recorded, run, state } = world(null);
		await run("deploy");
		await run("hibernate");
		state.planStorage = amounts(20, 0);
		await run("wake");
		expect(diskGb()).toBe(102);
		expect(recorded).toEqual([20]);
		state.planStorage = amounts(20, 20);
		const before = arm.calls.length;
		await run("redeploy");
		const resizes = arm.calls
			.slice(before)
			.filter((call) => call.method !== "GET" && call.path.endsWith(DISK));
		expect(resizes).toEqual([]);
		expect(recorded).toEqual([20]);
	});

	test("a failed resize records nothing and is repeated by the next start", async () => {
		const { arm, diskGb, recorded, run, state } = world(null);
		await run("deploy");
		await run("hibernate");
		state.planStorage = amounts(20, 0);
		arm.failWith = (request) =>
			request.method === "PATCH" && request.path.endsWith(DISK)
				? new Error("resize refused")
				: null;
		await expect(run("wake")).rejects.toThrow("resize refused");
		expect(diskGb()).toBe(82);
		expect(recorded).toEqual([]);
		arm.failWith = null;
		await run("wake");
		expect(diskGb()).toBe(102);
		expect(recorded).toEqual([20]);
	});

	test("a new VM of a server that paid gets the whole disk at once", async () => {
		const { diskGb, recorded, run } = world(amounts(30, 0));
		await run("deploy");
		expect(diskGb()).toBe(112);
		expect(recorded).toEqual([30]);
	});

	test("a stopped payment neither grows nor shrinks the disk", async () => {
		const { diskGb, recorded, run, state } = world(amounts(20, 0));
		await run("deploy");
		for (const gb of [50, 0]) {
			state.planStorage = amounts(gb, 20, new Date());
			// biome-ignore lint/performance/noAwaitInLoops: one job at a time, as the queue runs them.
			await run("redeploy");
			expect(diskGb()).toBe(102);
		}
		expect(recorded).toEqual([20]);
	});

	test("after a plan change it adds to the disk of the new plan", async () => {
		const bare = world(null, "blaze");
		await bare.run("deploy");
		const extra = world(amounts(20, 20), "blaze");
		await extra.run("deploy");
		expect(extra.diskGb()).toBe(Number(bare.diskGb()) + 20);
	});
});
