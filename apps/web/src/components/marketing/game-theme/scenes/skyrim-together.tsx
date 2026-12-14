import {
	Barrow,
	Camp,
	Hold,
	Peak,
	Pine,
	RidgePines,
} from "./skyrim-together-parts";

/**
 * The backdrop of the Skyrim Together page: an original flat illustration
 * of the snowy north. The great peak rises in the middle with a small
 * monastery on its shoulder; below it a hold on a rock carries its wall,
 * watchtower and long hall with crossed gable beams. Barrow arches and a
 * standing stone sit on the right above a frozen river, and in front two
 * tents share one campfire, for the players travelling together. Colours
 * are CSS variables (`--skyrim-together-*` in themes/skyrim-together.css):
 * a cold bright day, and a night under the northern lights.
 */

const STARS = Array.from({ length: 44 }, (_, index) => {
	const x = 600 + ((index * 127) % 980);
	const y = 10 + ((index * 71) % 190);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const AURORA_A =
	"M640 120q160-70 320-30t320-20 300 10v24q-150-10-300-6t-320 22-320 26z";
const AURORA_B =
	"M760 70q140-40 300-10t300-20 240 0v14q-120 0-240 16t-300 12-300 4z";
const HILLS_FAR =
	"M0 290l120-50 110 30 120-80 130 70 80-20V320H0zM1260 300l140-120 200 90v50h-340z";
const RIVER = "M900 350q300-12 700-8v20q-400 4-700 4z";
const FLOES =
	"M960 354h40l-6 6h-40zM1120 352h56l-8 6h-52zM1300 354h44l-6 6h-42zM1460 352h50l-6 6h-48z";
const DRIFTS = "M0 380q200-30 420 0t380 4 420-6 380 2v60H0z";
const ROCKS =
	"M420 430q12-26 36-26t34 26zM1080 432q14-24 34-24t30 24zM1230 434q8-16 22-16t20 16z";

export function SkyrimTogetherScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--skyrim-together-star)" />
				<g className="game-drift">
					<path d={AURORA_A} fill="var(--skyrim-together-aurora)" />
					<path d={AURORA_B} fill="var(--skyrim-together-aurora-2)" />
				</g>
				<g fill="var(--skyrim-together-cloud)">
					<rect height="18" rx="9" width="220" x="1100" y="120" />
					<rect height="14" rx="7" width="140" x="1150" y="106" />
					<rect height="16" rx="8" width="180" x="640" y="200" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<circle cx="1330" cy="86" fill="var(--skyrim-together-halo)" r="70" />
				<circle cx="1330" cy="86" fill="var(--skyrim-together-moon)" r="24" />

				<path d={HILLS_FAR} fill="var(--skyrim-together-hill-far)" />
				<Peak />
				<path
					d="M0 330q400-30 800-20t800-6v40H0z"
					fill="var(--skyrim-together-snow-shade)"
				/>
				<RidgePines />
				<Barrow />
				<Hold />

				<path
					d="M0 346q400-10 800-4t800 0v98H0z"
					fill="var(--skyrim-together-snow-shade)"
				/>
				<path d={RIVER} fill="var(--skyrim-together-ice)" />
				<path d={FLOES} fill="var(--skyrim-together-ice-light)" />
				<path d={DRIFTS} fill="var(--skyrim-together-snow)" />
				<Camp />
				<path d={ROCKS} fill="var(--skyrim-together-rock-dark)" />
				<Pine s={1} x={70} y={430} />
				<Pine s={0.7} x={170} y={420} />
				<Pine s={1.1} x={1520} y={436} />
				<Pine s={0.6} x={1420} y={414} />
				<path
					d="M0 440v-8q800-10 1600 0v8z"
					fill="var(--skyrim-together-snow-shade)"
				/>
			</svg>
		</>
	);
}
