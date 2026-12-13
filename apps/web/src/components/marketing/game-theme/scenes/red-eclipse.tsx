/**
 * The backdrop of the Red Eclipse page: an original flat illustration of a
 * free-running course laid over the roofs of an angular city, under a ringed
 * red eclipse. Ramps, raised blocks, wall-run panels and gaps make a line
 * across the middle; air units, rails and warning masts sit on the roofs
 * around it. Colours are CSS variables (`--re-*` in themes/red-eclipse.css):
 * a pale eclipse day, and a black night burning red.
 */

import {
	AirUnit,
	Beacon,
	Eclipse,
	Tower,
	WallPanel,
} from "./red-eclipse-parts";

const STARS = Array.from({ length: 44 }, (_, index) => {
	const x = (index * 223 + 41) % 1600;
	const y = 10 + ((index * 61) % 200);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const TOWERS = [
	{ h: 96, slope: 24, w: 70, x: 20 },
	{ h: 120, slope: -20, w: 60, x: 110 },
	{ h: 84, slope: 18, w: 90, x: 200 },
	{ h: 112, slope: 30, w: 64, x: 320 },
	{ h: 104, slope: -22, w: 70, x: 430 },
	{ h: 170, slope: 34, w: 64, x: 1060 },
	{ h: 210, slope: -30, w: 72, x: 1150 },
	{ h: 150, slope: 26, w: 90, x: 1250 },
	{ h: 230, slope: 40, w: 66, x: 1370 },
	{ h: 180, slope: -24, w: 80, x: 1460 },
];

/** Chevrons painted up a ramp. */
const CHEVRONS =
	"M548 322l18-10 6 8-18 10zM584 302l18-10 6 8-18 10zM620 282l18-10 6 8-18 10z";

/** Rails along the roof edges: posts and a top bar. */
function rail(from: number, to: number, y: number): string {
	const posts = Array.from(
		{ length: Math.floor((to - from) / 30) + 1 },
		(_, index) => `M${from + index * 30} ${y}v-22`
	).join("");
	return `${posts}M${from} ${y - 22}H${to}M${from} ${y - 11}H${to}`;
}

export function RedEclipseScene() {
	return (
		<>
			{/* Stars and thin high streaks, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--re-star)" />
				<g fill="var(--re-streak)">
					<path d="M1010 60l420-18v6l-420 18zM1120 104l360-14v5l-360 14zM960 170l300-12v5l-300 12z" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<Eclipse x={810} y={150} />

				{/* The far city of angular towers. */}
				{TOWERS.map((tower) => (
					<Tower key={tower.x} {...tower} />
				))}
				<Beacon h={30} x={1406} y={90} />
				<Beacon h={24} x={1186} y={110} />

				{/* Mid roofs, sloped and stepped. */}
				<path
					d="M40 340V284l120-14 40 10h180v60zM1220 340V266l70-16h200l70 20v70z"
					fill="var(--re-mid)"
				/>
				<path
					d="M40 284l120-14 40 10h180v8H200l-40-10-120 14zM1220 266l70-16h200l70 20v8l-70-20h-200l-70 16z"
					fill="var(--re-mid-light)"
				/>
				<path
					d="M70 310h60v8H70zM160 300h60v8h-60zM260 312h60v8h-60zM1260 290h60v8h-60zM1360 280h60v8h-60zM1460 296h60v8h-60z"
					fill="var(--re-far-window)"
				/>

				{/* The course: ramp, raised block, wall panel, gap and drop. */}
				<path d="M500 340l140-74h236v74z" fill="var(--re-block)" />
				<path
					d="M640 266h236v10H640l-140 74v-6z"
					fill="var(--re-block-light)"
				/>
				<path d="M500 340l140-74v74z" fill="var(--re-ramp)" />
				<path d={CHEVRONS} fill="var(--re-stripe)" />
				<path d="M700 290h130v30H700z" fill="var(--re-block-dark)" />
				<path
					d="M712 298h46v14h-46zM772 298h46v14h-46z"
					fill="var(--re-far-window)"
				/>
				<WallPanel base={266} h={150} x={820} />
				<path d="M948 340V300l20-20h196l40 60z" fill="var(--re-block)" />
				<path
					d="M968 280h196l40 60h-12l-34-50H968l-20 20v-10z"
					fill="var(--re-block-light)"
				/>
				<path d="M1164 280l40 60h-40z" fill="var(--re-ramp)" />
				<path
					d="M990 312h40v6h-40zM1050 312h40v6h-40zM1110 312h40v6h-40z"
					fill="var(--re-stripe)"
				/>
				<Beacon h={44} x={986} y={280} />

				{/* The main roof and its gear. */}
				<path d="M0 340h1600v100H0z" fill="var(--re-deck)" />
				<path d="M0 340h1600v6H0z" fill="var(--re-deck-light)" />
				<path
					d="M60 372h160M300 386h200M620 370h220M980 384h180M1280 372h220"
					stroke="var(--re-deck-line)"
					strokeWidth="4"
				/>
				<AirUnit x={360} y={340} />
				<AirUnit x={1250} y={340} />
				<path
					d={`${rail(40, 300, 340)}${rail(1320, 1580, 340)}`}
					fill="none"
					stroke="var(--re-rail)"
					strokeWidth="3"
				/>

				{/* Up front: an angled parapet with a red light strip. */}
				<g fill="var(--re-front)">
					<path d="M0 440v-36h560l20-16h440l20 16h560v36z" />
					<path d="M0 404v-12l40-8h120l12 20zM1440 404l12-20h108l40 8v12z" />
				</g>
				<path
					className="game-pulse"
					d="M600 396h400v5H600z"
					fill="var(--re-front-strip)"
				/>
			</svg>
		</>
	);
}
