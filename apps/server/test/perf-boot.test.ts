/**
 * perf-boot (1 Dec 2026): fewer serial waits before a VM starts. The
 * deploy's waker and Firewall lookups run together, and a job enqueued in
 * this process wakes the worker at once (the queue side of the enqueue kick
 * is tested in perf-boot-mongo.test.ts).
 */
import { describe, expect, test } from "bun:test";
import { AlchemyDriver } from "../src/provisioner/drivers/alchemy";
import type {
	DriverContext,
	DriverServer,
} from "../src/provisioner/drivers/types";
import {
	type ProvisionerDeps,
	ProvisionerWorker,
} from "../src/provisioner/worker";
import { ServerBus } from "../src/realtime/bus";

/** A promise with its resolve and reject exposed. */
const deferred = <T>() => {
	let resolve: (value: T) => void = () => undefined;
	let reject: (error: Error) => void = () => undefined;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, reject, resolve };
};

/** A sleeping server with auto-wake: its hibernate deploy needs both lookups. */
const hibernateCtx = (): DriverContext =>
	({
		action: "hibernate",
		agentToken: "t".repeat(43),
		log: () => undefined,
		scope: null,
		server: {
			_id: { toString: () => "65a000000000000000000001" },
			autoWake: { enabled: true },
			gameId: "minecraft-java",
			hetzner: {},
			location: "fsn1",
			planId: "ember",
			slug: "mc-abc123",
		} as unknown as DriverServer,
		signal: new AbortController().signal,
		updateServer: () => Promise.resolve(),
		waitForAgent: () => Promise.resolve(true),
	}) as DriverContext;

describe("deploy lookups run together", () => {
	const driverWith = (lookups: {
		firewall: () => Promise<string | null>;
		waker: () => Promise<string | null>;
	}) =>
		new AlchemyDriver({
			controlPlaneUrl: "https://api.test",
			dnsZone: null,
			hcloudToken: "x",
			repoRoot: "/tmp",
			resolveGameFirewallId: lookups.firewall,
			resolveWakerServerId: lookups.waker,
			sshKeys: null,
		});

	test("both lookups start before either answers", async () => {
		const started: string[] = [];
		const waker = deferred<string | null>();
		const firewall = deferred<string | null>();
		const driver = driverWith({
			firewall: () => {
				started.push("firewall");
				return firewall.promise;
			},
			waker: () => {
				started.push("waker");
				return waker.promise;
			},
		});
		const result = driver.deployLookups(hibernateCtx());
		// Neither lookup has answered yet, and both are already in flight.
		await Promise.resolve();
		expect(started.sort()).toEqual(["firewall", "waker"]);
		firewall.resolve("77");
		waker.resolve("4242");
		expect(await result).toEqual({ firewallId: "77", wakerServerId: "4242" });
	});

	test("a failed Firewall lookup still fails the deploy (retryable)", async () => {
		const driver = driverWith({
			firewall: () => Promise.reject(new Error("hetzner down")),
			waker: () => Promise.resolve("4242"),
		});
		await expect(driver.deployLookups(hibernateCtx())).rejects.toThrow(
			"hetzner down"
		);
	});

	test("ids that are not Hetzner ids are dropped", async () => {
		const driver = driverWith({
			firewall: () => Promise.resolve("0"),
			waker: () => Promise.resolve("not-an-id"),
		});
		expect(await driver.deployLookups(hibernateCtx())).toEqual({
			firewallId: null,
			wakerServerId: null,
		});
	});
});

describe("enqueue kick of the worker", () => {
	test("a job enqueued here starts a tick at once, until the worker stops", async () => {
		const kick: { listener?: () => void } = {};
		let unsubscribed = false;
		const queue = {
			onEnqueue: (next: () => void) => {
				kick.listener = next;
				return () => {
					unsubscribed = true;
				};
			},
			recoverStale: () => Promise.resolve(0),
		};
		const worker = new ProvisionerWorker({
			bus: new ServerBus(),
			// No recover: the worker re-attaches nothing on start.
			driver: { name: "local" },
			queue,
		} as unknown as ProvisionerDeps);
		let ticks = 0;
		worker.tick = () => {
			ticks += 1;
			return Promise.resolve(0);
		};
		await worker.start();
		expect(ticks).toBe(1);
		kick.listener?.();
		kick.listener?.();
		expect(ticks).toBe(3);
		await worker.stop();
		expect(unsubscribed).toBe(true);
	});
});
