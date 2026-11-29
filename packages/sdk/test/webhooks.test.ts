import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
	SIGNATURE_HEADER,
	SIGNATURE_TOLERANCE_SECONDS,
	verifyWebhook,
	WebhookVerificationError,
} from "../src/index";

const SECRET = "whsec_test_secret";
const NOW = 1_800_000_000;
const BODY = JSON.stringify({
	data: {},
	event: "server.crashed",
	id: "d1",
	message: "The game crashed",
	occurredAt: "2026-11-28T00:00:00.000Z",
	server: { id: "s1", name: "Lobby" },
	severity: "critical",
	test: false,
	title: "Server crashed",
	version: 1,
});

/**
 * The signature the platform sends: the hex HMAC-SHA256 of
 * `<timestamp>.<raw body>`. `contract.test.ts` checks this against the
 * platform's own signing code.
 */
function signature(body = BODY, secret = SECRET, timestamp = NOW): string {
	return createHmac("sha256", secret)
		.update(`${timestamp}.${body}`)
		.digest("hex");
}

/** A header signed the way the platform signs deliveries. */
function signed(body = BODY, secret = SECRET, timestamp = NOW): string {
	return `t=${timestamp},v1=${signature(body, secret, timestamp)}`;
}

describe("verifyWebhook", () => {
	test("accepts a delivery signed by the platform and returns its payload", async () => {
		const event = await verifyWebhook({
			body: BODY,
			header: signed(),
			nowSeconds: NOW + 10,
			secret: SECRET,
		});
		expect(event.event).toBe("server.crashed");
		expect(event.server.name).toBe("Lobby");
	});

	test("reads the header from a Headers object", async () => {
		const headers = new Headers({ [SIGNATURE_HEADER]: signed() });
		const event = await verifyWebhook({
			body: BODY,
			header: headers,
			nowSeconds: NOW,
			secret: SECRET,
		});
		expect(event.id).toBe("d1");
	});

	test("refuses a changed body, a wrong secret and a stale delivery", async () => {
		const header = signed();
		const base = { body: BODY, header, nowSeconds: NOW, secret: SECRET };
		await expect(
			verifyWebhook({ ...base, body: BODY.replace("Lobby", "Other") })
		).rejects.toThrow(WebhookVerificationError);
		await expect(
			verifyWebhook({ ...base, secret: "whsec_other" })
		).rejects.toThrow("does not match");
		await expect(
			verifyWebhook({
				...base,
				nowSeconds: NOW + SIGNATURE_TOLERANCE_SECONDS + 1,
			})
		).rejects.toThrow("too old");
	});

	test("refuses a missing or malformed header and an empty secret", async () => {
		const base = { body: BODY, nowSeconds: NOW, secret: SECRET };
		for (const header of [
			null,
			undefined,
			"",
			"t=abc,v1=00",
			`t=${NOW}`,
			"nonsense",
		]) {
			await expect(verifyWebhook({ ...base, header })).rejects.toThrow(
				WebhookVerificationError
			);
		}
		await expect(
			verifyWebhook({ ...base, header: signed(), secret: "" })
		).rejects.toThrow("No signing secret");
	});

	test("accepts one valid signature among several (secret rotation)", async () => {
		const valid = signature();
		const header = `t=${NOW},v1=${"0".repeat(64)},v1=${valid}`;
		await expect(
			verifyWebhook({ body: BODY, header, nowSeconds: NOW, secret: SECRET })
		).resolves.toBeDefined();
	});
});
