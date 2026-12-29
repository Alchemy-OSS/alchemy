import { describe, expect } from "bun:test";
import type { PolarClient } from "@alchemy/auth/lib/payments";
import { ActivityLog } from "@alchemy/db/models/activity-log.model";
import { GameServer } from "@alchemy/db/models/game-server.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";

import { BillingService } from "../src/billing/service";
import { AdminRoutedDriver } from "../src/provisioner/drivers/admin-router";
import { PaidHostRoutedDriver } from "../src/provisioner/drivers/paid-host-router";
import type {
	DriverServer,
	ProvisionDriver,
} from "../src/provisioner/drivers/types";
import { createJobQueue } from "../src/provisioner/held-starts";
import type { JobQueue } from "../src/provisioner/queue";
import {
	announceHeldStarts,
	HALT_FAILED_MESSAGE,
	recoverDriverServers,
	STARTS_PAUSED_BOOT_REASON,
} from "../src/provisioner/recover";
import { ProvisionerWorker } from "../src/provisioner/worker";
import { ServerBus } from "../src/realtime/bus";
import { ServerStore } from "../src/services/server-store";
import { createGameServer } from "./helpers/app";
import { registerMongoSuite } from "./helpers/mongo-suite";
import { REFUSED_BODY } from "./helpers/starts-paused-world";

/**
 * B3 of the pause switch for starts, behind the entry guards: the job
 * queue holds start jobs (and gives them back when the switch is off), a
 * claimed start job never reaches the driver, and the boot of the API
 * respawns no local agent while paused.
 */

const itMongo = registerMongoSuite({
	models: [ActivityLog, GameServer, ProvisionJob],
});

const PAUSE_TEXT = REFUSED_BODY.error.message;

const world = (startsPaused: boolean) => {
	const store = new ServerStore(new ServerBus(), { dnsZone: null });
	return { queue: createJobQueue({ startsPaused }, store), store };
};

const jobsOf = async (serverId: string) =>
	(await ProvisionJob.find({ serverId }).sort({ createdAt: 1 }).lean()).map(
		(job) => `${job.action}:${job.status}`
	);

const stored = (serverId: string) => GameServer.findById(serverId).lean();

describe("starts paused: the job queue holds start jobs", () => {
	for (const action of ["deploy", "wake", "redeploy"] as const) {
		itMongo(
			`a ${action} job is held, says why, and runs once the switch is off`,
			async () => {
				const server = await createGameServer("owner", { status: "queued" });
				const serverId = server._id.toString();
				const { queue } = world(true);
				await queue.enqueue(serverId, action);
				expect(await queue.claimNext("worker-1")).toBeNull();
				expect(await jobsOf(serverId)).toEqual([`${action}:queued`]);
				expect((await stored(serverId))?.statusMessage).toBe(PAUSE_TEXT);
				// The next API process, started without the switch, runs it.
				const claimed = await world(false).queue.claimNext("worker-1");
				expect(claimed).toMatchObject({ action, status: "running" });
			}
		);
	}

	itMongo(
		"hibernate, destroy and a network redeploy are claimed as always",
		async () => {
			const { queue } = world(true);
			const jobs = [
				["hibernate", {}],
				["destroy", {}],
				["redeploy", { scope: "network" }],
			] as const;
			for (const [action, options] of jobs) {
				const server = await createGameServer("owner");
				await queue.enqueue(server._id.toString(), action, options);
				const claimed = await queue.claimNext("worker-1");
				expect(claimed).toMatchObject({ action, status: "running" });
				// These jobs start nothing: the server's status message is left alone.
				expect(
					(await stored(server._id.toString()))?.statusMessage ?? null
				).toBeNull();
			}
		}
	);

	itMongo(
		"the hibernate half of a restart waits with its wake (the game stays up)",
		async () => {
			const server = await createGameServer("owner");
			const serverId = server._id.toString();
			const { queue } = world(true);
			await queue.enqueue(serverId, "hibernate");
			await queue.enqueue(serverId, "wake");
			expect(await queue.claimNext("worker-1")).toBeNull();
			expect(await jobsOf(serverId)).toEqual([
				"hibernate:queued",
				"wake:queued",
			]);
			// Switch off: the pair runs in its order.
			const claimed = await world(false).queue.claimNext("worker-1");
			expect(claimed).toMatchObject({ action: "hibernate", status: "running" });
		}
	);

	itMongo(
		"a held job of one server does not block another server's jobs",
		async () => {
			const [held, other] = await Promise.all([
				createGameServer("owner"),
				createGameServer("owner"),
			]);
			const { queue } = world(true);
			await queue.enqueue(held._id.toString(), "wake");
			await queue.enqueue(other._id.toString(), "hibernate");
			const claimed = await queue.claimNext("worker-1");
			expect(claimed?.serverId.toString()).toBe(other._id.toString());
			expect(await queue.claimNext("worker-1")).toBeNull();
		}
	);
});

describe("starts paused: a claimed start job never reaches the driver", () => {
	const worker = (queue: JobQueue, ran: string[]) => {
		const bus = new ServerBus();
		return new ProvisionerWorker({
			bus,
			driver: {
				name: "local",
				run: (ctx) => {
					ran.push(ctx.action);
					return Promise.resolve({ outputs: {} });
				},
			} as ProvisionDriver,
			hub: {
				call: () => Promise.resolve({}),
				disconnect: () => undefined,
				isConnected: () => false,
				waitForConnection: () => Promise.resolve(false),
			} as never,
			queue,
			store: new ServerStore(bus, { dnsZone: null }),
		});
	};

	for (const action of ["deploy", "wake", "redeploy"] as const) {
		itMongo(`${action}: put back untouched, server unchanged`, async () => {
			const server = await createGameServer("owner", {
				desiredState: "running",
				status: "hibernated",
			});
			const serverId = server._id.toString();
			// Claimed by a worker of a process without the switch (a rolling restart).
			const open = world(false).queue;
			await open.enqueue(serverId, action);
			const job = await open.claimNext("worker-0");
			if (!job) {
				throw new Error("no job claimed");
			}
			const before = await stored(serverId);
			const ran: string[] = [];
			await worker(world(true).queue, ran).runJob(
				job,
				new AbortController().signal
			);
			expect(ran).toEqual([]);
			expect(await stored(serverId)).toEqual(before);
			const back = await ProvisionJob.findById(job._id).lean();
			expect(back).toMatchObject({
				attempts: 0,
				lockedBy: null,
				startedAt: null,
				status: "queued",
			});
		});
	}

	itMongo("switch off: the same job runs the driver", async () => {
		const server = await createGameServer("owner", { status: "hibernated" });
		const open = world(false).queue;
		await open.enqueue(server._id.toString(), "wake");
		const ran: string[] = [];
		const w = worker(open, ran);
		const job = await open.claimNext(w.workerId);
		if (!job) {
			throw new Error("no job claimed");
		}
		await w.runJob(job, new AbortController().signal);
		expect(ran).toEqual(["wake"]);
	});
});

describe("boot under the local driver", () => {
	const driver = () => {
		const seen = { halted: [] as string[], recovered: [] as string[] };
		const fake: Pick<ProvisionDriver, "halt" | "recover"> = {
			halt: (server: DriverServer) => {
				seen.halted.push(server._id.toString());
				return Promise.resolve();
			},
			recover: async (servers, tokenFor) => {
				for (const server of servers) {
					await tokenFor(server);
					seen.recovered.push(server._id.toString());
				}
			},
		};
		return { driver: fake, seen };
	};

	itMongo(
		"paused: no agent is respawned; the server is kept down and comes back later",
		async () => {
			const vmCreatedAt = new Date(Date.now() - 90 * 60_000);
			const server = await createGameServer("owner", {
				agentConnected: true,
				agentTokenHash: "old",
				billing: { mode: "usage" },
				powerState: "running",
				vmCreatedAt,
			});
			const serverId = server._id.toString();
			const { driver: d, seen } = driver();
			const paused = world(true);
			expect(await recoverDriverServers({ driver: d, ...paused })).toBe(1);
			expect(seen).toEqual({ halted: [serverId], recovered: [] });
			const kept = await stored(serverId);
			expect(kept).toMatchObject({
				agentConnected: false,
				desiredState: "running",
				powerState: null,
				status: "hibernated",
				statusMessage: PAUSE_TEXT,
				vmCreatedAt: null,
			});
			// G1: a token nobody holds, so the old agent cannot connect again.
			expect(kept?.agentTokenHash).not.toBe("old");
			expect(kept?.agentTokenHashNext ?? null).toBeNull();
			// Its running time is metered up to now, as after a hibernate job.
			expect(kept?.billing.vmRoundUps).toHaveLength(1);
			expect(kept?.billing.vmRoundUps?.[0]).toMatchObject({
				createdAt: vmCreatedAt,
				planId: "ember",
				userId: "owner",
			});
			// The wake that brings it back is queued and held.
			const [wake] = await ProvisionJob.find({ serverId }).lean();
			expect(wake).toMatchObject({
				action: "wake",
				context: { reason: STARTS_PAUSED_BOOT_REASON },
				status: "queued",
			});
			expect(await paused.queue.claimNext("worker-1")).toBeNull();
			// A second boot with the switch still on changes nothing more.
			expect(await recoverDriverServers({ driver: d, ...paused })).toBe(0);
			expect(await jobsOf(serverId)).toEqual(["wake:queued"]);
			// The first boot without the switch wakes it.
			const claimed = await world(false).queue.claimNext("worker-1");
			expect(claimed).toMatchObject({ action: "wake", status: "running" });
		}
	);

	itMongo(
		"paused: a halt that fails records an error (still metered), takes the token and queues the held wake",
		async () => {
			const vmCreatedAt = new Date(Date.now() - 30 * 60_000);
			const server = await createGameServer("owner", {
				agentTokenHash: "old",
				billing: { mode: "usage" },
				vmCreatedAt,
			});
			const serverId = server._id.toString();
			const failing: Pick<ProvisionDriver, "halt" | "recover"> = {
				halt: () => Promise.reject(new Error("no such process")),
				recover: () => Promise.reject(new Error("must not respawn")),
			};
			expect(
				await recoverDriverServers({ driver: failing, ...world(true) })
			).toBe(1);
			const after = await stored(serverId);
			expect(after).toMatchObject({
				agentConnected: false,
				desiredState: "running",
				status: "error",
				statusMessage: HALT_FAILED_MESSAGE,
				vmCreatedAt,
			});
			expect(after?.agentTokenHash).not.toBe("old");
			expect(after?.billing.vmRoundUps ?? []).toHaveLength(0);
			expect(await jobsOf(serverId)).toEqual(["wake:queued"]);
		}
	);

	itMongo(
		"paused: asleep, stopped by its user or already queued servers are left alone",
		async () => {
			const asleep = await createGameServer("owner", {
				desiredState: "hibernated",
				status: "hibernated",
			});
			const queued = await createGameServer("owner");
			const paused = world(true);
			await paused.queue.enqueue(queued._id.toString(), "hibernate");
			const { driver: d, seen } = driver();
			expect(await recoverDriverServers({ driver: d, ...paused })).toBe(0);
			expect(seen).toEqual({ halted: [], recovered: [] });
			expect(
				(await stored(asleep._id.toString()))?.statusMessage ?? null
			).toBeNull();
			expect((await stored(queued._id.toString()))?.status).toBe("active");
		}
	);

	itMongo(
		"switch off: agents are respawned with a fresh token, as before",
		async () => {
			const server = await createGameServer("owner", { agentTokenHash: "old" });
			const serverId = server._id.toString();
			const { driver: d, seen } = driver();
			expect(await recoverDriverServers({ driver: d, ...world(false) })).toBe(
				1
			);
			expect(seen).toEqual({ halted: [], recovered: [serverId] });
			const after = await stored(serverId);
			expect(after?.status).toBe("active");
			expect(after?.statusMessage ?? null).toBeNull();
			expect(after?.agentTokenHash).not.toBe("old");
			expect(await jobsOf(serverId)).toEqual([]);
		}
	);

	for (const startsPaused of [true, false]) {
		itMongo(
			`switch ${startsPaused ? "on" : "off"}: servers on machines of their own keep running untouched`,
			async () => {
				const agent = { agentConnected: true, agentTokenHash: "old" };
				const [free, paid, local] = await Promise.all([
					createGameServer("owner", {
						...agent,
						complimentary: {
							createdAt: new Date(),
							createdBy: "ops@example.test",
							provider: "azure",
							region: "southeastasia",
							size: "Standard_B2als_v2",
						},
					}),
					createGameServer("owner", {
						...agent,
						host: {
							location: "fsn1",
							placedAt: new Date(),
							provider: "hetzner-cloud",
						},
					}),
					createGameServer("owner", agent),
				]);
				const { driver: d, seen } = driver();
				const platform = { ...d, name: "local" } as ProvisionDriver;
				const routed = new AdminRoutedDriver(
					new PaidHostRoutedDriver(platform, {}, null),
					{}
				);
				// Only the local server counts, is stopped or is respawned.
				expect(
					await recoverDriverServers({ driver: routed, ...world(startsPaused) })
				).toBe(1);
				const localId = local._id.toString();
				expect(seen).toEqual(
					startsPaused
						? { halted: [localId], recovered: [] }
						: { halted: [], recovered: [localId] }
				);
				for (const server of [free, paid]) {
					const serverId = server._id.toString();
					expect(await stored(serverId)).toMatchObject({
						agentConnected: true,
						agentTokenHash: "old",
						status: "active",
					});
					expect(await jobsOf(serverId)).toEqual([]);
				}
			}
		);
	}

	itMongo(
		"a start job queued before the switch came on says why it waits",
		async () => {
			const [waking, sleeping, gone] = await Promise.all([
				createGameServer("owner", {
					status: "hibernated",
					statusMessage: "Wake queued",
				}),
				createGameServer("owner", { statusMessage: "Hibernation queued" }),
				createGameServer("owner", {
					status: "deleting",
					statusMessage: "Deleting",
				}),
			]);
			const open = world(false).queue;
			await open.enqueue(waking._id.toString(), "wake");
			await open.enqueue(sleeping._id.toString(), "hibernate");
			await open.enqueue(gone._id.toString(), "deploy");
			expect(await announceHeldStarts(world(false))).toBe(0);
			expect((await stored(waking._id.toString()))?.statusMessage).toBe(
				"Wake queued"
			);
			expect(await announceHeldStarts(world(true))).toBe(2);
			expect((await stored(waking._id.toString()))?.statusMessage).toBe(
				PAUSE_TEXT
			);
			expect((await stored(sleeping._id.toString()))?.statusMessage).toBe(
				"Hibernation queued"
			);
			expect((await stored(gone._id.toString()))?.statusMessage).toBe(
				"Deleting"
			);
		}
	);
});

describe("starts paused: a payment that arrives is kept, its start is held", () => {
	const polar = {
		subscriptions: {
			get: (args: { id: string }) =>
				Promise.resolve({ id: args.id, status: "active" }),
		},
	} as unknown as PolarClient;

	for (const startsPaused of [true, false]) {
		itMongo(`paid create, switch ${startsPaused ? "on" : "off"}`, async () => {
			const { queue, store } = world(startsPaused);
			const billing = new BillingService({
				mode: "subscription",
				polar,
				products: { ember: "prod_ember" },
				queue,
				store,
				successUrl: "https://app.test/success",
			});
			const server = await createGameServer("user-9", {
				billing: { mode: "subscription" },
				status: "pending_payment",
			});
			const serverId = server._id.toString();
			await billing.webhookHandlers().onOrderPaid?.({
				data: {
					checkoutId: "chk_1",
					customer: { externalId: "user-9" },
					customerId: "cus_1",
					metadata: { serverId },
					productId: "prod_ember",
					subscription: {
						currentPeriodEnd: new Date("2030-01-01"),
						metadata: { serverId },
					},
					subscriptionId: "sub_1",
				},
			} as never);
			const paid = await stored(serverId);
			expect(paid?.status).toBe("queued");
			expect(paid?.billing.subscriptionId).toBe("sub_1");
			expect(await jobsOf(serverId)).toEqual(["deploy:queued"]);
			expect(paid?.statusMessage).toBe(
				startsPaused ? PAUSE_TEXT : "Payment received, queued for provisioning"
			);
			const claimed = await queue.claimNext("worker-1");
			if (startsPaused) {
				expect(claimed).toBeNull();
			} else {
				expect(claimed).toMatchObject({ action: "deploy", status: "running" });
			}
		});
	}
});
