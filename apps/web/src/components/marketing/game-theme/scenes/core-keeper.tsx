import {
	Base,
	Blocks,
	Core,
	columns,
	Dais,
	type Metal,
	Minecart,
	Mushroom,
	Ore,
	Pillar,
	Rail,
	stars,
	Tulip,
} from "./core-keeper-parts";

/**
 * The backdrop of the Core Keeper page: an original flat illustration of a
 * cavern far underground, built from chunky square tiles. The ancient Core
 * glows on its stepped dais between two crystal pillars; a minecart of ore
 * waits on the rail to the left, a small wooden base with a workbench, a
 * chest and a torch stands to the right, and glow tulips, mushrooms, roots
 * and an underground pool light the dark. Colours are CSS variables
 * (`--core-keeper-*` in themes/core-keeper.css): a lantern-lit clay cave by
 * day, deep blue rock and a bright Core by night.
 */

const SPORES = stars(44, 11, 16, 420);
const MOTES = stars(16, 29, 200, 400);

/** Tiles per column, 40 px each: the far wall, the floor and the ceiling. */
const FAR = columns("5544544334333222222222222334556778899aab");
const FLOOR = columns("4432222222222111111111111111111111110000");
const CEILING = columns("112223322334444");
const NEAR = columns("3221");

const FAR_ORE: [number, number, Metal][] = [
	[290, 328, "copper"],
	[1130, 250, "iron"],
	[1210, 200, "copper"],
	[1330, 176, "tin"],
	[1470, 236, "iron"],
	[1530, 300, "copper"],
];
const FLOOR_ORE: [number, number, Metal][] = [
	[24, 300, "tin"],
	[92, 330, "copper"],
	[200, 384, "iron"],
	[460, 394, "copper"],
	[700, 410, "tin"],
	[1180, 412, "iron"],
];

const ROOTS =
	"M1060 40q-6 30 4 60M1180 120q8 24-2 50M1300 80q-6 40 6 70M1420 120q10 30 0 56M1540 160q-8 20 4 40";
const THREADS = "M1120 80V150M1250 120V170M1372 120V196M1500 160V214";
const WORMS = [
	[1120, 150],
	[1250, 170],
	[1372, 196],
	[1500, 214],
];
const TULIPS = [548, 574, 1020, 1046];

export function CoreKeeperScene() {
	return (
		<>
			{/* Spores drifting in the dark, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-drift" fill="var(--core-keeper-spore)">
					{SPORES.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far wall of the cavern, ore glinting in it. */}
				<Blocks base={440} heights={FAR} tone="far" x={0} />
				{FAR_ORE.map(([x, y, metal]) => (
					<Ore key={`${x}-${y}`} metal={metal} x={x} y={y} />
				))}

				{/* The ceiling hangs over the right; roots and glow worms drop from it. */}
				<Blocks base={0} hang heights={CEILING} tone="wall" x={1000} />
				<path
					d={ROOTS}
					fill="none"
					stroke="var(--core-keeper-root)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<path d={THREADS} stroke="var(--core-keeper-thread)" strokeWidth="2" />
				<g className="game-pulse">
					{WORMS.map(([x, y]) => (
						<g key={x}>
							<circle
								cx={x}
								cy={y}
								fill="var(--core-keeper-worm-halo)"
								r="12"
							/>
							<circle cx={x} cy={y} fill="var(--core-keeper-worm)" r="4" />
						</g>
					))}
				</g>

				{/* The Core, its pillars and its dais. */}
				<Core x={800} y={248} />
				<Pillar x={640} y={234} />
				<Pillar x={960} y={234} />

				{/* The cave floor, the rail ledge on the left and the pool on the right. */}
				<Blocks base={440} heights={FLOOR} tone="wall" x={0} />
				{FLOOR_ORE.map(([x, y, metal]) => (
					<Ore key={`${x}-${y}`} metal={metal} x={x} y={y} />
				))}
				<Dais x={800} />
				<path d="M1440 404h160v36h-160z" fill="var(--core-keeper-water)" />
				<path d="M1440 404h160v5h-160z" fill="var(--core-keeper-water-light)" />
				<path
					d="M1462 420h22v3h-22zM1512 430h30v3h-30zM1556 416h16v3h-16z"
					fill="var(--core-keeper-glint)"
				/>

				{/* The minecart on its rail, and the wooden base. */}
				<Rail from={120} to={520} y={360} />
				<Minecart x={360} y={354} />
				<Base x={1080} y={400} />

				{/* Glow tulips and mushrooms. */}
				{TULIPS.map((x) => (
					<Tulip key={x} x={x} y={400} />
				))}
				<Mushroom scale={0.8} x={60} y={280} />
				<Mushroom scale={0.6} x={1064} y={400} />
				<Mushroom scale={1.2} x={1420} y={400} />

				{/* Dark tiles and drifting motes in the foreground. */}
				<Blocks base={440} heights={NEAR} tone="near" x={0} />
				<Blocks base={440} heights={[2]} tone="near" x={1560} />
				<g
					className="game-drift game-hero-only"
					fill="var(--core-keeper-spore)"
				>
					{MOTES.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
			</svg>
		</>
	);
}
