import { Plane, Tower, Windsock } from "./czero-parts";

/**
 * The backdrop of the Condition Zero page: an original flat illustration of
 * an airstrip below icy mountains. An arched hangar stands open in the
 * middle, a control tower and a smaller hangar are to its left, a cargo plane
 * with a high tail is parked on the apron to its right, and the runway with
 * its edge lights runs across the front. Colours are CSS variables
 * (`--czero-*` in themes/czero.css): a cold clear day, and dusk with the
 * hangar, the tower cab and the runway lit.
 */

const STARS = Array.from({ length: 36 }, (_, index) => ({
	r: index % 5 === 0 ? 1.5 : 1,
	x: (index * 421 + 47) % 1600,
	y: 8 + ((index * 149) % 190),
}));

const PEAKS = [
	[700, 186],
	[900, 172],
	[1110, 160],
	[1320, 150],
	[1520, 166],
];
const SNOW = PEAKS.map(
	([x, y]) => `M${x - 24} ${y + 12}l24-12 24 12-12-4-12 4z`
).join("");
const DASHES = Array.from({ length: 14 }, (_, index) => {
	const x = 20 + index * 116;
	return `M${x} 389h64`;
}).join("");
const LIGHTS = Array.from({ length: 20 }, (_, index) => 40 + index * 80);

export function CzeroScene() {
	return (
		<>
			{/* Stars, thin cloud and a plane far off, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--czero-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<path
					d="M960 150h260M1030 166h150M1260 90h200M1310 106h100"
					stroke="var(--czero-cloud)"
					strokeLinecap="round"
					strokeWidth="10"
				/>
				<g transform="translate(1180 64)">
					<g className="game-drift">
						<path
							d="M0 0h44l8-4h6l-4 6 4 2H4zM16-1l10-8h6l-4 9zM16 3l10 7h6l-4-8z"
							fill="var(--czero-plane-far)"
						/>
						<circle cx="56" cy="0" fill="var(--czero-beacon)" r="2" />
					</g>
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1290" cy="128" fill="var(--czero-sun-halo)" r="46" />
					<circle cx="1290" cy="128" fill="var(--czero-sun)" r="24" />
					<g fill="var(--czero-sun-mark)">
						<circle cx="1284" cy="122" r="4" />
						<circle cx="1297" cy="134" r="5" />
					</g>
				</g>

				{/* The mountains and their snow. */}
				<path
					d="M0 440V238l110-22 80 14 110-26 90 22 110-20 100 16 100-36 90 28 110-42 110 32 100-44 110 36 100-46 110 40 90-24 80 18V440z"
					fill="var(--czero-ridge)"
				/>
				<path d={SNOW} fill="var(--czero-snow)" />

				{/* Far sheds, the small hangar and the tower. */}
				<path
					d="M0 344v-40h110v40zM120 344v-28h80v28zM1450 344v-36h150v36z"
					fill="var(--czero-shed-far)"
				/>
				<path
					d="M210 344v-60c0-44 250-44 250 0v60z"
					fill="var(--czero-hangar-far)"
				/>
				<path d="M250 344v-50h170v50z" fill="var(--czero-door-gap)" />
				<Tower x={545} />

				{/* The big hangar, its doors open, ribbed arch over them. */}
				<path
					d="M600 344V230C600 150 980 150 980 230V344z"
					fill="var(--czero-hangar)"
				/>
				<path
					d="M640 250C640 182 940 182 940 250M680 250C680 202 900 202 900 250"
					fill="none"
					stroke="var(--czero-rib)"
					strokeWidth="3"
				/>
				<path d="M660 344V252h260v92z" fill="var(--czero-door-gap)" />
				<path
					d="M612 344V252h48v92zM920 344V252h48v92z"
					fill="var(--czero-door)"
				/>
				<path
					d="M636 252v92M944 252v92"
					stroke="var(--czero-hangar-dark)"
					strokeWidth="3"
				/>
				<circle cx="790" cy="266" fill="var(--czero-lamp-halo)" r="34" />
				<path d="M778 270h24l-4-8h-16z" fill="var(--czero-lamp)" />
				<path
					d="M790 252v10"
					stroke="var(--czero-hangar-dark)"
					strokeWidth="2"
				/>

				{/* The apron, the light from the hangar and the cargo plane. */}
				<rect fill="var(--czero-concrete)" height="22" width="1600" y="344" />
				<path d="M660 344h260l90 22H570z" fill="var(--czero-spill)" />
				<Plane x={1040} y={362} />

				{/* The runway, its centre line and edge lights. */}
				<rect fill="var(--czero-runway)" height="50" width="1600" y="366" />
				<path d={DASHES} stroke="var(--czero-paint)" strokeWidth="5" />
				<path
					d="M0 370h1600M0 410h1600"
					stroke="var(--czero-paint)"
					strokeWidth="3"
				/>
				<g className="game-pulse">
					{LIGHTS.map((x) => (
						<g key={x}>
							<circle cx={x} cy="368" fill="var(--czero-light-halo)" r="9" />
							<circle cx={x} cy="368" fill="var(--czero-light)" r="3" />
							<circle cx={x} cy="414" fill="var(--czero-light-halo)" r="11" />
							<circle cx={x} cy="414" fill="var(--czero-light)" r="3.5" />
						</g>
					))}
				</g>

				{/* Up front: the verge and the windsock. */}
				<path
					d="M0 440V418c180-4 360 4 540 2s400-6 560-2 340 4 500 0v22z"
					fill="var(--czero-front)"
				/>
				<Windsock x={1500} y={424} />
			</svg>
		</>
	);
}
