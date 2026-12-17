/**
 * The backdrop of the DDNet page: an original flat illustration of a tile
 * level in a hilly sky. A grass-capped ledge on the left ends at a pool of
 * freeze with a pillar of unhookable metal standing in it, a hook bites into
 * a floating block above and its chain swings across the gap, speed-up tiles
 * lead to the jump, and on the high ground to the right a heart and a shield
 * float before the checkered finish line. Colours are CSS variables
 * (`--ddnet-*` in themes/ddnet.css): a bright blue day, and a starry night
 * with the freeze glowing.
 */

import {
	Finish,
	Freeze,
	Ground,
	Hook,
	Metal,
	Pickups,
	SpeedUp,
} from "./ddnet-parts";

const STARS = Array.from({ length: 44 }, (_, index) => {
	const x = (index * 229 + 17) % 1600;
	const y = 10 + ((index * 71) % 200);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

/** A puffy cloud of three rounded lumps on a flat base. */
function cloud(x: number, y: number, s: number): string {
	return `M${x} ${y}a${14 * s} ${14 * s} 0 0 1 ${20 * s} ${-16 * s}a${20 * s} ${20 * s} 0 0 1 ${38 * s} ${-6 * s}a${16 * s} ${16 * s} 0 0 1 ${26 * s} ${22 * s}z`;
}

const CLOUDS = [
	cloud(900, 96, 1.4),
	cloud(1240, 150, 1),
	cloud(1420, 70, 1.2),
].join("");

/** Floating background islands of tiles, dimmed by distance. */
const BACK =
	"M1060 150h160v40h-40v20h-80v-20h-40zM1400 118h120v30h-30v16h-60v-16h-30zM600 214h100v26h-24v14h-52v-14h-24z";

export function DdnetScene() {
	return (
		<>
			{/* Stars, the sun or moon and puffy clouds, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--ddnet-star)" />
				<circle cx="1330" cy="96" fill="var(--ddnet-sun-halo)" r="60" />
				<circle cx="1330" cy="96" fill="var(--ddnet-sun)" r="30" />
				<path d={CLOUDS} fill="var(--ddnet-cloud)" />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Two ranges of soft hills and the dim islands of the back layer. */}
				<path
					d="M0 300C120 270 200 282 300 290S520 232 640 250 860 182 1000 210 1240 150 1380 190 1540 200 1600 210V440H0z"
					fill="var(--ddnet-far)"
				/>
				<path d={BACK} fill="var(--ddnet-back)" />
				<path
					d="M0 336C160 304 260 322 380 312S600 272 760 292 1000 252 1160 272 1420 242 1600 262V440H0z"
					fill="var(--ddnet-hill)"
				/>

				{/* The floating block the hook bites into. */}
				<Ground bottom={176} top={124} x0={680} x1={960} />
				<path d="M680 176h280l-30 18H710z" fill="var(--ddnet-dirt-dark)" />

				{/* Left ledge, speed-up tiles and the swing across the gap. */}
				<Ground top={320} x0={0} x1={560} />
				<SpeedUp n={4} x={360} y={280} />
				<Hook x0={548} x1={712} y0={302} y1={186} />

				{/* The freeze pool and the unhookable pillar standing in it. */}
				<path d="M560 400h440v40H560z" fill="var(--ddnet-dirt-dark)" />
				<Metal h={160} w={80} x={760} y={280} />
				<Freeze x0={560} x1={1000} y={350} />

				{/* High ground on the right: pickups and the finish line. */}
				<Ground top={280} x0={1000} x1={1600} />
				<Ground top={240} x0={1340} x1={1600} />
				<Pickups x={1074} y={232} />
				<Finish rows={6} x={1222} y={160} />

				{/* Up front: dark tiles of the front layer with grass tufts. */}
				<path
					d="M0 440v-40h120v-20h60v60zM1460 440v-50h80v-30h60v80z"
					fill="var(--ddnet-front)"
				/>
				<path
					d="M10 400l6-14 6 14 6-10 6 10zM130 380l6-12 6 12 6-8 6 8zM1470 390l6-14 6 14 6-10 6 10zM1556 360l6-12 6 12 6-8 6 8z"
					fill="var(--ddnet-front-grass)"
				/>
			</svg>
		</>
	);
}
