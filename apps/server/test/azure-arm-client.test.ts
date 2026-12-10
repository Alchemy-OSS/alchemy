import { describe, expect, test } from "bun:test";
import { FAKE_ARM_BEARER as TEST_BEARER } from "../src/dev/fake-arm";
import { ArmError, createArmClient, REDACTED } from "../src/nodes/arm-client";
import { FakeArm, testAzureConfig } from "./helpers/fake-arm";

/**
 * The ARM REST client (arm-client.ts) at the HTTP boundary: the service
 * principal's token (fetched once, reused), retries of throttled calls,
 * long-running operations, and errors that never carry the client secret
 * or a bearer token.
 */

const CONFIG = testAzureConfig();
const VM_PATH = `/subscriptions/${CONFIG.subscriptionId}/resourceGroups/${CONFIG.resourceGroup}/providers/Microsoft.Compute/virtualMachines/alch-ryu-x-vm`;

describe("ARM client", () => {
	test("signs in once with client credentials and sends the bearer token", async () => {
		const arm = new FakeArm();
		const client = arm.client();
		expect(
			await client.call({
				apiVersion: "2024-07-01",
				method: "GET",
				notFoundOk: true,
				path: VM_PATH,
			})
		).toBeNull();
		await client.call({
			apiVersion: "2024-07-01",
			method: "GET",
			notFoundOk: true,
			path: VM_PATH,
		});
		expect(arm.tokenRequests).toBe(1);
		expect(arm.authorizations).toEqual([
			`Bearer ${TEST_BEARER}`,
			`Bearer ${TEST_BEARER}`,
		]);
	});

	test("a 404 throws unless the call allows it", async () => {
		const client = new FakeArm().client();
		const error = await client
			.call({ apiVersion: "2024-07-01", method: "GET", path: VM_PATH })
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(ArmError);
		expect((error as ArmError).status).toBe(404);
		expect((error as ArmError).code).toBe("ResourceNotFound");
	});

	test("throttled (429) and 5xx answers are retried", async () => {
		let answered = 0;
		const arm = new FakeArm();
		const statuses = [429, 503, 200];
		const client = createArmClient({
			clientId: CONFIG.clientId,
			clientSecret: CONFIG.clientSecret,
			fetch: ((input: Request | string | URL, init?: RequestInit) => {
				if (String(input).includes("login.microsoftonline.com")) {
					return arm.fetch(input, init);
				}
				const status = statuses[answered] ?? 200;
				answered += 1;
				return Promise.resolve(
					new Response(status === 200 ? '{"id":"vm"}' : "busy", {
						headers: { "retry-after": "1" },
						status,
					})
				);
			}) as typeof fetch,
			sleep: () => Promise.resolve(),
			tenantId: CONFIG.tenantId,
		});
		expect(
			await client.call({ apiVersion: "1", method: "GET", path: VM_PATH })
		).toEqual({ id: "vm" });
		expect(answered).toBe(3);
	});

	test("a failed long-running operation throws its error code", async () => {
		const arm = new FakeArm();
		const client = createArmClient({
			clientId: CONFIG.clientId,
			clientSecret: CONFIG.clientSecret,
			fetch: ((input: Request | string | URL, init?: RequestInit) => {
				const url = String(input);
				if (url.includes("login.microsoftonline.com")) {
					return arm.fetch(input, init);
				}
				if (url.includes("/operations/1")) {
					return Promise.resolve(
						Response.json({
							error: { code: "AllocationFailed", message: "no room" },
							status: "Failed",
						})
					);
				}
				return Promise.resolve(
					new Response(null, {
						headers: {
							"azure-asyncoperation":
								"https://management.azure.com/operations/1",
						},
						status: 201,
					})
				);
			}) as typeof fetch,
			sleep: () => Promise.resolve(),
			tenantId: CONFIG.tenantId,
		});
		await expect(
			client.call({ apiVersion: "1", body: {}, method: "PUT", path: VM_PATH })
		).rejects.toThrow("AllocationFailed");
	});

	test("a sign-in failure names neither the secret nor Entra's echo of it", async () => {
		const arm = new FakeArm();
		arm.tokenFailure = {
			body: {
				error: "invalid_client",
				error_description: `bad secret ${CONFIG.clientSecret}`,
			},
			status: 401,
		};
		const error = (await arm
			.client()
			.call({ apiVersion: "1", method: "GET", path: VM_PATH })
			.catch((caught: unknown) => caught)) as ArmError;
		expect(error.code).toBe("AuthenticationFailed");
		expect(error.message).not.toContain(CONFIG.clientSecret);
		expect(error.stack ?? "").not.toContain(CONFIG.clientSecret);
	});

	test("an ARM error that echoes the secret or the bearer token is redacted", async () => {
		const arm = new FakeArm();
		arm.failWith = () =>
			new ArmError(
				400,
				"InvalidRequest",
				`saw ${CONFIG.clientSecret} and Bearer ${TEST_BEARER}`
			);
		const error = (await arm
			.client()
			.call({ apiVersion: "1", method: "GET", path: VM_PATH })
			.catch((caught: unknown) => caught)) as ArmError;
		expect(error).toBeInstanceOf(ArmError);
		for (const text of [error.message, error.stack ?? ""]) {
			expect(text).not.toContain(CONFIG.clientSecret);
			expect(text).not.toContain(TEST_BEARER);
		}
		expect(error.message).toContain(REDACTED);
	});
});
