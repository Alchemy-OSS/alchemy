/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	buildCreateKeyInput,
	DEFAULT_KEY_DRAFT,
	scopeSummary,
} from "./api-keys-view";

const draft = {
	...DEFAULT_KEY_DRAFT,
	createMax: "2",
	name: "Test servers",
	servers: "created" as const,
};

describe("a key that creates servers", () => {
	test("reaches only those, with a limit", () => {
		const result = buildCreateKeyInput(draft);
		expect(result.ok && result.input.scope).toMatchObject({
			createServers: { max: 2 },
			serverIds: "created",
		});
	});

	test("needs a whole number from 1 to 100", () => {
		for (const createMax of ["", "0", "1.5", "101", "x"]) {
			expect(buildCreateKeyInput({ ...draft, createMax }).ok).toBe(false);
		}
	});

	test("the key list says what it reaches", () => {
		expect(
			scopeSummary(
				{
					createServers: { max: 2 },
					ownerKey: false,
					permissions: ["power"],
					serverIds: "created",
				},
				new Map()
			).servers
		).toBe("Servers it creates, up to 2");
	});
});
