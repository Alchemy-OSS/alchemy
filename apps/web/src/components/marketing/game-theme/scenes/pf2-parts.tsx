/**
 * Pieces of the Pre-Fortress 2 scene, in the gritty military look of the early
 * concept art: a smoking plant with a gantry crane, a radio mast, a ribbed
 * hangar, a concrete bunker behind sandbags, a timber watchtower with a
 * searchlight, a six-wheeled armoured car, and the old-school hand grenade and
 * caltrops scattered up front. Colours are `--pf2-*` variables.
 */

/** Two staggered rows of sandbags, `count` along the bottom row. */
export function sandbags(x: number, y: number, count: number) {
	const bag = (bx: number, by: number) =>
		`M${bx + 4} ${by}h16a4 5 0 0 1 0 10h-16a4 5 0 0 1 0-10z`;
	const bottom = Array.from({ length: count }, (_, index) =>
		bag(x + index * 24, y - 10)
	);
	const top = Array.from({ length: count - 1 }, (_, index) =>
		bag(x + 12 + index * 24, y - 20)
	);
	return [...bottom, ...top].join("");
}

/** A caltrop: four spikes round a hub, seen from the side. */
export function caltrop(x: number, y: number) {
	return `M${x} ${y - 9}l2 7 7 2-7 2-2 6-2-6-7-2 7-2z`;
}

const PLANT_WINDOWS = Array.from(
	{ length: 9 },
	(_, index) => `M${1062 + index * 22} 286h10v8h-10z`
).join("");

/** Bracing up the radio mast, as one zigzag. */
const MAST_BRACES = Array.from({ length: 6 }, (_, index) => {
	const y = 320 - index * 28;
	const half = (at: number) => Math.round(2 + ((at - 160) * 16) / 176);
	return `M${560 - half(y)} ${y}L${560 + half(y - 28)} ${y - 28}`;
}).join("");

const HANGAR_RIBS = "M118 352a122 100 0 0 1 244 0M140 352a100 80 0 0 1 200 0";
const RUST_STREAKS = "M132 300l6 34h4l-4-34zM336 290l4 40h4l-2-40z";

/** The plant on the far right: stacks, a long shed and a crane. */
export function Plant() {
	return (
		<g>
			<g fill="var(--pf2-plant-dark)">
				<path d="M960 336l5-170h16l5 170zM1010 336l4-140h14l4 140z" />
				<path d="M1250 336v-120h6v120zM1316 336v-120h6v120z" />
				<path d="M1236 216h104v-10h-104z" />
			</g>
			<path
				d="M960 196h26M1010 222h22"
				stroke="var(--pf2-rust)"
				strokeWidth="6"
			/>
			<path d="M1304 216v40" stroke="var(--pf2-plant-dark)" strokeWidth="2" />
			<path d="M1040 336v-62h40v-18h140v18h40v62z" fill="var(--pf2-plant)" />
			<path d={PLANT_WINDOWS} fill="var(--pf2-plant-light)" />
			<g className="game-drift" fill="var(--pf2-smoke)">
				<ellipse cx="984" cy="150" rx="26" ry="16" />
				<ellipse cx="1012" cy="128" rx="34" ry="20" />
				<ellipse cx="1050" cy="104" rx="42" ry="22" />
				<ellipse cx="1032" cy="182" rx="20" ry="12" />
			</g>
		</g>
	);
}

/** A lattice radio mast with a warning lamp at its top. */
export function Mast() {
	return (
		<g>
			<path
				d={`M542 336L558 160M578 336L562 160${MAST_BRACES}`}
				fill="none"
				stroke="var(--pf2-mast)"
				strokeWidth="3"
			/>
			<path d="M558 160v-24h4v24z" fill="var(--pf2-mast)" />
			<circle
				className="game-pulse"
				cx="560"
				cy="134"
				fill="var(--pf2-beacon)"
				r="5"
			/>
		</g>
	);
}

/** A ribbed half-round hangar, end on, its doors shut. */
export function Hangar() {
	return (
		<g>
			<path d="M100 352a140 118 0 0 1 280 0z" fill="var(--pf2-hangar)" />
			<path
				d={HANGAR_RIBS}
				fill="none"
				stroke="var(--pf2-hangar-dark)"
				strokeWidth="3"
			/>
			<path d={RUST_STREAKS} fill="var(--pf2-rust)" opacity="0.7" />
			<path d="M176 352v-74h128v74z" fill="var(--pf2-hangar-dark)" />
			<path
				d="M240 278v74M192 290h32M256 290h32"
				stroke="var(--pf2-hangar)"
				strokeWidth="3"
			/>
			<path d="M226 252h28v10h-28z" fill="var(--pf2-slit)" />
		</g>
	);
}

/** A squat concrete bunker with a firing slit and netting on its roof. */
export function Bunker() {
	return (
		<g>
			<path d="M660 352l24-56h172l24 56z" fill="var(--pf2-concrete)" />
			<path d="M820 296l36 0 24 56h-36z" fill="var(--pf2-concrete-dark)" />
			<path d="M674 298h192v-12H674z" fill="var(--pf2-concrete-light)" />
			<path d="M706 314h124v9H706z" fill="var(--pf2-slit)" />
			<path
				d="M684 288q28 14 56 0t56 0 60 2"
				fill="none"
				stroke="var(--pf2-net)"
				strokeWidth="4"
			/>
			<path d={sandbags(676, 352, 8)} fill="var(--pf2-sandbag)" />
		</g>
	);
}

/** A timber watchtower whose searchlight sweeps the sky at night. */
export function Watchtower({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 0)`}>
			<path
				className="game-pulse"
				d="M22 204L-220 96L-196 64z"
				fill="var(--pf2-beam)"
			/>
			<path
				d="M-32 352l12-120h6l-10 120zM36 352l-12-120h-6l10 120z"
				fill="var(--pf2-wood)"
			/>
			<path
				d="M-28 340l58-50M-26 290l58 50M-22 286h44"
				stroke="var(--pf2-wood)"
				strokeWidth="3"
			/>
			<path d="M-38 236v-40h76v40z" fill="var(--pf2-wood-light)" />
			<path d="M-30 208h60v12h-60z" fill="var(--pf2-slit)" />
			<path d="M-46 198l46-20 46 20z" fill="var(--pf2-roof)" />
			<path d="M14 200h14v10H14z" fill="var(--pf2-lamp)" />
		</g>
	);
}

/** A six-wheeled armoured car with a small turret, facing right. */
export function ArmouredCar({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-60-72v-16l10-8h50l10 8v16z" fill="var(--pf2-olive-dark)" />
			<path d="M10-90h74v6H10z" fill="var(--pf2-olive-dark)" />
			<path d="M-124-20v-30l16-22h154l34 22h40v30z" fill="var(--pf2-olive)" />
			<path d="M-124-36h244v16h-244z" fill="var(--pf2-olive-dark)" />
			<path
				d="M-114-66l8-6h40v10h-48zM40-62h22l10 6H40z"
				fill="var(--pf2-olive-light)"
			/>
			<path
				d="M-30-62l14-4 6 10-12 6zM92-46h16l-4 8h-10z"
				fill="var(--pf2-rust)"
			/>
			<path d="M64-60h18v5H64z" fill="var(--pf2-slit)" />
			<g fill="var(--pf2-tyre)">
				<circle cx="-84" cy="-17" r="17" />
				<circle cx="-36" cy="-17" r="17" />
				<circle cx="70" cy="-17" r="17" />
			</g>
			<g fill="var(--pf2-metal)">
				<circle cx="-84" cy="-17" r="6" />
				<circle cx="-36" cy="-17" r="6" />
				<circle cx="70" cy="-17" r="6" />
			</g>
		</g>
	);
}

/** A stick-less concussion grenade lying on its side, pin still in. */
export function Grenade({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--pf2-olive)"
				height="16"
				rx="6"
				width="34"
				x="-18"
				y="-16"
			/>
			<path
				d="M-4-16v16M6-16v16"
				stroke="var(--pf2-olive-dark)"
				strokeWidth="2"
			/>
			<path d="M16-14h6v12h-6z" fill="var(--pf2-metal)" />
			<path d="M22-12l16-8v4l-14 8z" fill="var(--pf2-metal)" />
			<circle
				cx="30"
				cy="-4"
				fill="none"
				r="5"
				stroke="var(--pf2-metal)"
				strokeWidth="2"
			/>
		</g>
	);
}
