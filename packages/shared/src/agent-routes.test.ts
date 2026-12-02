import { describe, expect, test } from "bun:test";

import {
	assertJsonAnswer,
	summarySentence,
	withoutOmittedFields,
} from "./agent-routes";
import type { ApiRoute } from "./openapi";

/** The rules the MCP tool generator and the SDK route generator share. */

const route = (fields: Partial<ApiRoute>): ApiRoute =>
	({
		auth: "user",
		method: "GET",
		path: "/api/servers/{id}/jobs",
		since: "v1",
		summary: "Jobs",
		tag: "Servers",
		...fields,
	}) as ApiRoute;

describe("summary sentences", () => {
	test("end with one full stop, also after a bracket", () => {
		expect(
			summarySentence(route({ summary: "Provisioning jobs (summaries)" }))
		).toBe("Provisioning jobs (summaries).");
		expect(summarySentence(route({ summary: " Done. " }))).toBe("Done.");
		expect(summarySentence(route({ summary: "Ready?" }))).toBe("Ready?");
	});
});

describe("JSON answers", () => {
	test("a redirect or a stream needs a deny reason", () => {
		expect(() => assertJsonAnswer(route({}))).not.toThrow();
		expect(() =>
			assertJsonAnswer(route({ responseKind: "json" }))
		).not.toThrow();
		expect(() => assertJsonAnswer(route({ responseKind: "redirect" }))).toThrow(
			"give it agent.deny"
		);
	});
});

describe("omitted input fields", () => {
	test("are removed wherever they appear", () => {
		const schema = {
			anyOf: [
				{ properties: { trial: { type: "boolean" } }, type: "object" },
				{ properties: { name: { type: "string" } }, type: "object" },
			],
			properties: {
				name: { type: "string" },
				nested: {
					properties: { staticIp: { type: "boolean" }, x: { type: "number" } },
					required: ["staticIp", "x"],
					type: "object",
				},
				staticIp: { type: "boolean" },
				tokens: {
					items: {
						properties: { turnstileToken: { type: "string" } },
						type: "object",
					},
					type: "array",
				},
			},
			required: ["name", "staticIp"],
			type: "object",
		};
		expect(withoutOmittedFields(schema)).toEqual({
			anyOf: [
				{ properties: {}, type: "object" },
				{ properties: { name: { type: "string" } }, type: "object" },
			],
			properties: {
				name: { type: "string" },
				nested: {
					properties: { x: { type: "number" } },
					required: ["x"],
					type: "object",
				},
				tokens: { items: { properties: {}, type: "object" }, type: "array" },
			},
			required: ["name"],
			type: "object",
		});
	});
});
