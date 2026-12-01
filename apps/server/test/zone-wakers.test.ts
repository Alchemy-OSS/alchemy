import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { resolve } from "node:path";
import { closeDb, createDb, syncIndexes } from "@alchemy/db";
import { ZoneWakerDeploy } from "@alchemy/db/models/zone-waker-deploy.model";
import type { LocationId, NetworkZone } from "@alchemy/shared/plans";

import { AlchemyDriver } from "../src/provisioner/drivers/alchemy";
import type { DriverContext } from "../src/provisioner/drivers/types";
import {
	createZoneWakers,
	mongoZoneWakerStore,
	ZONE_WAKER_LEASE_MS,
	type ZoneWakerClaim,
	type ZoneWakerDeps,
	type ZoneWakerOutcome,
	type ZoneWakerStore,
	ZoneWakers,
	zoneWakerRetryDelayMs,
} from "../src/services/zone-wakers";
import { mongoTest, startTestMongo, type TestMongo } from "./helpers/mongo";

const NOW = new Date("2026-12-01T12:00:00Z");
const MINUTE = 60_000;

/** A promise the test settles by hand (a deploy that is still running). */
function deferred<T>() {
	let resolvePromise: (value: T) => void = () => undefined;
	let rejectPromise: (error: unknown) => void = () => undefined;
	const promise = new Promise<T>((res, rej) => {
		resolvePromise = res;
		rejectPromise = rej;
	});
	return { promise, reject: rejectPromise, resolve: resolvePromise };
}

interface Finished {
	claim: ZoneWakerClaim;
	outcome: ZoneWakerOutcome;
	zone: NetworkZone;
}

/** A store that grants one claim per zone until it is finished. */
function memoryStore() {
	const claimed = new Map<NetworkZone, LocationId>();
	const finished: Finished[] = [];
	let attempts = 0;
	const store: ZoneWakerStore = {
		claim: (zone, location, now) => {
			if (claimed.has(zone)) {
				return Promise.resolve(null);
			}
			claimed.set(zone, location);
			attempts += 1;
			return Promise.resolve({ attempts, startedAt: now });
		},
		finish: (zone, claim, outcome) => {
			claimed.delete(zone);
			finished.push({ claim, outcome, zone });
			return Promise.resolve();
		},
	};
	return { claimed, finished, store };
}

function zoneWakers(overrides: Partial<ZoneWakerDeps> = {}) {
	const memory = memoryStore();
	const deployed: LocationId[] = [];
	const failures: Parameters<NonNullable<ZoneWakerDeps["onFailed"]>>[0][] = [];
	const wakers = new ZoneWakers({
		deploy: (location) => {
			deployed.push(location);
			return Promise.resolve("9001");
		},
		hasLiveWaker: () => Promise.resolve(false),
		now: () => NOW,
		onFailed: (info) => failures.push(info),
		store: memory.store,
		...overrides,
	});
	return { deployed, failures, memory, wakers };
}

describe("zone wakers are deployed without an operator", () => {
	test("a zone with a live waker gets nothing new", async () => {
		const { deployed, memory, wakers } = zoneWakers({
			hasLiveWaker: () => Promise.resolve(true),
		});
		expect(await wakers.ensure("ash")).toBe("live");
		await wakers.settled();
		expect(deployed).toEqual([]);
		expect(memory.finished).toEqual([]);
	});

	test("the first Static IP server of a zone deploys that zone's waker, in the background", async () => {
		const running = deferred<string | null>();
		const deployed: LocationId[] = [];
		const { memory, wakers } = zoneWakers({
			deploy: (location) => {
				deployed.push(location);
				return running.promise;
			},
		});
		// Ashburn's zone is us-east; its waker runs in Ashburn.
		expect(await wakers.ensure("ash")).toBe("started");
		expect(deployed).toEqual(["ash"]);
		// The provisioning job does not wait for the deploy.
		expect(memory.finished).toEqual([]);
		// A second server in the zone while it deploys starts nothing.
		expect(await wakers.ensure("ash")).toBe("busy");
		expect(deployed).toEqual(["ash"]);
		running.resolve("9001");
		await wakers.settled();
		expect(memory.finished).toEqual([
			{
				claim: { attempts: 1, startedAt: NOW },
				outcome: { ok: true, serverId: "9001" },
				zone: "us-east",
			},
		]);
	});

	test("each network zone gets the waker of its own location", async () => {
		const { deployed, memory, wakers } = zoneWakers();
		for (const location of ["sin", "hil", "hel1"]) {
			expect(await wakers.ensure(location)).toBe("started");
		}
		await wakers.settled();
		expect(deployed).toEqual(["sin", "hil", "nbg1"]);
		expect(memory.finished.map((entry) => entry.zone)).toEqual([
			"ap-southeast",
			"us-west",
			"eu-central",
		]);
	});

	test("a failed deploy is recorded with its retry time and operators are told", async () => {
		const { failures, memory, wakers } = zoneWakers({
			deploy: () => Promise.reject(new Error("no cpx11 in stock in sin")),
		});
		expect(await wakers.ensure("sin")).toBe("started");
		await wakers.settled();
		const retryAt = new Date(NOW.getTime() + 30 * MINUTE);
		expect(memory.finished).toEqual([
			{
				claim: { attempts: 1, startedAt: NOW },
				outcome: { error: "no cpx11 in stock in sin", ok: false, retryAt },
				zone: "ap-southeast",
			},
		]);
		expect(failures).toEqual([
			{
				attempts: 1,
				error: "no cpx11 in stock in sin",
				location: "sin",
				retryAt,
				zone: "ap-southeast",
			},
		]);
	});

	test("an unknown location deploys nothing", async () => {
		const { deployed, wakers } = zoneWakers();
		expect(await wakers.ensure("lon1")).toBe("unknown_location");
		expect(deployed).toEqual([]);
	});

	test("retries wait 30 minutes, doubling, at most 6 hours", () => {
		expect(
			[1, 2, 3, 4, 5, 6, 12].map((attempts) => zoneWakerRetryDelayMs(attempts))
		).toEqual([
			30 * MINUTE,
			60 * MINUTE,
			120 * MINUTE,
			240 * MINUTE,
			360 * MINUTE,
			360 * MINUTE,
			360 * MINUTE,
		]);
	});

	test("only the alchemy driver with a project and a waker token deploys wakers", () => {
		const config = {
			hcloudToken: "hc",
			infraHostKeys: false,
			provisionerDriver: "alchemy" as const,
			publicApiUrl: "https://api.example.test",
			repoRoot: "/repo",
			sshKeys: null,
			wakerServerIds: {},
			wakerToken: "w".repeat(32),
		};
		const deps = {
			emailOperators: () => Promise.resolve(),
			secrets: [],
		};
		expect(createZoneWakers(config, deps)).toBeInstanceOf(ZoneWakers);
		expect(
			createZoneWakers({ ...config, provisionerDriver: "local" }, deps)
		).toBeNull();
		expect(createZoneWakers({ ...config, wakerToken: null }, deps)).toBeNull();
		expect(createZoneWakers({ ...config, hcloudToken: null }, deps)).toBeNull();
	});
});

describe("a deploy asks for its zone's waker only with a Static IP", () => {
	const ctx = (location: LocationId) =>
		({ server: { location } }) as unknown as DriverContext;
	const driverWith = (
		requestZoneWaker: (location: string) => Promise<unknown>
	) =>
		new AlchemyDriver({
			controlPlaneUrl: "https://api.test",
			dnsZone: null,
			hcloudToken: "x",
			repoRoot: resolve(import.meta.dir, "../../.."),
			requestZoneWaker,
			sshKeys: null,
		});

	test("with a Static IP the zone is asked; without one it is not", () => {
		const asked: string[] = [];
		const driver = driverWith((location) => {
			asked.push(location);
			return Promise.resolve("started");
		});
		driver.requestZoneWaker(ctx("sin"), true);
		driver.requestZoneWaker(ctx("ash"), false);
		expect(asked).toEqual(["sin"]);
	});

	test("a failed request never fails the job", async () => {
		const failing = deferred<unknown>();
		const driver = driverWith(() => failing.promise);
		expect(() => driver.requestZoneWaker(ctx("hil"), true)).not.toThrow();
		failing.reject(new Error("mongo down"));
		// Let the rejection settle: an uncaught one would fail this test.
		await new Promise((done) => setImmediate(done));
	});
});

let mongo: TestMongo | null = null;
const itMongo = mongoTest(() => mongo);

beforeAll(async () => {
	mongo = await startTestMongo();
	if (mongo) {
		await createDb({ DATABASE_URL: mongo.uri });
		await syncIndexes();
	}
}, 300_000);

afterAll(async () => {
	if (mongo) {
		await closeDb();
		await mongo.stop();
	}
});

beforeEach(async () => {
	if (mongo) {
		await ZoneWakerDeploy.deleteMany({});
	}
});

describe("zone waker deploys in MongoDB", () => {
	const later = (ms: number) => new Date(NOW.getTime() + ms);

	itMongo("one claim per zone; a finished deploy holds its lease", async () => {
		const claim = await mongoZoneWakerStore.claim("us-east", "ash", NOW);
		expect(claim).toEqual({ attempts: 1, startedAt: NOW });
		expect(
			await mongoZoneWakerStore.claim("us-east", "ash", later(MINUTE))
		).toBeNull();
		// Another zone is independent.
		expect(
			await mongoZoneWakerStore.claim("ap-southeast", "sin", NOW)
		).not.toBeNull();
		if (!claim) {
			throw new Error("no claim");
		}
		await mongoZoneWakerStore.finish(
			"us-east",
			claim,
			{ ok: true, serverId: "9001" },
			later(10 * MINUTE)
		);
		const doc = await ZoneWakerDeploy.findById("us-east").lean().exec();
		expect(doc).toMatchObject({
			hetznerServerId: "9001",
			location: "ash",
			status: "deployed",
		});
		// The waker may still be booting: no second deploy inside the lease.
		expect(
			await mongoZoneWakerStore.claim("us-east", "ash", later(20 * MINUTE))
		).toBeNull();
		// After the lease a zone whose waker never came up is deployed again.
		expect(
			await mongoZoneWakerStore.claim(
				"us-east",
				"ash",
				later(ZONE_WAKER_LEASE_MS + MINUTE)
			)
		).toMatchObject({ attempts: 2 });
	});

	itMongo("a failed zone waits for its retry time", async () => {
		const claim = await mongoZoneWakerStore.claim("us-west", "hil", NOW);
		if (!claim) {
			throw new Error("no claim");
		}
		await mongoZoneWakerStore.finish(
			"us-west",
			claim,
			{ error: "no stock", ok: false, retryAt: later(30 * MINUTE) },
			NOW
		);
		expect(
			await mongoZoneWakerStore.claim("us-west", "hil", later(29 * MINUTE))
		).toBeNull();
		expect(
			await mongoZoneWakerStore.claim("us-west", "hil", later(30 * MINUTE))
		).toMatchObject({ attempts: 2 });
		const doc = await ZoneWakerDeploy.findById("us-west").lean().exec();
		expect(doc).toMatchObject({ lastError: "no stock", status: "deploying" });
	});

	itMongo("a stale claim does not overwrite a newer deploy", async () => {
		const first = await mongoZoneWakerStore.claim("eu-central", "nbg1", NOW);
		const second = await mongoZoneWakerStore.claim(
			"eu-central",
			"nbg1",
			later(ZONE_WAKER_LEASE_MS + MINUTE)
		);
		if (!(first && second)) {
			throw new Error("no claim");
		}
		await mongoZoneWakerStore.finish(
			"eu-central",
			first,
			{ error: "timed out", ok: false, retryAt: later(MINUTE) },
			later(ZONE_WAKER_LEASE_MS + 2 * MINUTE)
		);
		const doc = await ZoneWakerDeploy.findById("eu-central").lean().exec();
		expect(doc).toMatchObject({ attempts: 2, status: "deploying" });
	});
});
