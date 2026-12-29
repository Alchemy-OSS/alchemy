import { describe, expect, test } from "bun:test";

import {
	customCommandIssue,
	customDataPathIssue,
	customImageAddress,
	customImageCommand,
	customImageDto,
	customImageIssue,
	customUserIssue,
	isPinnedCustomImage,
	parseCustomImage,
	pinnedCustomImage,
	runsCustomerImage,
	SetCustomImageInputSchema,
} from "./custom-image";
import { STEAM_RUNNER_IMAGE } from "./game-template-runner";
import { isReleased } from "./release";

const DIGEST = `sha256:${"a".repeat(64)}`;

function addressOf(value: string): string {
	const parsed = parseCustomImage(value);
	return parsed.ok ? customImageAddress(parsed.reference) : "refused";
}

describe("image addresses", () => {
	test("the three registries, with Docker Hub as the default", () => {
		expect(addressOf("debian")).toBe("docker.io/library/debian:latest");
		expect(addressOf(" owner/game:1.2 ")).toBe("docker.io/owner/game:1.2");
		expect(addressOf("docker.io/owner/game")).toBe(
			"docker.io/owner/game:latest"
		);
		expect(addressOf("ghcr.io/owner/group/game:main")).toBe(
			"ghcr.io/owner/group/game:main"
		);
		expect(addressOf(`quay.io/owner/game@${DIGEST}`)).toBe(
			`quay.io/owner/game@${DIGEST}`
		);
	});

	test("every other host is refused", () => {
		for (const value of [
			"registry.example.com/owner/game",
			"localhost/owner/game",
			"localhost:5000/game",
			"127.0.0.1/owner/game",
			"10.0.0.1:5000/owner/game",
			"[::1]/owner/game",
			"ghcr.io:443/owner/game",
			"docker.io.example.com/owner/game",
			"docker.io@example.com/owner/game",
			"https://ghcr.io/owner/game",
			"GHCR.IO/owner/game",
		]) {
			expect(customImageIssue(value)).not.toBeNull();
		}
	});

	test("malformed names, tags and digests are refused", () => {
		for (const value of [
			"",
			"ghcr.io/game",
			"docker.io/a/b/c",
			"owner//game",
			"owner/../game",
			"Owner/Game",
			"owner/game:",
			"owner/game:a b",
			"owner/game@sha256:abc",
			`owner/game@${DIGEST}@${DIGEST}`,
			"--privileged/game",
			"owner/game\n--privileged",
			`owner/${"a".repeat(300)}`,
		]) {
			expect(customImageIssue(value)).not.toBeNull();
		}
	});

	test("only the exact pinned form counts as pinned", () => {
		const parsed = parseCustomImage("owner/game:1.2");
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) {
			return;
		}
		const pinned = pinnedCustomImage(parsed.reference, DIGEST);
		expect(pinned).toBe(`docker.io/owner/game@${DIGEST}`);
		expect(isPinnedCustomImage(pinned)).toBe(true);
		expect(isPinnedCustomImage(`owner/game@${DIGEST}`)).toBe(false);
		expect(isPinnedCustomImage(`docker.io/owner/game:1@${DIGEST}`)).toBe(false);
		expect(isPinnedCustomImage("docker.io/owner/game:1")).toBe(false);
	});
});

describe("who owns an image", () => {
	test("a bring-your-own game with any image but the steam runner", () => {
		const image = "example.com/a/b";
		const runner = { gameId: "custom-steam", image: STEAM_RUNNER_IMAGE };
		expect(runsCustomerImage(runner)).toBe(false);
		expect(runsCustomerImage({ gameId: "custom-steam", image })).toBe(true);
		expect(runsCustomerImage({ gameId: "tf2", image })).toBe(false);
	});
});

describe("folder, user and start command", () => {
	test("system folders cannot hold the server files", () => {
		for (const path of ["/data", "/home/container", "/srv/game", "/opt/x"]) {
			expect(customDataPathIssue(path)).toBeNull();
		}
		for (const path of [
			"/",
			"data",
			"/data/",
			"/data/../etc",
			"/etc",
			"/usr/local",
			"/proc/1",
			"/var/run",
			"/tmp",
			"/root",
			"/data:ro",
		]) {
			expect(customDataPathIssue(path)).not.toBeNull();
		}
	});

	test("the user is never root and never a system user", () => {
		expect(customUserIssue("1000:1000")).toBeNull();
		expect(customUserIssue("60000:1000")).toBeNull();
		for (const user of [
			"0:0",
			"1000:0",
			"999:1000",
			"1000:999",
			"60001:1000",
			"1000",
			"root",
			"01000:1000",
			"1000:1000 ",
		]) {
			expect(customUserIssue(user)).not.toBeNull();
		}
	});

	test("a start command is plain words with known placeholders", () => {
		expect(customCommandIssue("")).toBeNull();
		expect(customCommandIssue("server -port {{PORT_game}}")).toBeNull();
		for (const command of [
			"run; rm",
			"run && x",
			"run $HOME",
			'run "a b"',
			"run {{SECRET}}",
			"a ".repeat(17),
		]) {
			expect(customCommandIssue(command)).not.toBeNull();
		}
		expect(
			customImageCommand("-p {{PORT_game}} -q={{PORT_query}} {{HEAP_MB}}", 4096)
		).toEqual(["-p", "27015", "-q=27016", "3072"]);
		expect(customImageCommand("  ", 4096)).toEqual([]);
	});
});

describe("the request", () => {
	test("fills the folder and the user", () => {
		expect(SetCustomImageInputSchema.parse({ image: "owner/game" })).toEqual({
			dataPath: "/data",
			image: "owner/game",
			user: "1000:1000",
		});
	});

	test("checks every field and says why", () => {
		const result = SetCustomImageInputSchema.safeParse({
			dataPath: "/etc",
			env: { "BAD-NAME": "x" },
			image: "example.com/owner/game",
			user: "0:0",
		});
		expect(result.success).toBe(false);
		const fields = result.error?.issues.map((issue) => issue.path[0]);
		expect(new Set(fields)).toEqual(
			new Set(["dataPath", "env", "image", "user"])
		);
	});

	test("refuses an env value of two lines and too many variables", () => {
		const parse = (env: Record<string, string>) =>
			SetCustomImageInputSchema.safeParse({ env, image: "owner/game" }).success;
		expect(parse({ MODE: "one two" })).toBe(true);
		expect(parse({ MODE: "one\ntwo" })).toBe(false);
		const many = Array.from({ length: 33 }, (_, i) => [`V${i}`, "x"]);
		expect(parse(Object.fromEntries(many))).toBe(false);
	});
});

describe("what the panel gets", () => {
	test("the stored setting, and whether it can be used", () => {
		const resolvedAt = new Date("2026-12-30T00:00:00.000Z");
		const stored = {
			command: "",
			dataPath: "/data",
			env: {},
			image: `docker.io/owner/game@${DIGEST}`,
			reference: "docker.io/owner/game:latest",
			resolvedAt,
			sizeBytes: 1,
			user: "1000:1000",
		};
		expect(customImageDto(stored, true)).toEqual({
			enabled: true,
			settings: { ...stored, resolvedAt: resolvedAt.toISOString() },
		});
		expect(customImageDto(null, false)).toEqual({
			enabled: false,
			settings: null,
		});
	});

	test("the feature is not released", () => {
		expect(isReleased("custom-images")).toBe(false);
	});
});
