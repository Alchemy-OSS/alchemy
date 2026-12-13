/**
 * The backdrop of the Avorion page: an original flat illustration of a
 * block-built mining ship working an asteroid field. A ringed planet and a
 * nebula hang in the sky, a block station waits in the distance, and the
 * ship's mining beam cuts into an ore-veined rock. Colours are CSS variables
 * (`--av-*` in themes/avorion.css): a pale hazy sector by day, deep space at
 * night.
 */

import { Asteroid, Ship, Station } from "./avorion-parts";

const STARS = Array.from({ length: 46 }, (_, index) => {
	const x = 20 + ((index * 211) % 1560);
	const y = 24 + ((index * 53) % 200);
	const size = index % 5 === 0 ? 3 : 2;
	return `M${x} ${y}h${size}v${size}h-${size}z`;
}).join("");

/** Far, flat silhouettes of the asteroid belt. */
const FAR_ROCKS = [
	{ r: 10, x: 90, y: 300 },
	{ r: 16, x: 210, y: 262 },
	{ r: 8, x: 300, y: 318 },
	{ r: 12, x: 420, y: 284 },
	{ r: 9, x: 1090, y: 210 },
	{ r: 14, x: 1180, y: 274 },
	{ r: 8, x: 1230, y: 220 },
	{ r: 11, x: 1540, y: 250 },
];

/** Rocks around the ship, drawn in full. */
const MID_ROCKS = [
	{ ore: false, r: 40, x: 330, y: 300 },
	{ ore: false, r: 24, x: 470, y: 248 },
	{ ore: false, r: 34, x: 1120, y: 352 },
	{ ore: true, r: 52, x: 1290, y: 380 },
];

export function AvorionScene() {
	return (
		<>
			{/* Stars, a drifting nebula and a ringed planet, right of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--av-star)" />
				<g className="game-drift">
					<path
						d="M780 160q30-50 120-44 50-44 140-22 70-28 140 6 66-4 84 40-30 40-120 32-60 30-150 12-80 22-150 4-64 2-64-28z"
						fill="var(--av-nebula)"
					/>
					<path
						d="M940 170q30-30 100-22 50-24 110 0 50 4 50 30-40 22-110 14-60 16-110 0-46-2-40-22z"
						fill="var(--av-nebula-2)"
					/>
				</g>
				{/* The ringed planet: back of the ring, the globe, then the front. */}
				<g transform="rotate(-14 1380 120)">
					<ellipse
						cx="1380"
						cy="120"
						fill="none"
						rx="112"
						ry="20"
						stroke="var(--av-planet-ring)"
						strokeWidth="8"
					/>
					<circle cx="1380" cy="120" fill="var(--av-planet)" r="62" />
					<path
						d="M1380 58a62 62 0 0 1 0 124a44 62 0 0 0 0 -124z"
						fill="var(--av-planet-dark)"
					/>
					<path
						d="M1268 120a112 20 0 0 0 224 0"
						fill="none"
						stroke="var(--av-planet-ring)"
						strokeWidth="8"
					/>
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far belt. */}
				{FAR_ROCKS.map((rock) => (
					<circle
						cx={rock.x}
						cy={rock.y}
						fill="var(--av-far-rock)"
						key={`${rock.x}-${rock.y}`}
						r={rock.r}
					/>
				))}

				{/* A block station in the distance. */}
				<Station x={1440} y={318} />

				{/* Rocks around the ship. */}
				{MID_ROCKS.map((rock) => (
					<Asteroid
						key={`${rock.x}-${rock.y}`}
						ore={rock.ore}
						r={rock.r}
						x={rock.x}
						y={rock.y}
					/>
				))}

				{/* The ship, its mining beam and the rock it is cutting. */}
				<Ship x={800} y={236} />
				<path d="M706 292L584 362l12 14 124-80z" fill="var(--av-beam-glow)" />
				<path
					d="M712 296L590 368"
					stroke="var(--av-beam)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<Asteroid ore r={58} x={560} y={384} />
				<circle cx="590" cy="368" fill="var(--av-beam)" r="9" />

				{/* Up front: big rocks drifting past at both edges. */}
				<Asteroid front r={110} x={70} y={440} />
				<Asteroid front r={130} x={1530} y={450} />
				<path
					d="M240 440q30-26 80-20 30-12 60 6 30 0 40 14zM1180 440q40-30 100-24 20-8 40 24z"
					fill="var(--av-front)"
				/>
			</svg>
		</>
	);
}
