/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	accountWebhookUrlProblem,
	deletedServerIds,
	deliveryStatusView,
	isTryDue,
} from "./account-webhook";

describe("account webhook", () => {
	test("only a full https URL is accepted", () => {
		expect(accountWebhookUrlProblem(" https://example.com/hooks ")).toBeNull();
		expect(accountWebhookUrlProblem("  ")).toContain("Enter the URL");
		expect(accountWebhookUrlProblem("http://example.com")).toContain(
			"https://"
		);
		expect(accountWebhookUrlProblem("example.com")).toContain("https://");
		expect(
			accountWebhookUrlProblem(`https://example.com/${"a".repeat(2048)}`)
		).toContain("at most 2048");
	});

	test("a waiting delivery says whether it was tried before", () => {
		const label = (attempts: number, status: "failed" | "pending" | "sent") =>
			deliveryStatusView({ attempts, status }).label;
		expect(label(0, "pending")).toBe("Waiting");
		expect(label(2, "pending")).toBe("Retrying");
		expect(label(1, "sent")).toBe("Delivered");
		expect(label(20, "failed")).toBe("Failed");
	});

	test("a try is due once its time has come", () => {
		const now = Date.parse("2026-01-01T00:00:00.000Z");
		expect(isTryDue("2026-01-01T00:00:00.000Z", now)).toBe(true);
		expect(isTryDue("2026-01-01T00:00:30.000Z", now)).toBe(false);
	});

	test("knows which servers are gone", () => {
		const gone = deletedServerIds([
			{ event: "server.deleted", serverId: "a" },
			{ event: "server.created", serverId: "a" },
			{ event: "server.created", serverId: "b" },
		]);
		expect(gone.has("a")).toBe(true);
		expect(gone.has("b")).toBe(false);
	});
});
