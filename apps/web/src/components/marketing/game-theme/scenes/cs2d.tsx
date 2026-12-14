/**
 * The backdrop of the CS2D page: an original flat illustration of a tile map
 * seen from above at a tilt, the way the game shows its rounds. A paved lane
 * runs up the middle to a hatched bomb site with a planted charge, walls,
 * crates and flat-roofed houses rise from the tile grid, and a player in the
 * front looks up the lane: everything outside the view cone lies in shadow.
 * Colours are CSS variables (`--cs2d-*` in themes/cs2d.css): a bright day
 * map, and a dark night map where only the cone is lit.
 */

import {
	area,
	Block,
	cone,
	FAR_Z,
	grid,
	NEAR_Z,
	Player,
	poly,
	project,
} from "./cs2d-parts";

const WALL = {
	front: "var(--cs2d-wall)",
	side: "var(--cs2d-wall-side)",
	top: "var(--cs2d-wall-top)",
};
const CRATE = {
	front: "var(--cs2d-crate)",
	side: "var(--cs2d-crate-side)",
	top: "var(--cs2d-crate-top)",
};
const HOUSE = {
	front: "var(--cs2d-house)",
	side: "var(--cs2d-house-side)",
	top: "var(--cs2d-roof)",
};

const STARS = Array.from({ length: 34 }, (_, index) => {
	const x = 620 + ((index * 181 + 23) % 980);
	const y = 12 + ((index * 61) % 130);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const GRID = grid();
const LANE = area(-2, 2, FAR_Z, NEAR_Z);
const SIDE_LANE = area(-12, -2, 5.4, 5.9) + area(2, 14, 6.8, 7.3);
const SITE = area(-1.8, 1.8, 6.4, 8.2);
const HATCH = [-1.8, -1.2, -0.6, 0, 0.6]
	.map((x) => {
		const [x0, y0] = project(x, 6.4);
		const [x1, y1] = project(x + 1.2, 8.2);
		return `M${x0} ${y0}L${x1} ${y1}`;
	})
	.join("");
const SCORCH = project(1.1, 6.9);
const C4 = project(0.5, 7.3);

/** Where the player stands, and what lies in its view. */
const PLAYER = project(0.4, 3.6);
const VIEW = poly(cone(0.4, 3.6, 6.2));
const SHADOW = `M0 230H1600V440H0z${VIEW}`;
const AIM = project(-0.3, 7.4);

export function Cs2dScene() {
	return (
		<>
			{/* Stars and a pale sun above the map edge, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--cs2d-star)" />
				<circle cx="1180" cy="80" fill="var(--cs2d-sun-halo)" r="56" />
				<circle cx="1180" cy="80" fill="var(--cs2d-sun)" r="24" />
				<g fill="var(--cs2d-cloud)">
					<rect height="14" rx="3" width="200" x="880" y="112" />
					<rect height="14" rx="3" width="140" x="1320" y="136" />
					<rect height="14" rx="3" width="120" x="1380" y="50" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Houses past the map edge and the low wall round the map. */}
				<Block colours={HOUSE} h={1.2} x0={-6} x1={-1.4} z0={10.6} z1={12} />
				<Block colours={HOUSE} h={1.5} x0={5} x1={14} z0={10.6} z1={13} />
				<Block colours={WALL} h={0.6} x0={-40} x1={40} z0={FAR_Z} z1={10.6} />

				{/* The tile floor: ground, paved lanes, grid and bomb site. */}
				<path d="M0 230H1600V440H0z" fill="var(--cs2d-ground)" />
				<path d={LANE + SIDE_LANE} fill="var(--cs2d-pave)" />
				<path d={GRID} stroke="var(--cs2d-grid)" strokeWidth="2" />
				<path d={SITE} fill="var(--cs2d-site-fill)" />
				<path
					d={SITE + HATCH}
					fill="none"
					stroke="var(--cs2d-site)"
					strokeWidth="4"
				/>
				<ellipse
					cx={SCORCH[0]}
					cy={SCORCH[1]}
					fill="var(--cs2d-scorch)"
					rx="34"
					ry="8"
				/>

				{/* Walls, crates and houses, far to near. */}
				<Block colours={HOUSE} h={0.9} x0={-16} x1={-9} z0={7} z1={FAR_Z} />
				<Block colours={WALL} h={0.9} x0={2.6} x1={9} z0={7.8} z1={8.4} />
				<Block colours={WALL} h={0.9} x0={-8} x1={-2.6} z0={6} z1={6.6} />
				<Block
					colours={CRATE}
					h={0.7}
					mark="var(--cs2d-crate-mark)"
					x0={2.3}
					x1={3}
					z0={5.6}
					z1={6.3}
				/>
				<Block colours={HOUSE} h={1.2} x0={4} x1={12} z0={3.6} z1={5.4} />
				<Block
					colours={CRATE}
					h={0.7}
					mark="var(--cs2d-crate-mark)"
					x0={-3.2}
					x1={-2.5}
					z0={4.4}
					z1={5.1}
				/>
				<Block
					colours={CRATE}
					h={0.7}
					mark="var(--cs2d-crate-mark)"
					x0={-2.4}
					x1={-1.7}
					z0={4.4}
					z1={5.1}
				/>
				<Block
					colours={CRATE}
					h={0.9}
					mark="var(--cs2d-crate-mark)"
					x0={-4.8}
					x1={-3.6}
					z0={3.1}
					z1={4.3}
				/>

				{/* The planted charge, its lamp blinking. */}
				<path d={`M${C4[0] - 10} ${C4[1]}h20v-6h-20z`} fill="var(--cs2d-gun)" />
				<circle
					className="game-pulse"
					cx={C4[0] + 6}
					cy={C4[1] - 8}
					fill="var(--cs2d-bomb-light)"
					r="4"
				/>

				{/* Shadow outside the view cone, a light inside it. */}
				<path d={SHADOW} fill="var(--cs2d-fog)" fillRule="evenodd" />
				<path d={VIEW} fill="var(--cs2d-cone)" />
				<path
					d={`M${PLAYER[0]} ${PLAYER[1] - 36}L${AIM[0]} ${AIM[1]}`}
					stroke="var(--cs2d-tracer)"
					strokeDasharray="14 10"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<Player x={PLAYER[0]} y={PLAYER[1]} />

				{/* Up front: the corner of a low wall and a dropped crate. */}
				<Block colours={WALL} h={0.6} x0={-8} x1={-3.6} z0={2.6} z1={3} />
				<Block
					colours={CRATE}
					h={0.5}
					mark="var(--cs2d-crate-mark)"
					x0={3.2}
					x1={3.8}
					z0={2.6}
					z1={3.2}
				/>
			</svg>
		</>
	);
}
