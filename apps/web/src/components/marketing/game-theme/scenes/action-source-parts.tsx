/**
 * Pieces of the Action: Source scene: the burning block, the blank billboard,
 * the water towers and the helicopter with its searchlight. Colours are
 * `--as-*` variables.
 */

const FLAMES =
	"M884 224q8-30 22-40-2 18 10 26 4-28 24-44-4 26 12 34 10-30 28-38-6 22 6 30 14-20 30-22-8 16 4 30 10-14 22-12-10 14 2 36z";
const FLAMES_MID =
	"M900 224q6-18 16-24 0 12 8 16 6-20 20-28-2 18 10 22 8-18 20-22-4 14 4 20 10-12 18-12-6 12 4 28z";
const FIRE_WINDOWS = Array.from({ length: 15 }, (_, index) => {
	const x = 898 + (index % 5) * 32;
	const y = 240 + Math.floor(index / 5) * 40;
	return `M${x} ${y}h18v24h-18z`;
}).join("");
const EMBERS: [number, number][] = [
	[904, 150],
	[940, 128],
	[992, 142],
	[1030, 116],
	[1062, 160],
];

/** The block going up in flames, its glow thrown over the sky. */
export function Fire() {
	return (
		<g>
			<circle cx="970" cy="226" fill="var(--as-fire-glow)" r="190" />
			<g className="game-drift" fill="var(--as-smoke)">
				<circle cx="930" cy="140" r="30" />
				<circle cx="972" cy="112" r="40" />
				<circle cx="1022" cy="132" r="34" />
				<circle cx="1060" cy="94" r="26" />
				<circle cx="1004" cy="70" r="30" />
			</g>
			<path d={FLAMES} fill="var(--as-fire)" />
			<path d={FLAMES_MID} fill="var(--as-fire-mid)" />
			<g fill="var(--as-ember)">
				{EMBERS.map(([x, y]) => (
					<rect height="5" key={x} width="5" x={x} y={y} />
				))}
			</g>
		</g>
	);
}

/** The windows of the burning block, lit from inside by the fire. */
export function FireWindows() {
	return (
		<path className="game-pulse" d={FIRE_WINDOWS} fill="var(--as-fire-core)" />
	);
}

interface WaterTowerProps {
	/** Where the legs stand. */
	base: number;
	x: number;
}

/** A wooden water tank on steel legs, with its cone roof. */
export function WaterTower({ base, x }: WaterTowerProps) {
	return (
		<g>
			<path
				d={`M${x + 6} ${base}l6-52M${x + 66} ${base}l-6-52M${x + 12} ${base - 26}h48M${x + 14} ${base - 48}l44 22M${x + 58} ${base - 48}l-44 22`}
				stroke="var(--as-steel)"
				strokeWidth="4"
			/>
			<path
				d={`M${x + 4} ${base - 52}v-50h64v50z`}
				fill="var(--as-tank)"
			/>
			<path
				d={`M${x + 4} ${base - 64}h64M${x + 4} ${base - 88}h64`}
				stroke="var(--as-tank-band)"
				strokeWidth="3"
			/>
			<path
				d={`M${x + 50} ${base - 102}h18v50h-18z`}
				fill="var(--as-tank-dark)"
			/>
			<path
				d={`M${x} ${base - 100}l36-26 36 26z`}
				fill="var(--as-tank-dark)"
			/>
			<path d={`M${x + 34} ${base - 126}h4v-8h-4z`} fill="var(--as-steel)" />
		</g>
	);
}

/** A blank billboard on the roof, lamps on its catwalk. */
export function Billboard() {
	return (
		<g>
			<path
				d="M600 356v-66M800 356v-66M600 318l200-28M800 318l-200-28"
				stroke="var(--as-steel)"
				strokeWidth="6"
			/>
			<rect
				fill="var(--as-board-frame)"
				height="92"
				width="292"
				x="554"
				y="202"
			/>
			<rect fill="var(--as-board)" height="80" width="280" x="560" y="208" />
			<path d="M560 288V208h120l-60 80z" fill="var(--as-board-light)" />
			<path d="M550 296h300v6H550z" fill="var(--as-steel)" />
			<path
				d="M556 296v-10M650 296v-10M750 296v-10M844 296v-10"
				stroke="var(--as-steel)"
				strokeWidth="3"
			/>
			<g fill="var(--as-lamp-halo)">
				<ellipse cx="620" cy="262" rx="48" ry="36" />
				<ellipse cx="780" cy="262" rx="48" ry="36" />
			</g>
			<g fill="var(--as-lamp)">
				<rect height="6" width="16" x="612" y="290" />
				<rect height="6" width="16" x="772" y="290" />
			</g>
		</g>
	);
}

const HELI =
	"M-30 6q-6-24 24-26h22q24 2 30 22l-2 8h-66zM40-2h66l6-14h6l-2 22H40z";

/** The helicopter, its searchlight pool circling over the roof. */
export function Helicopter() {
	return (
		<g>
			<path d="M1120 116L870 394h260z" fill="var(--as-beam)" />
			<g transform="translate(1000 394) scale(1 0.22)">
				<g className="game-sweep">
					<circle cx="110" cy="0" fill="var(--as-spot)" r="54" />
				</g>
			</g>
			<g transform="translate(1130 100)">
				<path d={HELI} fill="var(--as-heli)" />
				<path d="M-6-14h22l12 14H-10z" fill="var(--as-heli-glass)" />
				<path d="M-54-30h124v4H-54zM6-26h4v6h-4z" fill="var(--as-heli)" />
				<path
					d="M-26 20h58M-20 10v10M24 10v10"
					stroke="var(--as-heli)"
					strokeWidth="3"
				/>
				<circle
					className="game-pulse"
					cx="118"
					cy="-16"
					fill="var(--as-beacon)"
					r="3"
				/>
			</g>
		</g>
	);
}
