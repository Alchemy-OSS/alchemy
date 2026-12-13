import {
	Bridge,
	Car,
	CHEQUER,
	crowd,
	face,
	GRID,
	Gantry,
	KERB_RED,
	KERB_WHITE,
	STEPS,
	strip,
	v,
	Wheel,
	wall,
} from "./project-cars-parts";

/**
 * The backdrop of the Project CARS page: an original flat illustration of a
 * grid lined up on the start straight, seen from the track in one-point
 * perspective. Four cars in plain liveries wait under the start gantry and
 * its red lights; an arched footbridge spans the straight beyond, the pit
 * garages and fence run down the left, a roofed grandstand full of people
 * down the right, and a Ferris wheel and floodlight masts stand over the far
 * hills. Colours are CSS variables (`--project-cars-*` in
 * themes/project-cars.css): a clear race afternoon, and a night race under
 * floodlights with the garages and tail lights lit.
 */

const STARS = Array.from({ length: 36 }, (_, index) => {
	const x = 620 + ((index * 149) % 980);
	const y = 10 + ((index * 67) % 150);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const HILLS =
	"M0 288V262Q120 244 260 256T540 250T820 262T1100 246T1380 258T1600 250V288z";
const TREES = Array.from({ length: 30 }, (_, index) => {
	const x = 20 + index * 54 + ((index * 17) % 23);
	const r = 9 + ((index * 5) % 7);
	return `M${x - r} 288a${r} ${r} 0 0 1 ${r * 2} 0z`;
}).join("");

/** Garage doors along the pit building, one between each depth step. */
const DOORS = STEPS.slice(0, 14)
	.map((s) => wall(-900, s * 0.97, s * 0.86, 0, 150))
	.join("");
const POSTS = STEPS.map((s) => wall(-560, s, s * 0.985, 50, 214)).join("");
const BOARDS = (odd: boolean) =>
	STEPS.slice(0, 15)
		.filter((_, index) => index % 2 === (odd ? 1 : 0))
		.map((s) => wall(620, s, s * 0.82, 8, 54))
		.join("");
const TIERS = Array.from({ length: 8 }, (_, row) => {
	const x = 660 + row * 55;
	const h = 60 + row * 40;
	return face([
		[x, 1.6, h],
		[x, 0.04, h],
		[x, 0.04, h + 6],
		[x, 1.6, h + 6],
	]);
}).join("");
const COLUMNS = STEPS.slice(0, 12)
	.filter((_, index) => index % 3 === 0)
	.map((s) => wall(1100, s, s * 0.98, 380, 440))
	.join("");

export function ProjectCarsScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill={v("star")} />
				<circle cx="1330" cy="78" fill={v("sun-halo")} r="58" />
				<circle cx="1330" cy="78" fill={v("sun")} r="34" />
				<g className="game-drift" fill={v("cloud")}>
					<rect height="18" rx="9" width="220" x="700" y="58" />
					<rect height="14" rx="7" width="150" x="760" y="40" />
					<rect height="16" rx="8" width="240" x="1100" y="132" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far hills, the Ferris wheel and the floodlight masts. */}
				<path d={HILLS} fill={v("hill-far")} />
				<Wheel />
				<path d={TREES} fill={v("hill-trees")} />
				<path
					d="M1078 318V140h4v178zM622 312V186h4v126z"
					fill={v("steel-dark")}
				/>
				<path d="M1064 128h32v14h-32zM610 176h28v12h-28z" fill={v("lamp")} />
				<ellipse cx="1080" cy="150" fill={v("flood-halo")} rx="70" ry="34" />
				<ellipse cx="624" cy="196" fill={v("flood-halo")} rx="56" ry="28" />
				<rect fill={v("grass")} height="152" width="1600" y="288" />

				{/* The pit lane, the garages and the fence on the pit wall. */}
				<path d={strip(-900, -560, 1.6, 0.02)} fill={v("concrete")} />
				<path d={wall(-900, 1.6, 0.02, 0, 220)} fill={v("building")} />
				<path d={DOORS} fill={v("garage")} />
				<path d={wall(-900, 1.6, 0.02, 168, 204)} fill={v("glass-band")} />
				<path
					d={face([
						[-900, 1.6, 222],
						[-900, 0.02, 222],
						[-820, 0.02, 236],
						[-820, 1.6, 236],
					])}
					fill={v("roof")}
				/>
				<path d={wall(-560, 1.6, 0.02, 0, 50)} fill={v("wall")} />
				<path d={wall(-560, 1.6, 0.02, 50, 210)} fill={v("fence")} />
				<path d={POSTS} fill={v("steel-dark")} />

				{/* The grandstand: boards, tiers of people and the roof. */}
				<path d={wall(620, 1.6, 0.02, 0, 60)} fill={v("wall")} />
				<path d={BOARDS(false)} fill={v("board-a")} />
				<path d={BOARDS(true)} fill={v("board-b")} />
				<path
					d={face([
						[660, 1.6, 60],
						[660, 0.04, 60],
						[1100, 0.04, 380],
						[1100, 1.6, 380],
					])}
					fill={v("stand")}
				/>
				<path d={TIERS} fill={v("stand-line")} />
				<path d={crowd(false)} fill={v("crowd")} />
				<path d={crowd(true)} fill={v("crowd-b")} />
				<path d={COLUMNS} fill={v("steel")} />
				<path
					d={face([
						[760, 1.6, 440],
						[760, 0.04, 440],
						[1150, 0.04, 440],
						[1150, 1.6, 440],
					])}
					fill={v("roof-under")}
				/>
				<path d={wall(760, 1.6, 0.04, 440, 466)} fill={v("roof")} />

				{/* The track: rubbered line, kerbs, grid boxes and the start line. */}
				<path d={strip(-500, 500, 1.6, 0.02)} fill={v("asphalt")} />
				<path
					d={`${strip(-330, -170, 1.6, 0.02)}${strip(170, 330, 1.6, 0.02)}`}
					fill={v("groove")}
				/>
				<path
					d={`${strip(-500, -472, 1.6, 0.02)}${strip(472, 500, 1.6, 0.02)}`}
					fill={v("line")}
				/>
				<path d={KERB_RED} fill={v("kerb")} />
				<path d={KERB_WHITE} fill={v("line")} />
				<path d={GRID} fill={v("line")} />
				<path d={strip(-500, 500, 0.26, 0.244)} fill={v("line")} />
				<path d={CHEQUER} fill={v("carbon")} />

				{/* The bridge, the gantry and the grid, far to near. */}
				<Bridge />
				<Gantry />
				<Car livery={v("livery-d")} s={0.33} x={250} />
				<Car livery={v("livery-c")} s={0.41} x={-250} />
				<Car livery={v("livery-b")} s={0.53} x={250} />
				<Car livery={v("livery-a")} s={0.67} x={-250} />

				{/* Up front: the pit board over the wall and a marshal's flag. */}
				<g className="game-hero-only">
					<path d="M150 440l30-150h7l-27 150z" fill={v("pole")} />
					<path d="M146 250h80v46h-80z" fill={v("pitboard")} />
					<path
						d="M156 260h44v7h-44zM156 274h60v7h-60zM156 287h30v4h-30z"
						fill={v("pitboard-mark")}
					/>
				</g>
				<path d="M1452 440V246h6v194z" fill={v("pole")} />
				<path
					d="M1458 250q30-10 56 0t50 0v44q-26 10-50 0t-56 0z"
					fill={v("flag")}
				/>
			</svg>
		</>
	);
}
