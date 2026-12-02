import { describe, expect, it } from "bun:test";
import { pricingBody } from "@alchemy/shared/price-watch/fixtures";
import { alertsAtAttempt, retryDelayMs } from "../src/price-watch/retry";
import { fetchEcbRate, fetchHetznerPricing } from "../src/price-watch/sources";
import {
	PlatformJob,
	type PlatformJobSpec,
} from "../src/scheduler/platform-job";
import { memoryLease } from "./helpers/price-watch-fakes";

const T0 = new Date("2026-12-01T00:00:00.000Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

const ECB_XML = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
	<Cube>
		<Cube time='2026-11-30'>
			<Cube currency='USD' rate='1.0894'/>
			<Cube currency='JPY' rate='163.21'/>
		</Cube>
	</Cube>
</gesmes:Envelope>`;

const answer = (body: string, status = 200) =>
	(() =>
		Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch;

describe("price watch sources", () => {
	it("reads the USD rate and its date from the ECB daily rates", async () => {
		expect(await fetchEcbRate(answer(ECB_XML))).toEqual({
			ok: true,
			value: { date: "2026-11-30", rate: 1.0894 },
		});
	});

	it("returns a failure instead of throwing on an ECB error, a body without USD, or a network error", async () => {
		expect(await fetchEcbRate(answer("busy", 503))).toEqual({
			error: "The ECB answered 503",
			ok: false,
		});
		expect(
			(await fetchEcbRate(answer("<Cube time='2026-11-30'></Cube>"))).ok
		).toBe(false);
		const offline = (() =>
			Promise.reject(
				new Error("getaddrinfo ENOTFOUND")
			)) as unknown as typeof fetch;
		expect(await fetchEcbRate(offline)).toEqual({
			error: "getaddrinfo ENOTFOUND",
			ok: false,
		});
	});

	it("reads Hetzner prices through the shared reader and skips the read when the budget is at its reserve", async () => {
		const body = pricingBody();
		const paths: string[] = [];
		const reader = {
			get: (path: string) => {
				paths.push(path);
				return Promise.resolve(body);
			},
		};
		const open = { admittedActions: () => null };
		expect(await fetchHetznerPricing({ budget: open, reader })).toEqual({
			ok: true,
			value: body,
		});
		expect(paths).toEqual(["/pricing"]);
		const low = { admittedActions: () => ["wake"] as const };
		expect((await fetchHetznerPricing({ budget: low, reader })).ok).toBe(false);
		expect(paths).toHaveLength(1);
		const failing = { get: () => Promise.reject(new Error("HTTP 503")) };
		expect(
			await fetchHetznerPricing({ budget: open, reader: failing })
		).toEqual({
			error: "HTTP 503",
			ok: false,
		});
	});
});

describe("retry pacing", () => {
	it("waits longer after each failure, capped at 6 hours", () => {
		expect(retryDelayMs(0)).toBe(0);
		expect(retryDelayMs(1)).toBe(5 * 60_000);
		expect(retryDelayMs(2)).toBe(10 * 60_000);
		expect(retryDelayMs(20)).toBe(6 * 60 * 60_000);
	});

	it("alerts at the 1st, 4th, 16th and 64th failure only", () => {
		const alerted = Array.from({ length: 70 }, (_, index) => index + 1).filter(
			alertsAtAttempt
		);
		expect(alerted).toEqual([1, 4, 16, 64]);
	});
});

function recordingSpec(due: boolean[], failRun = false) {
	const log: string[] = [];
	const spec: PlatformJobSpec = {
		due: () => Promise.resolve(due.shift() ?? false),
		followUp: () => {
			log.push("followUp");
			return Promise.resolve();
		},
		lockName: "test-job",
		refresh: () => {
			log.push("refresh");
			return Promise.resolve();
		},
		run: () => {
			log.push("run");
			return failRun ? Promise.reject(new Error("boom")) : Promise.resolve();
		},
	};
	return { log, spec };
}

describe("PlatformJob", () => {
	it("runs at the first check, then only when due, with the follow-up at every check", async () => {
		const { log, spec } = recordingSpec([false, true]);
		const job = new PlatformJob(spec, 60_000, memoryLease());
		expect(await job.tick(T0)).toBe(true);
		expect(await job.tick(at(60_000))).toBe(false);
		expect(await job.tick(at(120_000))).toBe(true);
		expect(log).toEqual([
			"refresh",
			"run",
			"followUp",
			"refresh",
			"followUp",
			"refresh",
			"run",
			"followUp",
		]);
		expect(job.lastTickAt).toEqual(at(120_000));
	});

	it("only refreshes while another instance holds the lease", async () => {
		const lease = memoryLease();
		lease.holder = "other-instance";
		const { log, spec } = recordingSpec([]);
		const job = new PlatformJob(spec, 60_000, lease);
		expect(await job.tick(T0)).toBe(false);
		expect(log).toEqual(["refresh"]);
		expect(await job.runNow(() => Promise.resolve(), T0)).toBe(false);
	});

	it("retries a failed startup run at the next check instead of waiting for it to be due", async () => {
		const { log, spec } = recordingSpec([false], true);
		const job = new PlatformJob(spec, 60_000, memoryLease());
		expect(await job.tick(T0)).toBe(false);
		expect(await job.tick(at(60_000))).toBe(false);
		expect(log.filter((entry) => entry === "run")).toHaveLength(2);
	});
});
