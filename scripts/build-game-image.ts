/**
 * Build the golden snapshot of game VMs (v5 H2): a builder VM from
 * ubuntu-24.04 bakes in everything a game VM's first boot installs (base
 * packages, Docker, iptables, Bun, Node for Alchemy, the catalog game images
 * pinned by digest), powers off, is snapshotted and deleted; the newest 2
 * golden snapshots are kept (and never the one in `GS_IMAGE`).
 *
 *   DRY_RUN=1 bun scripts/build-game-image.ts
 *   HCLOUD_TOKEN=<customer project token> [GOLDEN_LOCATION=nbg1] [GS_IMAGE=<snapshot id in use>] \
 *     bun scripts/build-game-image.ts
 *
 * `DRY_RUN=1` prints the plan and the input hash and calls nothing. The
 * token needs read & write on the project that runs game VMs; it is never
 * printed. Point game VMs at the new snapshot with `GS_IMAGE=<snapshot id>`
 * in the platform deploy environment (the API passes `GS_*` on to every game
 * stack; a new or woken VM then starts from it). Exits 1 when the build
 * failed, 2 on a usage error.
 */

import { sleep } from "bun";
import {
	readGoldenBuildEnv,
	runGoldenBuild,
} from "../packages/infra/src/golden-build";
import {
	formatGoldenPlan,
	goldenBuildPlan,
} from "../packages/infra/src/golden-image";
import type { FetchLike } from "../packages/infra/src/hetzner-api";

export interface BuildGameImageRun {
	readonly exitCode: number;
	readonly output: string;
}

export async function runBuildGameImage(options: {
	readonly env: Record<string, string | undefined>;
	readonly fetch?: FetchLike;
	readonly log?: (line: string) => void;
	readonly now?: () => Date;
	readonly sleep?: (ms: number) => Promise<void>;
}): Promise<BuildGameImageRun> {
	const env = readGoldenBuildEnv(options.env);
	const now = options.now ?? (() => new Date());
	const plan = goldenBuildPlan({
		location: env.location,
		now: now(),
		protectImageId: env.protectImageId,
	});
	const planLines = formatGoldenPlan(plan);
	if (env.dryRun) {
		return {
			exitCode: 0,
			output: ["DRY_RUN=1: nothing was created", ...planLines].join("\n"),
		};
	}
	if (!env.token) {
		throw new Error(
			"HCLOUD_TOKEN (the game VMs' project, read & write) is required; DRY_RUN=1 needs none"
		);
	}
	const log = options.log ?? ((line: string) => console.log(line));
	for (const line of planLines) {
		log(line);
	}
	const pause = options.sleep ?? sleep;
	try {
		const result = await runGoldenBuild(plan, {
			hetzner: { fetch: options.fetch, sleep: pause, token: env.token },
			log,
			now,
			sleep: pause,
		});
		return {
			exitCode: 0,
			output: [
				`Golden snapshot ${result.imageId} built on ${result.serverType} (input hash ${plan.hash}).`,
				result.deletedImageIds.length > 0
					? `Deleted old snapshots: ${result.deletedImageIds.join(", ")}`
					: "No old snapshot deleted.",
				`Use it: GS_IMAGE=${result.imageId} in the platform deploy environment.`,
			].join("\n"),
		};
	} catch (error) {
		return {
			exitCode: 1,
			output: `Golden snapshot build failed: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
}

if (import.meta.main) {
	try {
		const result = await runBuildGameImage({ env: process.env });
		console.log(result.output);
		process.exit(result.exitCode);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exit(2);
	}
}
