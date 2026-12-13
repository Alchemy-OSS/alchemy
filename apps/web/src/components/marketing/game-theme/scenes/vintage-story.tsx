import {
	Cottage,
	gear,
	Kiln,
	Machine,
	Ruin,
	Skep,
	Stones,
	SunkGear,
	stars,
	Vessel,
	Wattle,
	Windmill,
} from "./vintage-story-parts";

/**
 * The backdrop of the Vintage Story page: an original flat illustration of a
 * homestead in a world reclaimed by nature. Broken towers of the old world
 * stand on the far ridge, a timber windmill turns in the middle, and around
 * it sit a thatched wattle-and-daub cottage, a smoking clay kiln, storage
 * vessels, straw skeps, a haystack, standing stones, an old rusted machine
 * that still glows and one great teal gear half buried in the meadow. Colours are CSS variables (`--vintage-story-*` in
 * themes/vintage-story.css): a soft autumn morning, and a night when a
 * temporal storm turns the sky and the old machinery hums.
 */

const HIGH_STARS = stars(56, 3, 8, 430);
const LOW_STARS = stars(28, 19, 16, 220);

const RIFT_GEAR = gear(46, 16);
const HALF_GEAR = gear(30, 12);

/** Temporal swirl: broken rings round one point. */
const RIFT = [34, 58, 84, 112]
	.map((r, index) => {
		const start = index * 70;
		const a = (start * Math.PI) / 180;
		const b = ((start + 250) * Math.PI) / 180;
		const ax = Math.round(1420 + Math.cos(a) * r);
		const ay = Math.round(112 + Math.sin(a) * r * 0.6);
		const bx = Math.round(1420 + Math.cos(b) * r);
		const by = Math.round(112 + Math.sin(b) * r * 0.6);
		return `M${ax} ${ay}A${r} ${Math.round(r * 0.6)} 0 1 1 ${bx} ${by}`;
	})
	.join("");

const BIRCHES: [number, number][] = [
	[1220, 1],
	[1268, 0.8],
	[1490, 1.1],
	[1548, 0.9],
];
const FLAX = Array.from({ length: 20 }, (_, index) => {
	const x = 196 + index * 14;
	return `M${x} 380v-18M${x - 4} 380l-3-12M${x + 4} 380l3-12`;
}).join("");

export function VintageStoryScene() {
	return (
		<>
			{/* Stars, cloud and the temporal swirl, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--vintage-story-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--vintage-story-cloud)">
					<rect height="16" rx="8" width="240" x="960" y="70" />
					<rect height="12" rx="6" width="140" x="1020" y="58" />
					<rect height="12" rx="6" width="180" x="1340" y="200" />
				</g>
				<g>
					<path
						d={RIFT}
						fill="none"
						stroke="var(--vintage-story-rift)"
						strokeLinecap="round"
						strokeWidth="4"
					/>
					<path
						d={RIFT_GEAR}
						fill="none"
						stroke="var(--vintage-story-rift-halo)"
						strokeWidth="3"
						transform="translate(1420 112)"
					/>
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, the sun or the moon, long cloud. */}
				<g fill="var(--vintage-story-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g className="game-hero-only">
					<circle cx="1180" cy="176" fill="var(--vintage-story-halo)" r="92" />
					<circle cx="1180" cy="176" fill="var(--vintage-story-sun)" r="48" />
				</g>
				<g fill="var(--vintage-story-cloud)">
					<rect height="10" rx="5" width="220" x="620" y="216" />
					<rect height="8" rx="4" width="120" x="690" y="230" />
					<rect height="10" rx="5" width="200" x="1100" y="196" />
				</g>

				{/* The far ridge, with the broken towers of the old world. */}
				<path
					d="M0 300V244l120-20 140 12 120-24 160 18 140-8 160 14 140-22 140 10 160-16 140 12 180-8V300z"
					fill="var(--vintage-story-ridge)"
				/>
				<Ruin x={1040} y={256} />
				<Ruin x={1430} y={248} />
				<path
					d={HALF_GEAR}
					fill="var(--vintage-story-ruin)"
					transform="translate(1118 250)"
				/>
				<path
					d="M380 240v-30h16v-8h20v38zM430 240v-18l14-8v26z"
					fill="var(--vintage-story-ruin)"
				/>

				{/* Rolling hills of autumn wood. */}
				<path
					d="M0 320v-50l140-14 160 16 160-10 160 18 180-12 160 14 180-8 180 10 140-6 160 6v36z"
					fill="var(--vintage-story-hill)"
				/>
				<g fill="var(--vintage-story-wood)">
					<circle cx="40" cy="276" r="30" />
					<circle cx="96" cy="268" r="34" />
					<circle cx="150" cy="282" r="26" />
					<circle cx="1330" cy="282" r="28" />
					<circle cx="1390" cy="272" r="34" />
					<circle cx="1600" cy="276" r="36" />
				</g>
				<g fill="var(--vintage-story-wood-light)">
					<circle cx="86" cy="254" r="16" />
					<circle cx="1384" cy="258" r="16" />
				</g>

				{/* The meadow of the homestead. */}
				<path
					d="M0 440V330l160-8 180 6 180-4 200 6 180-6 200 4 180-6 160 4 160-4V440z"
					fill="var(--vintage-story-meadow)"
				/>
				<path d="M780 440l36-112h36l44 112z" fill="var(--vintage-story-path)" />
				<Stones x={270} y={334} />

				{/* Birches on the right. */}
				{BIRCHES.map(([x, scale]) => (
					<g key={x} transform={`translate(${x} 344) scale(${scale})`}>
						<path d="M-3 0v-96h6V0z" fill="var(--vintage-story-birch)" />
						<path
							d="M-3-20h4M-1-44h4M-3-70h4"
							stroke="var(--vintage-story-birch-mark)"
							strokeWidth="2"
						/>
						<ellipse
							cy="-94"
							fill="var(--vintage-story-leaf)"
							rx="26"
							ry="34"
						/>
						<ellipse
							cx="8"
							cy="-100"
							fill="var(--vintage-story-leaf-light)"
							rx="12"
							ry="18"
						/>
					</g>
				))}

				{/* The windmill and the cottage. */}
				<Windmill x={900} y={334} />
				<Cottage x={680} y={348} />
				<g className="game-drift" fill="var(--vintage-story-smoke)">
					<circle cx="730" cy="210" r="8" />
					<circle cx="738" cy="188" r="11" />
					<circle cx="752" cy="162" r="14" />
					<circle cx="552" cy="286" r="8" />
					<circle cx="562" cy="264" r="11" />
					<circle cx="578" cy="238" r="14" />
				</g>

				{/* The workplace: kiln, vessels, skeps and a haystack. */}
				<Kiln x={548} y={360} />
				<Vessel x={602} y={362} />
				<Vessel x={624} y={366} />
				<Skep x={1010} y={356} />
				<Skep x={1060} y={358} />
				<g>
					<path
						d="M1110 364q4-56 46-60q42 4 46 60z"
						fill="var(--vintage-story-straw)"
					/>
					<path
						d="M1124 340q30-8 64 0M1116 354q40-8 80 0"
						fill="none"
						stroke="var(--vintage-story-thatch-dark)"
						strokeWidth="3"
					/>
				</g>

				{/* The old machine, half swallowed by the grass. */}
				<Machine x={1330} y={370} />

				{/* A field of flax behind a wattle fence. */}
				<path
					d={FLAX}
					stroke="var(--vintage-story-flax)"
					strokeLinecap="round"
					strokeWidth="2.5"
				/>
				<g fill="var(--vintage-story-flax-flower)">
					<circle cx="210" cy="360" r="3" />
					<circle cx="252" cy="358" r="3" />
					<circle cx="308" cy="362" r="3" />
					<circle cx="364" cy="358" r="3" />
					<circle cx="420" cy="360" r="3" />
					<circle cx="462" cy="358" r="3" />
				</g>
				<Wattle width={312} x={180} y={392} />

				{/* The great gear sunk in the ground, stones and flowers. */}
				<SunkGear x={1236} y={428} />
				<g fill="var(--vintage-story-stone)">
					<path d="M90 400l8-14 18-4 14 8 4 10z" />
					<path d="M960 402l6-10 14-4 10 6 4 8z" />
				</g>
				<g fill="var(--vintage-story-flower)">
					<circle cx="520" cy="396" r="3" />
					<circle cx="560" cy="402" r="3" />
					<circle cx="700" cy="398" r="3" />
					<circle cx="1000" cy="398" r="3" />
					<circle cx="1390" cy="400" r="3" />
				</g>

				{/* Up front: long grass and the edge of the meadow. */}
				<path
					d="M0 440V408l150-6 180 6 200-4 200 4 180-6 200 6 180-4 160 4 150-4V440z"
					fill="var(--vintage-story-front)"
				/>
				<path
					d="M20 410l-6-22M28 410l2-24M36 410l8-18M1540 410l-6-20M1548 410l2-24M1556 410l8-18"
					stroke="var(--vintage-story-front)"
					strokeLinecap="round"
					strokeWidth="4"
				/>
			</svg>
		</>
	);
}
