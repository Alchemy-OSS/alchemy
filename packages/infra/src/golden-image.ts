/**
 * v5 H2 golden snapshot for game VMs: the bake user data, its input hash,
 * the build plan, the builder server type and which old snapshots to
 * delete. Pure (no network); ./golden-build.ts runs the plan against
 * Hetzner and `scripts/build-game-image.ts` is the operator entry point.
 *
 * The bake installs exactly what a game VM's first boot installs (the same
 * sections of ./cloud-init.ts, so the same pinned keys and checks), plus
 * Node for Alchemy's `Hetzner.Service` and the catalog game images pinned
 * by digest. Node comes from Alchemy's own bootstrap: the bake is composed
 * with it like every Server's user data, so it is installed the same way a
 * stock VM installs it today.
 */
import { createHash } from "node:crypto";

import type { HetznerServerTypesResponse } from "@alchemy/shared/availability";
<<<<<<< a627ddc0
import { OFFERED_GAME_LIST } from "@alchemy/shared/game-tier";
import { isDigestPinnedImage } from "@alchemy/shared/games";
import { PLAN_LIST } from "@alchemy/shared/plans";
=======
import { GAME_LIST, isDigestPinnedImage } from "@alchemy/shared/games";
import { planServerTypeIn } from "@alchemy/shared/hetzner-offers";
import { ALL_LOCATIONS, PLAN_LIST } from "@alchemy/shared/plans";
>>>>>>> 6a64a865
import { composeUserData } from "alchemy/Hetzner/Server";

import {
	APT_BASE_SECTION,
	BASE_PACKAGES,
	PACKAGES_MISSING_FUNCTION,
	scriptPreamble,
	shellQuote,
} from "./boot-shell";
import {
	BUN_SECTION,
	BUN_VERSION,
	checkedDockerImage,
	dockerSection,
} from "./cloud-init";
import { EGRESS_PACKAGES } from "./egress-policy";
import { LABEL_PREFIX } from "./game-firewalls";
import { GAME_SERVER_IMAGE } from "./game-server";
import { capacityFallbackServerTypes, serverTypeInStock } from "./server-types";

/** Bumped when the bake changes in a way its user data does not show. */
const GOLDEN_FORMAT_VERSION = 1;
/**
 * Node major `Hetzner.Service` needs: Alchemy's deploy reinstalls Node when
 * `process.versions.node` is below it (`hosted.ts` in the alchemy package).
 */
export const FRAMEWORK_NODE_MAJOR = 26;
/** Hetzner rejects user data larger than 32 KiB. */
export const MAX_USER_DATA_BYTES = 32 * 1024;
/** Hetzner label values hold at most 63 characters. */
const HASH_LABEL_LENGTH = 32;
/** Snapshots kept after a build (the new one and the one before it). */
export const GOLDEN_KEEP = 2;
/** Location of the builder VM unless `GOLDEN_LOCATION` says otherwise. */
export const DEFAULT_GOLDEN_LOCATION = "nbg1";

/** Marks golden snapshots (`game`) and the builder VM and key (`builder`). */
export const GOLDEN_LABEL = `${LABEL_PREFIX}/golden`;
/** First {@link HASH_LABEL_LENGTH} hex characters of the input hash. */
export const GOLDEN_HASH_LABEL = `${LABEL_PREFIX}/golden-hash`;
/** UTC build date, `YYYY-MM-DD`. */
export const GOLDEN_DATE_LABEL = `${LABEL_PREFIX}/golden-date`;
export const GOLDEN_SNAPSHOT_ROLE = "game";
export const GOLDEN_BUILDER_ROLE = "builder";

/**
 * The digest-pinned images of the offered games, sorted and without
 * duplicates. A community game never runs on a real VM, so its image is
 * not baked in.
 */
export const goldenImages = (
	images: readonly string[] = OFFERED_GAME_LIST.map((game) => game.image)
): string[] =>
	[...new Set(images.filter((image) => isDigestPinnedImage(image)))]
		.map(checkedDockerImage)
		.sort();

/** Fails the bake (the builder then never powers off, see golden-build.ts). */
const BAKE_FAILED_FUNCTION = `bake_failed() {
  log "golden image bake failed: $*"
  exit 1
}
`;

/**
 * Runs once cloud-init has finished: drop per-instance state so a VM made
 * from the snapshot boots as a new instance (new SSH host keys, machine id,
 * cloud-init run), drop the builder's temporary SSH key, then power off.
 * The power-off is the builder's signal that the bake succeeded.
 */
const FINISH_COMMAND = [
	"cloud-init status --wait >/dev/null 2>&1",
	"rm -f /root/.ssh/authorized_keys /etc/ssh/ssh_host_* /etc/ssh/sshd_config.d/50-cloud-init.conf",
	"apt-get clean",
	"cloud-init clean --logs",
	"printf 'uninitialized\\n' > /etc/machine-id",
	"sync",
	"poweroff",
].join("; ");

const verifySection = (images: readonly string[]): string => `
# Verify everything a game VM's first boot looks for, then finish.
${PACKAGES_MISSING_FUNCTION}
${BAKE_FAILED_FUNCTION}
missing="$(packages_missing ${[...BASE_PACKAGES, ...EGRESS_PACKAGES].join(" ")})"
[ -z "$missing" ] || bake_failed "packages not installed: $missing"
docker info >/dev/null 2>&1 || bake_failed "docker is not running"
[ "$(/usr/local/bin/bun --version 2>/dev/null || true)" = "${BUN_VERSION}" ] || bake_failed "bun ${BUN_VERSION} is not installed"
node -e 'process.exit(Number(process.versions.node.split(".")[0]) < ${FRAMEWORK_NODE_MAJOR} ? 1 : 0)' || bake_failed "node ${FRAMEWORK_NODE_MAJOR} is not installed"
for image in ${images.map(shellQuote).join(" ")}; do
  docker image inspect "$image" >/dev/null 2>&1 || bake_failed "image $image is missing"
done
systemd-run --unit=alchemy-bake-finish --collect --no-block /bin/sh -c ${shellQuote(FINISH_COMMAND)}
log "golden image bake finished; powering off once cloud-init is done"
`;

/** The bake script (our part of the builder's user data). */
export const goldenBakeScript = (
	images: readonly string[] = goldenImages()
): string =>
	[
		scriptPreamble("golden image bake"),
		APT_BASE_SECTION,
		`apt_install ${EGRESS_PACKAGES.join(" ")}\n`,
		dockerSection({}),
		BUN_SECTION,
		"\n# Catalog game images, pinned by digest.\n",
		...images.map((image) => `retry docker pull ${shellQuote(image)}\n`),
		verifySection(images),
	].join("");

/** The builder's whole user data: Alchemy's bootstrap (Node) plus the bake. */
export const goldenUserData = (
	images: readonly string[] = goldenImages()
): string => composeUserData(goldenBakeScript(images));

export interface GoldenInputs {
	/** Hetzner image the builder starts from. */
	readonly baseImage: string;
	readonly userData: string;
}

/** SHA-256 (hex) of everything that decides what the snapshot holds. */
export const goldenInputHash = (inputs: GoldenInputs): string =>
	createHash("sha256")
		.update(
			JSON.stringify({
				baseImage: inputs.baseImage,
				format: GOLDEN_FORMAT_VERSION,
				userData: inputs.userData,
			})
		)
		.digest("hex");

/** Labels of a new golden snapshot. */
export const goldenSnapshotLabels = (
	hash: string,
	now: Date
): Record<string, string> => ({
	[GOLDEN_DATE_LABEL]: now.toISOString().slice(0, "YYYY-MM-DD".length),
	[GOLDEN_HASH_LABEL]: hash.slice(0, HASH_LABEL_LENGTH),
	[GOLDEN_LABEL]: GOLDEN_SNAPSHOT_ROLE,
});

/**
 * Every server type a game VM can run on: each plan's type in every
 * location (`planServerTypeIn`) and its capacity fallback types there
 * (v5 B3). The snapshot must fit the smallest of their disks.
 */
export const gameServerTypes = (): string[] =>
	[
		...new Set(
			PLAN_LIST.flatMap((plan) =>
				ALL_LOCATIONS.flatMap((location) => [
					planServerTypeIn(plan, location),
					...capacityFallbackServerTypes(plan, location),
				])
			)
		),
	].sort();

/**
 * Builder type. A snapshot only fits server types with at least its disk,
 * so the builder must have the smallest disk of every x86 game type that
 * can still be created somewhere: one of those, in stock in `location`
 * (first name on a tie). Null when none of them is in stock there (a larger
 * builder would make a snapshot the small plans cannot use) or the response
 * lacks disk sizes.
 */
export const pickBuilderServerType = (
	response: HetznerServerTypesResponse,
	location: string,
	now: Date,
	candidates: readonly string[] = gameServerTypes()
): string | null => {
	const sized = response.server_types.flatMap((entry) => {
		const { architecture, disk } = entry;
		const creatable = entry.locations.some((item) =>
			serverTypeInStock(response, entry.name, item.name, now)
		);
		return candidates.includes(entry.name) &&
			architecture === "x86" &&
			typeof disk === "number" &&
			creatable
			? [{ disk, name: entry.name }]
			: [];
	});
	const smallest = Math.min(...sized.map((type) => type.disk));
	return (
		sized
			.filter(
				(type) =>
					type.disk === smallest &&
					serverTypeInStock(response, type.name, location, now)
			)
			.map((type) => type.name)
			.sort()[0] ?? null
	);
};

export interface GoldenBuildPlan {
	readonly baseImage: string;
	/** Name prefix of the builder VM and its SSH key (a run adds a time suffix). */
	readonly builderName: string;
	/** Full input hash (hex); the label holds its first 32 characters. */
	readonly hash: string;
	readonly images: readonly string[];
	readonly keep: number;
	readonly location: string;
	/** Snapshot that is never deleted (`GS_IMAGE`, the one game VMs use). */
	readonly protectImageId: string | null;
	readonly serverTypeCandidates: readonly string[];
	readonly snapshotDescription: string;
	readonly snapshotLabels: Record<string, string>;
	readonly userData: string;
	readonly userDataBytes: number;
}

/** Everything a build does, computed without calling Hetzner. */
export const goldenBuildPlan = (input: {
	readonly images?: readonly string[];
	readonly location?: string;
	readonly now: Date;
	readonly protectImageId?: string | null;
}): GoldenBuildPlan => {
	const images = goldenImages(input.images);
	const userData = goldenUserData(images);
	const userDataBytes = Buffer.byteLength(userData, "utf8");
	if (userDataBytes > MAX_USER_DATA_BYTES) {
		throw new Error(
			`The bake user data has ${userDataBytes} bytes; Hetzner accepts at most ${MAX_USER_DATA_BYTES}`
		);
	}
	const hash = goldenInputHash({ baseImage: GAME_SERVER_IMAGE, userData });
	const date = input.now.toISOString().slice(0, "YYYY-MM-DD".length);
	return {
		baseImage: GAME_SERVER_IMAGE,
		builderName: `alchemy-golden-builder-${hash.slice(0, 12)}`,
		hash,
		images,
		keep: GOLDEN_KEEP,
		location: input.location ?? DEFAULT_GOLDEN_LOCATION,
		protectImageId: input.protectImageId ?? null,
		serverTypeCandidates: gameServerTypes(),
		snapshotDescription: `alchemy-game ${date} ${hash.slice(0, 12)}`,
		snapshotLabels: goldenSnapshotLabels(hash, input.now),
		userData,
		userDataBytes,
	};
};

/** The plan as the lines `DRY_RUN=1` prints (no secret is part of it). */
export const formatGoldenPlan = (plan: GoldenBuildPlan): string[] => [
	`input hash: ${plan.hash}`,
	`base image: ${plan.baseImage}`,
	`builder: ${plan.builderName}-<time> in ${plan.location}, a type with the smallest x86 disk of ${plan.serverTypeCandidates.join(", ")}`,
	`user data: ${plan.userDataBytes} bytes (limit ${MAX_USER_DATA_BYTES})`,
	`images (${plan.images.length}):`,
	...plan.images.map((image) => `  ${image}`),
	`snapshot: "${plan.snapshotDescription}" labels ${Object.entries(
		plan.snapshotLabels
	)
		.map(([key, value]) => `${key}=${value}`)
		.join(",")}`,
	`retention: keep the newest ${plan.keep}${plan.protectImageId ? ` and image ${plan.protectImageId} (GS_IMAGE)` : ""}`,
	"steps: create builder, wait for power-off, snapshot, delete builder and its SSH key, prune old snapshots",
];

export interface GoldenSnapshot {
	readonly created: string;
	readonly id: number;
	readonly labels?: Record<string, string> | null;
}

/**
 * Golden snapshots to delete after a build: all but the newest `keep`,
 * never `protectImageId`, never an image without the golden label.
 */
export const snapshotsToDelete = (
	snapshots: readonly GoldenSnapshot[],
	keep: number,
	protectImageId: string | null = null
): number[] =>
	snapshots
		.filter((image) => image.labels?.[GOLDEN_LABEL] === GOLDEN_SNAPSHOT_ROLE)
		.sort(
			(a, b) => Date.parse(b.created) - Date.parse(a.created) || b.id - a.id
		)
		.slice(keep)
		.filter((image) => String(image.id) !== protectImageId)
		.map((image) => image.id);
