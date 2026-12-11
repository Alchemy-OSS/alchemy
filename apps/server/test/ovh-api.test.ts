import { describe, expect, test } from "bun:test";
import type { NodeErrorCode } from "@alchemy/shared/nodes";
import { nodeFailureOf } from "../src/nodes/node-errors";
import {
	OvhApi,
	OvhApiError,
	ovhApiRegion,
	ovhSignature,
} from "../src/nodes/ovh-api";
import { OvhCapacityError } from "../src/nodes/ovh-nodes";
import {
	FAKE_OVH_KEYS,
	FAKE_OVH_PROJECT,
	FAKE_OVH_URL,
	FakeOvh,
} from "./helpers/fake-ovh";

/**
 * The OVH API client against OVH faked at HTTP: every call is signed with
 * OVH's clock and stays inside the project, regions go out uppercase, reads
 * are tried again on a 5xx and writes are not, and an error never carries
 * a credential.
 */

describe("ovhSignature", () => {
	test("is OVH's $1$ sha1 of secret, consumer, method, URL, body and time", () => {
		expect(
			ovhSignature({
				applicationSecret: "secret",
				body: "",
				consumerKey: "consumer",
				method: "GET",
				timestamp: 1_366_560_945,
				url: "https://eu.api.ovh.com/1.0/auth/time",
			})
		).toBe(
			`$1$${new Bun.CryptoHasher("sha1").update("secret+consumer+GET+https://eu.api.ovh.com/1.0/auth/time++1366560945").digest("hex")}`
		);
	});
});

describe("OvhApi", () => {
	test("signed calls inside the project, with uppercase regions", async () => {
		const ovh = new FakeOvh();
		const { api } = ovh.nodes();
		expect(await api.listInstances("gra11")).toEqual([]);
		await api.createVolume({
			description: "d",
			name: "v",
			region: "gra11",
			size: 10,
			type: "high-speed",
		});
		expect(ovh.operations()).toEqual([
			"GET /instance?region=GRA11",
			"POST /volume",
		]);
		expect(ovh.calls[1]?.body).toMatchObject({ region: "GRA11", size: 10 });
		expect(ovhApiRegion("waw1")).toBe("WAW1");
	});

	test("a wrong secret is refused, and the error names no credential", async () => {
		const ovh = new FakeOvh();
		const { api } = ovh.nodes({ applicationSecret: "another-secret-value" });
		const error = await api.listVolumes("gra11").catch((caught) => caught);
		expect(error).toBeInstanceOf(OvhApiError);
		expect((error as OvhApiError).status).toBe(403);
		const text = `${(error as Error).message} ${JSON.stringify(error)}`;
		expect(text).toContain("GET /volume");
		for (const secret of [
			...Object.values(FAKE_OVH_KEYS),
			"another-secret-value",
		]) {
			expect(text).not.toContain(secret);
		}
	});

	test("reads are tried again on a 5xx; writes are not", async () => {
		const ovh = new FakeOvh();
		const { api } = ovh.nodes();
		ovh.failures.set("GET /flavor", { message: "busy", status: 503 });
		expect((await api.listFlavors("gra11")).length).toBeGreaterThan(0);
		expect(ovh.operations()).toEqual([
			"GET /flavor?region=GRA11",
			"GET /flavor?region=GRA11",
		]);
		ovh.failures.set("POST /volume", { message: "busy", status: 503 });
		await expect(
			api.createVolume({
				description: "d",
				name: "v",
				region: "gra11",
				size: 10,
				type: "high-speed",
			})
		).rejects.toThrow("OVH POST /volume failed: 503 busy");
		expect(ovh.volumes.size).toBe(0);
	});

	test("a 404 is not tried again", async () => {
		const ovh = new FakeOvh();
		const { api } = ovh.nodes();
		await expect(api.getInstance("missing")).rejects.toThrow("404");
		expect(ovh.calls).toHaveLength(1);
	});

	test("an OVH clock more than five minutes from ours is refused, not used to sign", async () => {
		// Our clock: 1_700_000_000 s. OVH's answer to GET /auth/time is `ovhTime`.
		const signedAt: string[] = [];
		const api = (ovhTime: unknown) =>
			new OvhApi({
				...FAKE_OVH_KEYS,
				baseUrl: FAKE_OVH_URL,
				fetch: (input, init) => {
					const isTime = new URL(input).pathname === "/1.0/auth/time";
					if (!isTime) {
						signedAt.push(init.headers["X-Ovh-Timestamp"] ?? "");
					}
					return Promise.resolve(Response.json(isTime ? ovhTime : []));
				},
				now: () => 1_700_000_000_000,
				projectId: FAKE_OVH_PROJECT,
				sleep: () => Promise.resolve(),
			});
		for (const ovhTime of [1_700_000_301, 1_699_999_699, 0, "soon", null]) {
			await expect(api(ovhTime).listVolumes("gra11")).rejects.toThrow(
				"not within 300 s of this host's clock"
			);
		}
		expect(signedAt).toEqual([]);
		for (const ovhTime of [1_700_000_300, 1_699_999_700, 1_700_000_002]) {
			expect(await api(ovhTime).listVolumes("gra11")).toEqual([]);
		}
		expect(signedAt).toEqual(["1700000300", "1699999700", "1700000002"]);
	});
});

describe("OVH failures as node error codes", () => {
	const apiError = (status: number, message: string) =>
		new OvhApiError({
			errorClass: null,
			message,
			operation: "POST /instance",
			status,
		});

	test("quota and capacity are told apart; the rest is internal", () => {
		const cases: [unknown, NodeErrorCode][] = [
			[new OvhCapacityError("quota_exceeded", "quota"), "quota_exceeded"],
			[
				new OvhCapacityError("capacity_unavailable", "none in stock"),
				"capacity_unavailable",
			],
			[apiError(429, "Too many requests"), "quota_exceeded"],
			[apiError(400, "Quota exceeded for cores"), "quota_exceeded"],
			[apiError(400, "Flavor b3-16 is out of stock"), "capacity_unavailable"],
			[
				apiError(400, "Insufficient resources in region"),
				"capacity_unavailable",
			],
			[apiError(400, "Invalid image"), "internal"],
			[
				new OvhApiError({
					errorClass: null,
					message: "Internal server error",
					operation: "GET /quota",
					status: 500,
				}),
				"internal",
			],
		];
		for (const [error, code] of cases) {
			expect(nodeFailureOf(error).code).toBe(code);
		}
	});
});
