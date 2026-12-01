import { describe, expect, test } from "bun:test";

import { goldenBuildPlan } from "../packages/infra/src/golden-image";
import type { FetchLike } from "../packages/infra/src/hetzner-api";
import { runBuildGameImage } from "./build-game-image";

const NOW = new Date("2026-12-01T05:06:07Z");

describe("build-game-image", () => {
	test("DRY_RUN=1 prints the plan and the hash and calls nothing", async () => {
		const fetch: FetchLike = () => {
			throw new Error("DRY_RUN must not call Hetzner");
		};
		const result = await runBuildGameImage({
			env: { DRY_RUN: "1", HCLOUD_TOKEN: "secret-token" },
			fetch,
			now: () => NOW,
		});
		const plan = goldenBuildPlan({ now: NOW });
		expect(result.exitCode).toBe(0);
		expect(result.output).toContain("DRY_RUN=1: nothing was created");
		expect(result.output).toContain(`input hash: ${plan.hash}`);
		for (const image of plan.images) {
			expect(result.output).toContain(image);
		}
		expect(result.output).not.toContain("secret-token");
	});

	test("a real run needs a token", async () => {
		await expect(runBuildGameImage({ env: {} })).rejects.toThrow(
			"HCLOUD_TOKEN"
		);
	});

	test("a failed build exits 1 with the reason and never prints the token", async () => {
		const lines: string[] = [];
		const result = await runBuildGameImage({
			env: { HCLOUD_TOKEN: "secret-token" },
			fetch: () =>
				Promise.resolve(new Response("unavailable", { status: 503 })),
			log: (line) => lines.push(line),
			now: () => NOW,
			sleep: () => Promise.resolve(),
		});
		expect(result.exitCode).toBe(1);
		expect(result.output).toContain("Golden snapshot build failed");
		expect(result.output).toContain("503");
		expect([...lines, result.output].join("\n")).not.toContain("secret-token");
	});
});
