import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AZURE_ENV } from "../src/config-azure";
import { HETZNER_NODE_ENV } from "../src/config-hetzner-nodes";
import { NODE_HTTPS_ENV } from "../src/config-node-https";
import { NODE_API_ENV } from "../src/config-nodes";
import { OVH_ENV } from "../src/config-ovh";
import { PAID_HETZNER_ENV, PAID_OVH_ENV } from "../src/config-paid-hosts";

/**
 * The server reads its environment through the varlock schema
 * (apps/server/.env.schema): a name the config parses but the schema does
 * not declare never reaches the config in a deployed API, so the setting
 * would silently be off. Every name of the node config must be declared.
 */

const LINE_BREAK = /\r?\n/;
const schema = readFileSync(join(import.meta.dir, "../.env.schema"), "utf8");
const declared = new Set(
	[...schema.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1])
);
/** The comment block right above a name's line. */
const commentOf = (name: string): string => {
	const lines = schema.split(LINE_BREAK);
	const index = lines.findIndex((line) => line.startsWith(`${name}=`));
	const block: string[] = [];
	for (let at = index - 1; at >= 0 && lines[at]?.startsWith("#"); at -= 1) {
		block.unshift(lines[at] as string);
	}
	return block.join("\n");
};

describe("node config names and the env schema", () => {
	test("every AZURE_*, NODE_API_*, NODE_LIMIT_*, NODE_HTTPS_*, NODE_HETZNER_*, OVH_*, PAID_HETZNER_* and PAID_OVH_* name the config reads is declared", () => {
		const names = [
			...Object.values(AZURE_ENV),
			...Object.values(NODE_API_ENV),
			...Object.values(NODE_HTTPS_ENV),
			...Object.values(HETZNER_NODE_ENV),
			...Object.values(OVH_ENV),
			...Object.values(PAID_HETZNER_ENV),
			...Object.values(PAID_OVH_ENV),
		];
		expect(names.length).toBeGreaterThan(50);
		expect(names.filter((name) => !declared.has(name))).toEqual([]);
	});

	test("the replaced name AZURE_VM_SIZES is gone, and every node name is optional", () => {
		expect(declared.has("AZURE_VM_SIZES")).toBe(false);
		for (const name of [
			...Object.values(AZURE_ENV),
			...Object.values(NODE_HTTPS_ENV),
			...Object.values(HETZNER_NODE_ENV),
			...Object.values(NODE_API_ENV),
			...Object.values(OVH_ENV),
			...Object.values(PAID_HETZNER_ENV),
			...Object.values(PAID_OVH_ENV),
		]) {
			expect(`${name}: ${commentOf(name)}`).toContain("@optional");
		}
	});

	test("the secrets are not marked public", () => {
		for (const name of [
			AZURE_ENV.clientSecret,
			HETZNER_NODE_ENV.token,
			NODE_API_ENV.keys,
			NODE_HTTPS_ENV.cloudflareToken,
			NODE_HTTPS_ENV.key,
			OVH_ENV.applicationKey,
			OVH_ENV.applicationSecret,
			OVH_ENV.consumerKey,
			PAID_HETZNER_ENV.token,
			PAID_OVH_ENV.applicationKey,
			PAID_OVH_ENV.applicationSecret,
			PAID_OVH_ENV.consumerKey,
			PAID_OVH_ENV.sshKey,
		]) {
			expect(`${name}: ${commentOf(name)}`).not.toContain("@public");
		}
	});
});
