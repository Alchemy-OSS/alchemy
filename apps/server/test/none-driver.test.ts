import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProvisionAction } from "@alchemy/shared/api";

import { AdminRoutedDriver } from "../src/provisioner/drivers/admin-router";
import { NoneDriver } from "../src/provisioner/drivers/none";
import type {
	DriverContext,
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";

/**
 * `PROVISIONER_DRIVER=none` (#96): no customer server ever starts, one the
 * local driver left can still be hibernated and deleted, cloud resources
 * are never forgotten, and operators' servers keep their own cloud.
 */

let dataRoot = "";

beforeEach(async () => {
	dataRoot = await mkdtemp(join(tmpdir(), "none-driver-"));
});

afterEach(async () => {
	await rm(dataRoot, { force: true, recursive: true });
});

const context = (
	action: ProvisionAction,
	server: Record<string, unknown> = {},
	scope: "network" | null = null
) => {
	const updates: unknown[] = [];
	const ctx: DriverContext = {
		action,
		agentToken: "tok_none_0123456789",
		log: () => undefined,
		scope,
		server: {
			_id: { toString: () => "65f0000000000000000000dd" },
			desiredState: "running",
			gameId: "minecraft-java",
			planId: "ember",
			slug: "mc-left",
			status: "provisioning",
			...server,
		} as unknown as DriverServer,
		signal: new AbortController().signal,
		updateServer: (patch) => {
			updates.push(patch);
			return Promise.resolve();
		},
		waitForAgent: () => Promise.resolve(true),
	};
	return { ctx, updates };
};

describe("the none driver", () => {
	test("refuses every start with a clear error and changes nothing", async () => {
		const driver = new NoneDriver({ dataRoot });
		for (const action of ["deploy", "wake", "redeploy"] as const) {
			const { ctx, updates } = context(action);
			await expect(driver.run(ctx)).rejects.toThrow("PROVISIONER_DRIVER=none");
			expect(updates).toEqual([]);
		}
		expect(existsSync(join(dataRoot, "mc-left"))).toBe(false);
	});

	test("respawns nothing at boot", () => {
		const driver: ProvisionDriver = new NoneDriver({ dataRoot });
		expect(driver.recover).toBeUndefined();
		expect(driver.name).toBe("none");
	});

	test("hibernates a server without a machine and keeps its files", async () => {
		const file = join(dataRoot, "mc-left", "data", "world");
		await mkdir(join(dataRoot, "mc-left", "data"), { recursive: true });
		await writeFile(file, "world");
		const driver = new NoneDriver({ dataRoot });
		expect(await driver.run(context("hibernate").ctx)).toEqual({
			hostname: null,
			ipv4: null,
			ipv6: null,
			wakerServerId: null,
		});
		expect(existsSync(file)).toBe(true);
	});

	test("a delete removes that server's local files only", async () => {
		await mkdir(join(dataRoot, "mc-left", "data"), { recursive: true });
		await mkdir(join(dataRoot, "mc-other"), { recursive: true });
		const driver = new NoneDriver({ dataRoot });
		await driver.run(context("destroy").ctx);
		expect(existsSync(join(dataRoot, "mc-left"))).toBe(false);
		expect(existsSync(join(dataRoot, "mc-other"))).toBe(true);
		// Nothing left: a retry of the job is fine.
		await driver.run(context("destroy").ctx);
	});

	test("never forgets a machine another driver created", async () => {
		const driver = new NoneDriver({ dataRoot });
		for (const id of ["serverId", "volumeId", "floatingIpId", "firewallId"]) {
			for (const action of ["destroy", "hibernate"] as const) {
				const { ctx } = context(action, { hetzner: { [id]: "42" } });
				await expect(driver.run(ctx)).rejects.toThrow("cloud resources");
			}
		}
	});

	test("a network job of a server without a machine has nothing to do", async () => {
		const driver = new NoneDriver({ dataRoot });
		expect(await driver.run(context("redeploy", {}, "network").ctx)).toEqual(
			{}
		);
	});

	test("complimentary servers keep running on their own cloud", async () => {
		const ran: string[] = [];
		const azure: ProvisionDriver = {
			name: "azure",
			run: (ctx) => {
				ran.push(ctx.server.slug);
				return Promise.resolve({});
			},
		};
		const routed = new AdminRoutedDriver(new NoneDriver({ dataRoot }), {
			azure,
		});
		await routed.run(
			context("deploy", {
				complimentary: { provider: "azure" },
				slug: "operator",
			}).ctx
		);
		expect(ran).toEqual(["operator"]);
		await expect(
			routed.run(context("deploy", { slug: "customer" }).ctx)
		).rejects.toThrow("PROVISIONER_DRIVER=none");
		expect(ran).toEqual(["operator"]);
	});
});
