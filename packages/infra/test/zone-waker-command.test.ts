import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

import {
	buildZoneWakerCommand,
	ZONE_WAKER_STACK_NAME,
	zoneWakerStackPath,
	zoneWakerStage,
} from "../src/zone-waker-command";

const repoRoot = resolve(import.meta.dir, "../../..");
const token = "w".repeat(40);

const options = {
	apiHost: "api.example.com",
	hcloudToken: "customer-project",
	hostKeys: false,
	location: "sin" as const,
	repoRoot,
	sshKeys: null,
	token,
};

describe("the control plane deploys a zone's waker (ZoneWaker stack)", () => {
	test("one stage per location, with exactly the waker variables", () => {
		const { cmd, cwd, env } = buildZoneWakerCommand("deploy", options);
		expect(cwd).toBe(repoRoot);
		expect(cmd.slice(2)).toEqual([
			"deploy",
			"--config",
			zoneWakerStackPath(repoRoot),
			"--stage",
			"waker-sin",
			"--yes",
			"--no-input",
		]);
		expect(existsSync(zoneWakerStackPath(repoRoot))).toBe(true);
		expect(env).toMatchObject({
			CI: "true",
			HCLOUD_TOKEN: "customer-project",
			PLATFORM_API_HOST: "api.example.com",
			PLATFORM_WAKER_LOCATIONS: "sin",
			WAKER_TOKEN: token,
		});
		expect("PLATFORM_SSH_KEYS" in env).toBe(false);
		expect("INFRA_HOST_KEYS" in env).toBe(false);
		// The platform project is never touched by this stack.
		expect("PLATFORM_HCLOUD_TOKEN" in env).toBe(false);
		expect(zoneWakerStage("ash")).toBe("waker-ash");
		expect(ZONE_WAKER_STACK_NAME).not.toBe("CustomerBase");
	});

	test("operator keys and host key pinning are passed on when set", () => {
		const { env } = buildZoneWakerCommand("deploy", {
			...options,
			hostKeys: true,
			sshKeys: "ssh-ed25519 AAAA op",
		});
		expect(env.PLATFORM_SSH_KEYS).toBe("ssh-ed25519 AAAA op");
		expect(env.INFRA_HOST_KEYS).toBe("1");
	});

	test("refuses to build without its tokens or the API host", () => {
		expect(() =>
			buildZoneWakerCommand("deploy", { ...options, hcloudToken: "" })
		).toThrow("hcloudToken");
		expect(() =>
			buildZoneWakerCommand("deploy", { ...options, token: "" })
		).toThrow("waker token");
		expect(() =>
			buildZoneWakerCommand("deploy", { ...options, apiHost: "" })
		).toThrow("apiHost");
	});
});
