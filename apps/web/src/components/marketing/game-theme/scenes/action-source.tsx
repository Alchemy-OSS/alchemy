import {
	Billboard,
	Fire,
	FireWindows,
	Helicopter,
	WaterTower,
} from "./action-source-parts";

/**
 * The backdrop of the Action: Source page: an original flat illustration of
 * the rooftop finale of an action film. Across the street one block goes up
 * in a fireball, a helicopter circles its searchlight over the roof, doves
 * scatter past a blank billboard and spent brass lies along the ledge, with
 * water towers and the city skyline all around. Colours are CSS variables
 * (`--as-*` in themes/action-source.css): a hot orange and teal afternoon,
 * and a teal night lit by the fire, the lamps and the city.
 */

type Block = [x: number, width: number, top: number];

/** The skyline far off; low on the left, behind the copy. */
const TOWERS: Block[] = [
	[0, 60, 250],
	[60, 40, 232],
	[100, 70, 262],
	[170, 50, 240],
	[220, 80, 254],
	[300, 44, 226],
	[344, 70, 248],
	[414, 56, 234],
	[470, 64, 214],
	[534, 40, 206],
	[574, 70, 210],
	[644, 52, 200],
	[696, 90, 150],
	[786, 46, 186],
	[832, 60, 168],
	[1006, 80, 140],
	[1086, 50, 180],
	[1136, 64, 206],
	[1200, 90, 160],
	[1290, 48, 196],
	[1338, 70, 174],
	[1408, 56, 212],
	[1464, 80, 186],
	[1544, 56, 222],
];

/** The blocks across the street; the one at 880 is the one on fire. */
const BLOCKS: Block[] = [
	[0, 170, 262],
	[170, 150, 240],
	[320, 150, 272],
	[470, 130, 252],
	[600, 150, 236],
	[750, 130, 262],
	[880, 180, 222],
	[1060, 140, 250],
	[1200, 160, 232],
	[1360, 120, 262],
	[1480, 120, 236],
];

/** Lit windows in a repeatable pattern, so server and browser agree. */
function windows(blocks: Block[], size: number, base: number, skip: number) {
	return blocks
		.map(([x, width, top], block) => {
			const cols = Math.floor((width - 8) / (size * 3));
			const rows = Math.floor((base - top - 16) / (size * 4));
			return Array.from({ length: cols * rows }, (_, index) => index)
				.filter((index) => (index * 5 + block * 3) % 7 < skip)
				.map((index) => {
					const left = x + 8 + (index % cols) * size * 3;
					const y = top + 12 + Math.floor(index / cols) * size * 4;
					return `M${left} ${y}h${size}v${size * 1.6}h-${size}z`;
				})
				.join("");
		})
		.join("");
}

const SKYLINE = TOWERS.map(([x, w, y]) => `M${x} 300V${y}h${w}V300z`).join("");
const CITY_LIGHTS = windows(TOWERS, 4, 300, 2);
const STANDING = BLOCKS.filter(([x]) => x !== 880);
const FRONTS = STANDING.map(([x, w, y]) => `M${x} 360V${y}h${w}V360z`).join("");
const CORNICES = BLOCKS.map(
	([x, w, y]) => `M${x - 4} ${y}h${w + 8}v8h-${w + 8}z`
).join("");
const BLOCK_WINDOWS = windows(STANDING, 8, 360, 3);

const STARS = Array.from({ length: 44 }, (_, index) => {
	const x = (index * 173) % 1600;
	const y = 12 + ((index * 61) % 150);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const DOVE = "M-18-8Q-8-10 0 2Q8-10 18-8Q8-4 0 8Q-8-4-18-8z";
const DOVES: [number, number, number][] = [
	[700, 160, 1],
	[748, 128, 0.8],
	[790, 168, 0.9],
	[836, 112, 0.7],
];

const CASINGS: [number, number, number][] = [
	[240, 428, 20],
	[262, 432, -40],
	[610, 426, 70],
	[650, 432, 10],
	[700, 424, -20],
	[930, 430, 50],
	[968, 424, -60],
	[1300, 430, 30],
];

const VENTS =
	"M1220 356v-22h44v22zM1282 356v-34h56v34zM1360 356v-14h30v14zM1218 334h48v-6h-48z";
const PIPES = "M1264 344h18M1338 340h22M1390 350h40v-30";
const TRACERS = "M120 318l130-10M300 290l96-6M1180 300l120-12M1420 330l120-6";

/** Stars at night, long cloud streaks by day. */
function Sky() {
	return (
		<svg
			aria-hidden
			className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
			preserveAspectRatio="xMidYMin slice"
			viewBox="0 0 1600 440"
		>
			<path d={STARS} fill="var(--as-star)" />
			<g fill="var(--as-cloud)">
				<rect height="10" rx="5" width="320" x="700" y="40" />
				<rect height="7" rx="3.5" width="200" x="820" y="58" />
				<rect height="9" rx="4.5" width="280" x="1220" y="46" />
				<rect height="6" rx="3" width="180" x="1300" y="62" />
			</g>
		</svg>
	);
}

export function ActionSourceScene() {
	return (
		<>
			<Sky />
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The low sun, or the moon, over the skyline. */}
				<g className="game-hero-only">
					<circle cx="1440" cy="146" fill="var(--as-halo)" r="110" />
					<circle cx="1440" cy="146" fill="var(--as-sun)" r="46" />
				</g>
				<path d={SKYLINE} fill="var(--as-far)" />
				<path
					d="M1016 140l10-18h40l10 18zM1044 122v-34h4v34zM726 150v-20h30v20zM1240 160l5-14h40l5 14z"
					fill="var(--as-far)"
				/>
				<path d={CITY_LIGHTS} fill="var(--as-far-window)" />

				{/* The blocks across the street, one of them burning. */}
				<Fire />
				<path d="M880 360V222h180v138z" fill="var(--as-mid-dark)" />
				<FireWindows />
				<path d={FRONTS} fill="var(--as-mid)" />
				<path d={CORNICES} fill="var(--as-mid-light)" />
				<path d={BLOCK_WINDOWS} fill="var(--as-window)" />
				<WaterTower base={236} x={1500} />
				<WaterTower base={236} x={624} />
				<path
					d={TRACERS}
					stroke="var(--as-tracer)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* The roof we stand on: its parapet, a stair hut, vents. */}
				<rect fill="var(--as-roof)" height="84" width="1600" y="356" />
				<rect fill="var(--as-parapet)" height="18" width="1600" y="352" />
				<rect fill="var(--as-roof-light)" height="5" width="1600" y="348" />
				<path d="M100 352v-70h130v70z" fill="var(--as-parapet)" />
				<path d="M92 284h146v-8H92z" fill="var(--as-roof-light)" />
				<path d="M140 352v-50h36v50z" fill="var(--as-door)" />
				<ellipse cx="158" cy="300" fill="var(--as-lamp-halo)" rx="30" ry="22" />
				<rect fill="var(--as-lamp)" height="5" width="14" x="151" y="292" />
				<WaterTower base={352} x={360} />
				<path d={VENTS} fill="var(--as-unit)" />
				<path
					d={PIPES}
					fill="none"
					stroke="var(--as-unit-dark)"
					strokeWidth="6"
				/>

				<Billboard />
				<g className="game-drift" fill="var(--as-dove)">
					{DOVES.map(([x, y, scale]) => (
						<path
							d={DOVE}
							key={`${x}-${y}`}
							transform={`translate(${x} ${y}) scale(${scale})`}
						/>
					))}
				</g>
				<Helicopter />

				{/* Up front: the ledge, spent brass and a dropped pistol case. */}
				<path d="M0 440v-24h1600v24z" fill="var(--as-front)" />
				<path d="M1040 416v-18h70v18z" fill="var(--as-front)" />
				<path d="M1066 398v-6h18v6z" fill="var(--as-front)" />
				<g fill="var(--as-brass)">
					{CASINGS.map(([x, y, angle]) => (
						<rect
							height="4"
							key={`${x}-${y}`}
							rx="1"
							transform={`rotate(${angle} ${x} ${y})`}
							width="10"
							x={x - 5}
							y={y - 2}
						/>
					))}
				</g>
			</svg>
		</>
	);
}
