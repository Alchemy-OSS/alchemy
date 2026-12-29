/// <reference types="bun" />
import { describe, expect, test } from "bun:test";

import {
	buildCreateKeyInput,
	DEFAULT_KEY_DRAFT,
	KEY_ADOPTS_SERVERS,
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

describe("a key that adopts servers", () => {
	const adopts = { ...draft, servers: KEY_ADOPTS_SERVERS } as const;

	test("gets that scope and nothing of the hidden permissions", () => {
		const result = buildCreateKeyInput({
			...adopts,
			createMax: "",
			ownerKey: true,
			permissions: [],
		});
		expect(result.ok && result.input.scope).toEqual({
			adoptServers: true,
			ownerKey: false,
			permissions: ["console.read"],
			serverIds: "created",
		});
	});

	test("the key list says what it may do", () => {
		const scope = {
			adoptServers: true as const,
			ownerKey: false,
			permissions: ["console.read" as const],
			serverIds: "created" as const,
		};
		expect(scopeSummary(scope, new Map())).toEqual({
			permissions: "Adopt and detach only",
			servers: "Servers it adopts",
		});
		expect(
			scopeSummary({ ...scope, createServers: { max: 2 } }, new Map())
		).toEqual({
			permissions: "1 permission",
			servers: "Servers it creates, up to 2, and adopts servers",
		});
	});
});
