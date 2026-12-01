/**
 * Runs a golden snapshot build (./golden-image.ts) against the Hetzner API:
 * a temporary SSH key and builder VM, the wait for the bake's power-off,
 * the snapshot, the clean-up and the retention. `fetch`, the clock and
 * `sleep` are injected, so tests run it against a fake API without waits.
 * Never logs the token or an API response body.
 */
import { randomBytes } from "node:crypto";

import { LocationIdSchema } from "@alchemy/shared/plans";

import type { GoldenBuildPlan, GoldenSnapshot } from "./golden-image";
import {
	GOLDEN_BUILDER_ROLE,
	GOLDEN_LABEL,
	GOLDEN_SNAPSHOT_ROLE,
	pickBuilderServerType,
	snapshotsToDelete,
} from "./golden-image";
import type { HetznerClientOptions } from "./hetzner-api";
import {
	hetznerDelete,
	hetznerGet,
	hetznerList,
	hetznerPost,
	labelSelector,
} from "./hetzner-api";
import { hostKeyFromSeed } from "./host-keys";
import { fetchServerTypeStock } from "./wakers";

const MINUTE_MS = 60_000;

export interface GoldenBuildTimings {
	/** Longest wait for a Hetzner action (snapshot, create). */
	readonly actionTimeoutMs: number;
	/** Longest wait for the builder to power off after a successful bake. */
	readonly bakeTimeoutMs: number;
	/** Delay between two status reads. */
	readonly pollMs: number;
}

export const DEFAULT_GOLDEN_TIMINGS: GoldenBuildTimings = {
	actionTimeoutMs: 30 * MINUTE_MS,
	bakeTimeoutMs: 30 * MINUTE_MS,
	pollMs: 10_000,
};

export interface GoldenBuildDeps {
	readonly hetzner: HetznerClientOptions;
	readonly log: (line: string) => void;
	readonly now: () => Date;
	/** 32 random bytes as hex, the seed of the builder's throwaway SSH key. */
	readonly randomSeedHex?: () => string;
	readonly sleep: (ms: number) => Promise<void>;
	readonly timings?: GoldenBuildTimings;
}

export interface GoldenBuildResult {
	/** Old golden snapshots deleted by the retention. */
	readonly deletedImageIds: readonly number[];
	readonly imageId: number;
	readonly serverType: string;
}

/** `body[key].id` of a Hetzner answer, or an error naming the request. */
const idOf = (body: unknown, key: string, request: string): number => {
	const id = (body as Record<string, { id?: unknown } | undefined> | null)?.[
		key
	]?.id;
	if (typeof id !== "number") {
		throw new Error(`Hetzner ${request}: the answer has no ${key}.id`);
	}
	return id;
};

/** Seed size of an ed25519 key. */
const KEY_SEED_BYTES = 32;

const randomSeedHex = (): string => randomBytes(KEY_SEED_BYTES).toString("hex");

const timingsOf = (deps: GoldenBuildDeps): GoldenBuildTimings =>
	deps.timings ?? DEFAULT_GOLDEN_TIMINGS;

/** Poll `read` until it returns a value, or throw `timeoutMessage`. */
const pollUntil = <T>(
	deps: GoldenBuildDeps,
	timeoutMs: number,
	timeoutMessage: string,
	read: () => Promise<T | undefined>
): Promise<T> => {
	const deadline = deps.now().getTime() + timeoutMs;
	const attempt = async (): Promise<T> => {
		const value = await read();
		if (value !== undefined) {
			return value;
		}
		if (deps.now().getTime() >= deadline) {
			throw new Error(timeoutMessage);
		}
		await deps.sleep(timingsOf(deps).pollMs);
		return attempt();
	};
	return attempt();
};

/** Wait for a Hetzner action to succeed; throws on `error` or timeout. */
const waitForAction = (
	deps: GoldenBuildDeps,
	actionId: number,
	what: string
): Promise<true> =>
	pollUntil(
		deps,
		timingsOf(deps).actionTimeoutMs,
		`${what} (action ${actionId}) did not finish in time`,
		async () => {
			const body = (await hetznerGet(`/actions/${actionId}`, deps.hetzner)) as {
				action?: { error?: { message?: string } | null; status?: string };
			};
			const status = body.action?.status;
			if (status === "error") {
				throw new Error(
					`${what} failed: ${body.action?.error?.message ?? "Hetzner action error"}`
				);
			}
			return status === "success" ? true : undefined;
		}
	);

/**
 * Wait until the builder is `off` after having run: the bake powers it off
 * only when every check passed, so a failed bake ends in the timeout.
 */
const waitForBakePowerOff = (
	deps: GoldenBuildDeps,
	serverId: number
): Promise<true> => {
	let started = false;
	const minutes = Math.round(timingsOf(deps).bakeTimeoutMs / MINUTE_MS);
	return pollUntil(
		deps,
		timingsOf(deps).bakeTimeoutMs,
		`The bake did not power off the builder within ${minutes} min; the bake failed or hangs. The builder is deleted now: rerun the build and open the new builder's console in the Hetzner panel while it bakes, where it logs why`,
		async () => {
			const body = (await hetznerGet(`/servers/${serverId}`, deps.hetzner)) as {
				server?: { status?: string };
			};
			const status = body.server?.status;
			if (status === "running") {
				started = true;
			}
			return started && status === "off" ? true : undefined;
		}
	);
};

/** Delete without masking an earlier error; logs a failed delete instead. */
const deleteQuietly = async (
	deps: GoldenBuildDeps,
	path: string,
	what: string
): Promise<void> => {
	try {
		await hetznerDelete(path, deps.hetzner);
		deps.log(`deleted ${what}`);
	} catch (error) {
		deps.log(
			`could not delete ${what} (${error instanceof Error ? error.message : String(error)}); delete it by hand`
		);
	}
};

/** Create the builder, wait for the bake and snapshot it; always clean up. */
const bakeSnapshot = async (
	plan: GoldenBuildPlan,
	deps: GoldenBuildDeps,
	serverType: string
): Promise<number> => {
	const builderLabels = { [GOLDEN_LABEL]: GOLDEN_BUILDER_ROLE };
	// Unique per run: a builder or key left by an interrupted run keeps its name.
	const name = `${plan.builderName}-${deps.now().getTime().toString(36)}`;
	const seed = (deps.randomSeedHex ?? randomSeedHex)();
	// A key (never used to log in) keeps Hetzner from setting a root
	// password and enabling SSH password logins on the builder.
	const key = hostKeyFromSeed(seed, name);
	const keyId = idOf(
		await hetznerPost("/ssh_keys", deps.hetzner, {
			labels: builderLabels,
			name,
			public_key: key.publicLine,
		}),
		"ssh_key",
		"POST /ssh_keys"
	);
	let serverId: number | null = null;
	try {
		serverId = idOf(
			await hetznerPost("/servers", deps.hetzner, {
				image: plan.baseImage,
				labels: builderLabels,
				location: plan.location,
				name,
				server_type: serverType,
				ssh_keys: [keyId],
				start_after_create: true,
				user_data: plan.userData,
			}),
			"server",
			"POST /servers"
		);
		deps.log(`builder ${serverId} (${serverType}) is baking`);
		await waitForBakePowerOff(deps, serverId);
		deps.log("bake finished; taking the snapshot");
		const snapshot = await hetznerPost(
			`/servers/${serverId}/actions/create_image`,
			deps.hetzner,
			{
				description: plan.snapshotDescription,
				labels: plan.snapshotLabels,
				type: "snapshot",
			}
		);
		const imageId = idOf(snapshot, "image", "create_image");
		await waitForAction(
			deps,
			idOf(snapshot, "action", "create_image"),
			"The snapshot"
		);
		return imageId;
	} finally {
		if (serverId !== null) {
			await deleteQuietly(deps, `/servers/${serverId}`, `builder ${serverId}`);
		}
		await deleteQuietly(deps, `/ssh_keys/${keyId}`, `SSH key ${keyId}`);
	}
};

/** Delete golden snapshots beyond the plan's retention. */
const pruneSnapshots = async (
	plan: GoldenBuildPlan,
	deps: GoldenBuildDeps
): Promise<number[]> => {
	const snapshots = await hetznerList<GoldenSnapshot>(
		"/images",
		"images",
		deps.hetzner,
		{
			label_selector: labelSelector({ [GOLDEN_LABEL]: GOLDEN_SNAPSHOT_ROLE }),
			type: "snapshot",
		}
	);
	const doomed = snapshotsToDelete(snapshots, plan.keep, plan.protectImageId);
	await Promise.all(
		doomed.map(async (id) => {
			await hetznerDelete(`/images/${id}`, deps.hetzner);
			deps.log(`deleted old snapshot ${id}`);
		})
	);
	return doomed;
};

/** Build one golden snapshot from `plan`. */
export async function runGoldenBuild(
	plan: GoldenBuildPlan,
	deps: GoldenBuildDeps
): Promise<GoldenBuildResult> {
	const serverType = pickBuilderServerType(
		await fetchServerTypeStock(deps.hetzner),
		plan.location,
		deps.now(),
		plan.serverTypeCandidates
	);
	if (!serverType) {
		throw new Error(
			`No game server type with the smallest disk (of ${plan.serverTypeCandidates.join(", ")}) is in stock in ${plan.location}, and a larger builder disk would make a snapshot the small plans cannot use; set GOLDEN_LOCATION to another location`
		);
	}
	const imageId = await bakeSnapshot(plan, deps, serverType);
	deps.log(`snapshot ${imageId} is ready`);
	const deletedImageIds = await pruneSnapshots(plan, deps);
	return { deletedImageIds, imageId, serverType };
}

export interface GoldenBuildEnv {
	readonly dryRun: boolean;
	readonly location: string | undefined;
	readonly protectImageId: string | null;
	readonly token: string | undefined;
}

/**
 * The script's environment: `DRY_RUN=1`, `HCLOUD_TOKEN`, `GOLDEN_LOCATION`
 * (a launch location id) and `GS_IMAGE` (the snapshot game VMs use now,
 * never deleted). Throws on an unknown location.
 */
export const readGoldenBuildEnv = (
	env: Record<string, string | undefined>
): GoldenBuildEnv => {
	const location = env.GOLDEN_LOCATION?.trim() || undefined;
	if (location !== undefined && !LocationIdSchema.safeParse(location).success) {
		throw new Error(
			`GOLDEN_LOCATION "${location}" is not a location id (${LocationIdSchema.options.join(", ")})`
		);
	}
	return {
		dryRun: env.DRY_RUN === "1",
		location,
		protectImageId: env.GS_IMAGE?.trim() || null,
		token: env.HCLOUD_TOKEN?.trim() || undefined,
	};
};
