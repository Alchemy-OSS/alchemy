/**
 * The launch smoke test's pairs and command line (`launch-smoke.ts`):
 * which game runs on which plan, and the flags a run takes.
 */
import type { GameId } from "../packages/shared/src/games";
import {
	LAUNCH_LOCATIONS,
	type LocationId,
	LocationIdSchema,
	PriceZoneIdSchema,
} from "../packages/shared/src/locations";
import { openZoneLocations } from "../packages/shared/src/open-locations";
import type { PlanId } from "../packages/shared/src/plans";

export interface SmokePair {
	gameId: GameId;
	label: string;
	/**
	 * Only run when named in `--only`. Set for the beta games of the
	 * more-games batch, so the default run costs what it did before.
	 */
	optIn?: boolean;
	planId: PlanId;
	staticIp: boolean;
}

/** Runbook stage 3 pairs. */
export const SMOKE_PAIRS: readonly SmokePair[] = [
	{
		gameId: "minecraft-java",
		label: "java-spark",
		planId: "spark",
		staticIp: true,
	},
	{
		gameId: "minecraft-bedrock",
		label: "bedrock-spark",
		planId: "spark",
		staticIp: true,
	},
	{ gameId: "tf2", label: "tf2-ember", planId: "ember", staticIp: true },
	{ gameId: "cs2", label: "cs2-blaze", planId: "blaze", staticIp: true },
	{
		gameId: "minecraft-java",
		label: "java-spark-dynamic-ip",
		planId: "spark",
		staticIp: false,
	},
	// More games (beta), each on the smallest plan that fits it. The two
	// Source games take the Static IP add-on so the waker is checked too;
	// the others have no wake on connect.
	{
		gameId: "gmod",
		label: "gmod-spark",
		optIn: true,
		planId: "spark",
		staticIp: true,
	},
	{
		gameId: "l4d2",
		label: "l4d2-spark",
		optIn: true,
		planId: "spark",
		staticIp: true,
	},
	{
		gameId: "rust",
		label: "rust-ember",
		optIn: true,
		planId: "ember",
		staticIp: false,
	},
	{
		gameId: "valheim",
		label: "valheim-ember",
		optIn: true,
		planId: "ember",
		staticIp: false,
	},
	{
		gameId: "palworld",
		label: "palworld-blaze",
		optIn: true,
		planId: "blaze",
		staticIp: false,
	},
	{
		gameId: "terraria",
		label: "terraria-spark",
		optIn: true,
		planId: "spark",
		staticIp: false,
	},
	{
		gameId: "satisfactory",
		label: "satisfactory-blaze",
		optIn: true,
		planId: "blaze",
		staticIp: false,
	},
	{
		gameId: "project-zomboid",
		label: "zomboid-ember",
		optIn: true,
		planId: "ember",
		staticIp: false,
	},
];

export const CONFIRM_FLAG = "--confirm-real-servers";

export interface SmokeArgs {
	confirmed: boolean;
	hibernate: boolean;
	keep: boolean;
	location: LocationId;
	only: string[] | null;
	probe: boolean;
	timeoutMs: number;
}

/** Locations a smoke run may target: every location that can be opened. */
const SMOKE_LOCATIONS: readonly LocationId[] = openZoneLocations(
	PriceZoneIdSchema.options
);

const USAGE = `Usage: bun scripts/launch-smoke.ts ${CONFIRM_FLAG} [--location hel1] [--only <label,…>] [--keep] [--no-hibernate] [--no-probe] [--timeout-minutes 45]`;

export function parseSmokeArgs(argv: string[]): SmokeArgs {
	const args: SmokeArgs = {
		confirmed: false,
		hibernate: true,
		keep: false,
		location: "hel1",
		only: null,
		probe: true,
		timeoutMs: 45 * 60_000,
	};
	for (let i = 0; i < argv.length; i += 1) {
		const flag = argv[i];
		const value = argv[i + 1];
		switch (flag) {
			case CONFIRM_FLAG:
				args.confirmed = true;
				break;
			case "--keep":
				args.keep = true;
				break;
			case "--no-hibernate":
				args.hibernate = false;
				break;
			case "--no-probe":
				args.probe = false;
				break;
			case "--location": {
				// A location that can open: a launch location or one of another
				// price zone (the API refuses it unless OPEN_PRICE_ZONES opens it).
				const location = LocationIdSchema.safeParse(value);
				if (!location.success) {
					throw new Error(
						`--location must be a location (${LocationIdSchema.options.join(", ")})\n${USAGE}`
					);
				}
				if (!SMOKE_LOCATIONS.includes(location.data)) {
					throw new Error(
						`--location ${location.data} never takes new servers: Europe sells in its launch location (${LAUNCH_LOCATIONS.join(", ")}) only
${USAGE}`
					);
				}
				args.location = location.data;
				i += 1;
				break;
			}
			case "--only": {
				const labels = (value ?? "").split(",").filter(Boolean);
				const unknown = labels.filter(
					(label) => !SMOKE_PAIRS.some((pair) => pair.label === label)
				);
				if (labels.length === 0 || unknown.length > 0) {
					throw new Error(
						`--only takes pair labels (${SMOKE_PAIRS.map((pair) => pair.label).join(", ")})\n${USAGE}`
					);
				}
				args.only = labels;
				i += 1;
				break;
			}
			case "--timeout-minutes": {
				const minutes = Number(value);
				if (!(Number.isFinite(minutes) && minutes > 0)) {
					throw new Error(`--timeout-minutes needs a number\n${USAGE}`);
				}
				args.timeoutMs = minutes * 60_000;
				i += 1;
				break;
			}
			default:
				throw new Error(`Unknown argument "${flag}"\n${USAGE}`);
		}
	}
	return args;
}
