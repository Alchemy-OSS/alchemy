/**
 * Parts of the Project CARS scene, drawn in one-point perspective down the
 * start straight. `pt` turns a spot on the circuit into screen space: `x`
 * runs across the track (0 is its centre line), `s` is how near the spot is
 * (1 at the bottom edge, 0 at the horizon) and `h` is its height. Colours are
 * `--project-cars-*` variables.
 */

export const v = (name: string) => `var(--project-cars-${name})`;

const VX = 800;
const VY = 288;
const DROP = 152;

function pt(x: number, s: number, h = 0) {
	return `${Math.round(VX + x * s)} ${Math.round(VY + (DROP - h) * s)}`;
}

/** A closed polygon through points given as [x, s, h]. */
export function face(points: [number, number, number][]) {
	return `M${points.map(([x, s, h]) => pt(x, s, h)).join("L")}z`;
}

/** A flat strip on the ground from x1 to x2, between nearness s1 and s2. */
export function strip(x1: number, x2: number, s1: number, s2: number) {
	return face([
		[x1, s1, 0],
		[x2, s1, 0],
		[x2, s2, 0],
		[x1, s2, 0],
	]);
}

/** A wall standing at x, from nearness s1 to s2, between heights h1 and h2. */
export function wall(
	x: number,
	s1: number,
	s2: number,
	h1: number,
	h2: number
) {
	return face([
		[x, s1, h1],
		[x, s2, h1],
		[x, s2, h2],
		[x, s1, h2],
	]);
}

/** Nearness steps that look evenly spaced down the straight. */
export const STEPS = Array.from(
	{ length: 16 },
	(_, index) => 1.5 * 0.82 ** index
);

/** Red and white kerb blocks along both edges of the track, near the front. */
const kerbs = (white: boolean) =>
	STEPS.slice(0, 9)
		.filter((_, index) => index % 2 === (white ? 0 : 1))
		.map((s) => {
			const next = s * 0.82;
			return strip(-560, -500, s, next) + strip(500, 560, s, next);
		})
		.join("");
export const KERB_RED = kerbs(false);
export const KERB_WHITE = kerbs(true);

/** The chequered start line, two rows of squares across the track. */
export const CHEQUER = Array.from({ length: 20 }, (_, index) => {
	const x = -500 + index * 50;
	const row = index % 2 === 0 ? 0 : 1;
	const s1 = 0.26 - row * 0.008;
	return strip(x, x + 50, s1, s1 - 0.008);
}).join("");

/** Staggered white grid boxes, left and right. */
export const GRID = [
	strip(-430, -90, 0.72, 0.705),
	strip(90, 430, 0.58, 0.568),
	strip(-430, -90, 0.44, 0.432),
	strip(90, 430, 0.36, 0.354),
	strip(-430, -90, 0.3, 0.296),
].join("");

/** Spectators as small blocks along the tiers, in two shirt colours. */
const ROWS = Array.from({ length: 30 }, (_, index) => 1.5 * 0.9 ** index);
export const crowd = (odd: boolean) =>
	Array.from({ length: 8 }, (_, row) =>
		ROWS.filter((_s, index) => (index + row) % 2 === (odd ? 1 : 0))
			.map((s) => {
				const x = 676 + row * 55;
				const h = 68 + row * 40;
				return face([
					[x, s, h],
					[x + 26, s, h],
					[x + 26, s * 0.96, h + 26],
					[x, s * 0.96, h + 26],
				]);
			})
			.join("")
	).join("");

/** One car on the grid seen from behind, `s` nearness and `x` across. */
export function Car({
	livery,
	s,
	x,
}: {
	livery: string;
	s: number;
	x: number;
}) {
	return (
		<g
			transform={`translate(${Math.round(VX + x * s)} ${Math.round(VY + DROP * s)}) scale(${s})`}
		>
			<ellipse cx="0" cy="-2" fill={v("tail-glow")} rx="190" ry="16" />
			<path
				d="M-170 0v-64q0-8 8-8h40q8 0 8 8v64zM114 0v-64q0-8 8-8h40q8 0 8 8v64z"
				fill={v("tyre")}
			/>
			<path
				d="M-124-18v-56q0-10 10-14l36-12q16-44 78-44t78 44l36 12q10 4 10 14v56z"
				fill={livery}
			/>
			<path d="M-14-136h28v118h-28z" fill={v("stripe")} />
			<path d="M-56-110q10-26 56-26t56 26z" fill={v("glass")} />
			<path
				d="M-110-18h220v-22h-220zM-150-100h10v-62h-10zM140-100h10v-62h-10zM-150-150h300v-14h-300zM-40-112h8v-40h-8zM32-112h8v-40h-8z"
				fill={v("carbon")}
			/>
			<ellipse cx="-95" cy="-76" fill={v("tail-glow")} rx="48" ry="18" />
			<ellipse cx="95" cy="-76" fill={v("tail-glow")} rx="48" ry="18" />
			<path
				d="M-118-70h46v-12h-46zM72-70h46v-12h-46zM-8-52h16v-10h-16z"
				fill={v("tail")}
			/>
		</g>
	);
}

/** The start gantry over the line, with its five pairs of red lights. */
export function Gantry() {
	const pods = [-2, -1, 0, 1, 2].map((index) => 800 + index * 34);
	return (
		<g>
			<path
				d={`${wall(-620, 0.26, 0.25, 0, 520)}${wall(620, 0.26, 0.25, 0, 520)}`}
				fill={v("steel-dark")}
			/>
			<path
				d={face([
					[-640, 0.255, 470],
					[640, 0.255, 470],
					[640, 0.255, 524],
					[-640, 0.255, 524],
				])}
				fill={v("steel")}
			/>
			{pods.map((x) => (
				<g key={x}>
					<path d={`M${x - 13} 158h26v36h-26z`} fill={v("carbon")} />
					<circle
						className="game-pulse"
						cx={x}
						cy="168"
						fill={v("start-glow")}
						r="12"
					/>
					<circle cx={x} cy="168" fill={v("start")} r="6" />
					<circle cx={x} cy="184" fill={v("start")} r="6" />
				</g>
			))}
		</g>
	);
}

/** The arched footbridge over the track further down the straight. */
export function Bridge() {
	return (
		<g>
			<path
				d="M690 304a110 66 0 0 1 220 0h-18a92 54 0 0 0-184 0z"
				fill={v("bridge")}
			/>
			<path d="M680 230h240v12h-240z" fill={v("bridge-deck")} />
			<path d="M696 233h208v6h-208z" fill={v("banner")} />
		</g>
	);
}

/** A Ferris wheel on the hill beyond the pit building. */
export function Wheel() {
	const spokes = Array.from({ length: 8 }, (_, index) => {
		const angle = (index * Math.PI) / 4;
		const dx = Math.round(Math.cos(angle) * 44);
		const dy = Math.round(Math.sin(angle) * 44);
		return `M470 240l${dx} ${dy}`;
	}).join("");
	return (
		<g fill="none" stroke={v("wheel")}>
			<circle cx="470" cy="240" r="44" strokeWidth="4" />
			<path d={spokes} strokeWidth="2" />
			<path d="M470 240l-18 50M470 240l18 50" strokeWidth="4" />
		</g>
	);
}
