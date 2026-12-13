import {
	Belt,
	Block,
	Core,
	Drill,
	Duo,
	floorTiles,
	HORIZON,
	Lancer,
	orePatch,
	pixelDisc,
	ridge,
	Solar,
	stars,
	TILE,
	tx,
	ty,
	Wall,
} from "./mindustry-parts";

/**
 * The backdrop of the Mindustry page: an original pixel illustration of a
 * base on a rocky plain, seen from above at a tilt. Conveyors run in from
 * drills on copper, lead and titanium ore to the core in the middle, twin
 * turrets and an energy turret stand round it behind copper walls, and a wave
 * of enemy fliers comes in over the cliffs on the right. Colours are CSS
 * variables (`--mdy-*` in themes/mindustry.css): a dusty day, and a night
 * when the core, the lamps and the power lasers glow yellow.
 */

const HIGH_STARS = stars(60, 13, 8, 430);
const LOW_STARS = stars(28, 31, 16, 200);

/** Heights of the far cliffs, per column: low on the left, behind the copy. */
const FAR = [
	14, 14, 20, 20, 16, 24, 24, 18, 18, 26, 30, 30, 24, 28, 34, 34, 28, 36, 40,
	40, 46, 52, 52, 44, 50, 58, 58, 64, 70, 70, 62, 56, 66, 76, 84, 84, 78, 70,
	70, 62, 58, 66, 74, 74, 68, 60, 54, 54, 48, 48,
];
const NEAR = [
	6, 6, 10, 10, 8, 12, 12, 8, 14, 14, 10, 16, 16, 12, 12, 18, 14, 14, 20, 20,
	16, 16, 22, 22, 18, 24, 24, 20, 20, 28, 28, 24, 30, 30, 36, 36, 30, 26, 26,
	32, 38, 38, 34, 28, 28, 24, 30, 30, 22, 22,
];
/** Dark rock along the bottom edge, rising at both sides. */
const FRONT = [
	52, 52, 44, 38, 38, 30, 22, 16, 16, 12, 10, 10, 8, 8, 6, 6, 6, 8, 8, 6, 6, 6,
	6, 6, 6, 6, 6, 6, 6, 6, 8, 8, 6, 6, 6, 8, 8, 10, 10, 12, 14, 18, 18, 24, 30,
	30, 38, 44, 50, 56,
];

const DUST = floorTiles(90, 7, 10);
const SAND = floorTiles(46, 19, 10);
const COPPER =
	orePatch(16, 3, 4.5, 3, 3) +
	orePatch(45, 6, 3, 2, 5) +
	orePatch(2, 6, 2, 1.5, 9);
const LEAD = orePatch(34, 2, 3.5, 1.6, 11) + orePatch(7, 1, 3, 1.2, 15);
const TITANIUM = orePatch(36, 6, 3.6, 1.8, 21);
const COAL = orePatch(42, 1, 2.5, 1, 27) + orePatch(10, 6, 2, 1.4, 33);

/** Metal floor plates under the base, cut as one path. */
const PLATES = Array.from({ length: 13 * 8 }, (_, index) => {
	const c = 19 + (index % 13);
	const r = 1 + Math.floor(index / 13);
	return `M${tx(c) + 1} ${ty(r) + 1}h30v18h-30z`;
}).join("");

const FRONT_WALLS = [19, 20, 21, 22, 23, 24, 26, 27, 28, 29, 30, 31];
const SIDE_WALLS = [33, 34, 35, 36, 37, 38];

const ROCKS: [number, number, number][] = [
	[4, 1, 1],
	[46, 0, 2],
	[48, 2, 1],
	[3, 8, 2],
	[9, 8, 1],
	[12, 7, 1],
	[41, 8, 2],
	[47, 7, 1],
];

const BULLETS = [
	[972, 238],
	[1004, 222],
	[1036, 206],
	[1000, 196],
	[1044, 182],
	[1088, 168],
];

/** An enemy flier heading for the base, nose to the left, trail behind. */
function Flyer({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M18-2h14v4H18zM34-1h8v2h-8z" fill="var(--mdy-flyer-light)" />
			<path d="M0 0l18-9-5 9 5 9z" fill="var(--mdy-flyer)" />
			<path d="M5 0l8-3v6z" fill="var(--mdy-flyer-light)" />
		</g>
	);
}

/** A small walking enemy mech on the plain. */
function Crawler({ c, r }: { c: number; r: number }) {
	const x = tx(c) + 8;
	const y = ty(r) - 6;
	return (
		<g>
			<path
				d={`M${x - 2} ${y + 14}h6v8h-6zM${x + 12} ${y + 10}h6v8h-6z`}
				fill="var(--mdy-flyer-dark)"
			/>
			<rect fill="var(--mdy-flyer)" height="14" width="16" x={x} y={y + 2} />
			<rect
				fill="var(--mdy-flyer-light)"
				height="4"
				width="8"
				x={x + 4}
				y={y + 5}
			/>
		</g>
	);
}

export function MindustryScene() {
	return (
		<>
			{/* Pixel stars, bars of cloud and the sun or the moon, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				shapeRendering="crispEdges"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--mdy-star)">
					{HIGH_STARS.map(({ key, size, x, y }) => (
						<rect height={size} key={key} width={size} x={x} y={y} />
					))}
				</g>
				<path d={pixelDisc(1250, 96, 66)} fill="var(--mdy-halo)" />
				<path d={pixelDisc(1250, 96, 42)} fill="var(--mdy-sun)" />
				<path
					d="M1228 78h12v12h-12zM1262 108h18v12h-18zM1244 120h6v6h-6z"
					fill="var(--mdy-sun-mark)"
				/>
				<path
					d="M980 60h180v8H980zM1020 68h90v6h-90zM1340 150h200v8h-200zM1380 158h80v6h-80z"
					fill="var(--mdy-cloud)"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				shapeRendering="crispEdges"
				viewBox="0 0 1600 440"
			>
				{/* Low stars and a bar of haze over the cliffs. */}
				<g fill="var(--mdy-star)">
					{LOW_STARS.map(({ key, size, x, y }) => (
						<rect height={size} key={key} width={size} x={x} y={y} />
					))}
				</g>
				<path
					d="M760 176h220v8H760zM820 184h110v6H820zM1180 210h180v8h-180z"
					fill="var(--mdy-cloud)"
				/>

				{/* Far cliffs in steps, lit along their tops, and a nearer ledge. */}
				<path d={ridge(FAR, HORIZON)} fill="var(--mdy-ridge-light)" />
				<path d={ridge(FAR, HORIZON, 5)} fill="var(--mdy-ridge-far)" />
				<path d={ridge(NEAR, HORIZON)} fill="var(--mdy-ridge-light)" />
				<path d={ridge(NEAR, HORIZON, 4)} fill="var(--mdy-ridge)" />

				{/* The wave: fliers over the cliffs, and the turrets' shots. */}
				<g className="game-drift">
					<Flyer x={1096} y={170} />
					<Flyer scale={0.9} x={1168} y={136} />
					<Flyer scale={0.8} x={1226} y={186} />
					<Flyer scale={0.75} x={1310} y={124} />
					<Flyer scale={0.7} x={1386} y={168} />
					<Flyer scale={0.6} x={1462} y={116} />
				</g>
				<g fill="var(--mdy-tracer)">
					{BULLETS.map(([x, y]) => (
						<rect height="4" key={x} width="6" x={x} y={y} />
					))}
				</g>

				{/* The floor: dust, dark sand and ore. */}
				<rect fill="var(--mdy-floor)" height="200" width="1600" y={HORIZON} />
				<path d={DUST} fill="var(--mdy-floor-dark)" />
				<path d={SAND} fill="var(--mdy-sand)" />
				<path d={COPPER} fill="var(--mdy-copper)" />
				<path d={LEAD} fill="var(--mdy-lead)" />
				<path d={TITANIUM} fill="var(--mdy-titanium)" />
				<path d={COAL} fill="var(--mdy-coal)" />

				{/* Metal plates under the base, and the two conveyors to the core. */}
				<rect
					fill="var(--mdy-plate-dark)"
					height={8 * 20}
					width={13 * TILE}
					x={tx(19)}
					y={ty(1)}
				/>
				<path d={PLATES} fill="var(--mdy-plate)" />
				<Belt
					from={13}
					items={[
						[0, "var(--mdy-copper)"],
						[2, "var(--mdy-copper)"],
						[5, "var(--mdy-copper)"],
						[7, "var(--mdy-copper)"],
						[9, "var(--mdy-copper)"],
					]}
					r={4}
					to={23}
				/>
				<Belt
					from={38}
					items={[
						[0, "var(--mdy-titanium)"],
						[2, "var(--mdy-lead)"],
						[4, "var(--mdy-titanium)"],
						[7, "var(--mdy-lead)"],
						[9, "var(--mdy-lead)"],
					]}
					r={4}
					to={27}
				/>

				{/* The back row: rocks, scrap, solar panels, the energy turret. */}
				{ROCKS.filter(([, r]) => r < 3).map(([c, r, w]) => (
					<Block
						c={c}
						key={`${c}-${r}`}
						r={r}
						side="var(--mdy-rock-side)"
						top="var(--mdy-rock)"
						w={w}
						z={12}
					/>
				))}
				<Block
					c={43}
					r={0}
					side="var(--mdy-rock-side)"
					top="var(--mdy-scrap)"
					w={2}
					z={10}
				/>
				<Solar c={22} r={1} />
				<Solar c={23} r={1} />
				<Solar c={27} r={1} />
				<Solar c={28} r={1} />
				<Block
					c={20}
					r={1}
					side="var(--mdy-block-side)"
					top="var(--mdy-block-dark)"
					z={8}
				/>
				<rect
					fill="var(--mdy-lamp)"
					height="6"
					width="8"
					x={tx(20) + 12}
					y={ty(1) - 1}
				/>
				<Lancer c={30} r={0} turn={18} />
				<path
					d={`M${tx(20) + 20} ${ty(1) + 1}H${tx(30) + 20}`}
					stroke="var(--mdy-laser-halo)"
					strokeWidth="9"
				/>
				<path
					d={`M${tx(20) + 20} ${ty(1) + 1}H${tx(30) + 20}`}
					stroke="var(--mdy-laser)"
					strokeWidth="3"
				/>

				{/* Drills on the ore, turrets beside the core. */}
				<Drill c={14} item="var(--mdy-copper)" r={2} />
				<Drill c={17} item="var(--mdy-copper)" r={2} spin />
				<Drill c={33} item="var(--mdy-lead)" r={2} />
				<Duo c={21} r={2} turn={-12} />
				<Duo c={29} r={2} turn={34} />

				{/* The core, in the middle of everything. */}
				<Core c={24} r={3} />

				{/* The front row: drills below the belts, turrets, the wall. */}
				<Drill c={15} item="var(--mdy-copper)" r={5} />
				<Drill c={34} item="var(--mdy-titanium)" r={5} />
				<Duo c={21} r={6} turn={-24} />
				<Duo c={29} r={6} turn={40} />
				<Crawler c={44} r={3} />
				<Crawler c={46} r={4} />
				{FRONT_WALLS.map((c) => (
					<Wall c={c} key={c} metal="copper" r={8} />
				))}
				{SIDE_WALLS.map((c) => (
					<Wall c={c} key={c} metal="titanium" r={8} />
				))}
				{ROCKS.filter(([, r]) => r >= 3).map(([c, r, w]) => (
					<Block
						c={c}
						key={`${c}-${r}`}
						r={r}
						side="var(--mdy-rock-side)"
						top="var(--mdy-rock)"
						w={w}
						z={14}
					/>
				))}

				{/* Up front: dark rock along the bottom edge. */}
				<path d={ridge(FRONT, 440)} fill="var(--mdy-front-light)" />
				<path d={ridge(FRONT, 440, 4)} fill="var(--mdy-front)" />
			</svg>
		</>
	);
}
