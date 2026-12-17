/**
 * The four team bases of the Team Fortress 2 Classified scene, side by side
 * along the canyon floor: a red barn with its silo, a blu office block under a
 * folded roof, a green lair dug into a rock under a radar dish and a yellow
 * depot with a sawtooth roof and a water tower. Then the four-way domination
 * point between them and the escort's long finned car. Colours are
 * `--tf2c-*` variables.
 */

/** A row of windows, each 16 wide and 18 tall, as one path. */
function windowRow(x: number, y: number, count: number, gap: number) {
	return Array.from(
		{ length: count },
		(_, index) => `M${x + index * gap} ${y}h16v18h-16z`
	).join("");
}

const OFFICE_WINDOWS = windowRow(436, 268, 7, 26) + windowRow(436, 300, 7, 26);
const LAIR_LIGHTS = Array.from(
	{ length: 6 },
	(_, index) => `M${978 + index * 28} 307h12v5h-12z`
).join("");
const SAWTOOTH = `M1230 352V266${"l40-28v28".repeat(6)}V352z`;
const SKYLIGHTS = Array.from(
	{ length: 6 },
	(_, index) => `M${1264 + index * 40} 246h6v20h-6z`
).join("");
const HAZARD = Array.from(
	{ length: 8 },
	(_, index) => `M${1310 + index * 10} 290l6-8h5l-6 8z`
).join("");

/** The four quarters of the point's plate, one per team. */
const QUARTERS: [string, string][] = [
	["M0 0H84A84 18 0 0 1 0 18z", "red"],
	["M0 0V18A84 18 0 0 1-84 0z", "blu"],
	["M0 0H-84A84 18 0 0 1 0-18z", "grn"],
	["M0 0V-18A84 18 0 0 1 84 0z", "ylw"],
];

export function RedBarn() {
	return (
		<g>
			{/* The silo behind, banded in red. */}
			<path d="M312 352V214a24 24 0 0 1 48 0v138z" fill="var(--tf2c-metal)" />
			<path
				d="M312 236h48M312 290h48M312 324h48"
				stroke="var(--tf2c-metal-dark)"
				strokeWidth="2"
			/>
			<path d="M312 252h48v14h-48z" fill="var(--tf2c-red)" />

			{/* The barn under its gambrel roof, a braced door and a loft. */}
			<path
				d="M110 352V262l30-36 70-22 70 22 30 36v90z"
				fill="var(--tf2c-red)"
			/>
			<path
				d="M100 266l38-46 72-24 72 24 38 46h-12l-30-38-68-22-68 22-30 38z"
				fill="var(--tf2c-roof)"
			/>
			<path d="M110 300h200" stroke="var(--tf2c-trim)" strokeWidth="4" />
			<path d="M178 352v-66h64v66z" fill="var(--tf2c-red-dark)" />
			<path
				d="M178 286h64v66h-64zM178 286l64 66M242 286l-64 66"
				fill="none"
				stroke="var(--tf2c-trim)"
				strokeWidth="4"
			/>
			<path
				d="M196 230h28v26h-28zM128 316h28v22h-28zM264 316h28v22h-28z"
				fill="var(--tf2c-window)"
			/>
		</g>
	);
}

export function BluOffice() {
	return (
		<g>
			<path d="M420 352V246h200v106z" fill="var(--tf2c-blu)" />
			<path d={OFFICE_WINDOWS} fill="var(--tf2c-window)" />

			{/* The ground floor set back under the block, on posts. */}
			<path d="M420 330h200v22H420z" fill="var(--tf2c-blu-dark)" />
			<path
				d="M428 330v22M484 330v22M556 330v22M612 330v22"
				stroke="var(--tf2c-trim)"
				strokeWidth="5"
			/>
			<path d="M500 352v-18h40v18z" fill="var(--tf2c-window)" />

			{/* A folded roof and a mast on it. */}
			<path
				d="M406 232l114 18 114-18v14l-114 18-114-18z"
				fill="var(--tf2c-roof)"
			/>
			<path
				d="M592 238v-54M580 196h24M584 208h16"
				stroke="var(--tf2c-metal-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

export function GreenLair() {
	return (
		<g>
			{/* The rock it is dug into. */}
			<path d="M920 352l24-62 44-26h118l46 30 28 58z" fill="var(--tf2c-rock)" />
			<path
				d="M1106 264l46 30 28 58h-60l-10-50z"
				fill="var(--tf2c-rock-dark)"
			/>

			{/* A radar dish on a mast, its lamp blinking. */}
			<path d="M1138 296v-82h6v82z" fill="var(--tf2c-metal-dark)" />
			<path d="M1110 186q14 40 64 30z" fill="var(--tf2c-metal)" />
			<path
				d="M1141 214l-16-26"
				stroke="var(--tf2c-metal-dark)"
				strokeWidth="3"
			/>
			<circle
				className="game-pulse"
				cx="1141"
				cy="208"
				fill="var(--tf2c-beacon)"
				r="4"
			/>

			{/* A dome with a round window over a band of lights. */}
			<path d="M972 300a78 56 0 0 1 156 0z" fill="var(--tf2c-grn)" />
			<path d="M960 300h180v18H960z" fill="var(--tf2c-grn-dark)" />
			<path d={LAIR_LIGHTS} fill="var(--tf2c-window)" />
			<circle cx="1050" cy="272" fill="var(--tf2c-window)" r="16" />
			<circle
				cx="1050"
				cy="272"
				fill="none"
				r="20"
				stroke="var(--tf2c-trim)"
				strokeWidth="4"
			/>

			{/* A blast door in the rock. */}
			<path
				d="M1030 352v-28a20 20 0 0 1 40 0v28z"
				fill="var(--tf2c-metal-dark)"
			/>
			<path d="M1050 304v48" stroke="var(--tf2c-grn)" strokeWidth="3" />
		</g>
	);
}

export function YellowDepot() {
	return (
		<g>
			{/* The water tower behind. */}
			<path
				d="M1488 352l8-70h4l-8 70zM1536 352l-8-70h-4l8 70z"
				fill="var(--tf2c-metal-dark)"
			/>
			<path
				d="M1494 330l36-30M1494 300l36 30"
				stroke="var(--tf2c-metal-dark)"
				strokeWidth="2"
			/>
			<path d="M1484 284v-40q0-8 8-8h40q8 0 8 8v40z" fill="var(--tf2c-ylw)" />
			<path d="M1480 238l32-20 32 20z" fill="var(--tf2c-roof)" />
			<path d="M1484 262h56" stroke="var(--tf2c-ylw-dark)" strokeWidth="4" />

			{/* The shed, its skylights, a roller door and hazard stripes. */}
			<path d={SAWTOOTH} fill="var(--tf2c-ylw)" />
			<path d={SKYLIGHTS} fill="var(--tf2c-window)" />
			<path d="M1310 352v-62h80v62z" fill="var(--tf2c-ylw-dark)" />
			<path
				d="M1310 302h80M1310 314h80M1310 326h80M1310 338h80"
				opacity="0.6"
				stroke="var(--tf2c-trim)"
				strokeWidth="2"
			/>
			<path d="M1310 282h80v8h-80z" fill="var(--tf2c-ylw)" />
			<path d={HAZARD} fill="var(--tf2c-front)" />
			<path
				d="M1246 300h22v16h-22zM1414 300h22v16h-22zM1442 300h22v16h-22z"
				fill="var(--tf2c-window)"
			/>
		</g>
	);
}

/** The domination point: a plate in four team colours under a beacon. */
export function DominationPoint({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse cy="10" fill="var(--tf2c-concrete-dark)" rx="104" ry="26" />
			<ellipse cy="2" fill="var(--tf2c-concrete)" rx="100" ry="22" />
			{QUARTERS.map(([d, team]) => (
				<path d={d} fill={`var(--tf2c-${team})`} key={team} />
			))}
			<ellipse fill="var(--tf2c-concrete)" rx="30" ry="7" />
			<path d="M-4 0v-96h8V0z" fill="var(--tf2c-metal-dark)" />
			<ellipse
				className="game-pulse"
				cy="-58"
				fill="none"
				rx="58"
				ry="12"
				stroke="var(--tf2c-holo)"
				strokeDasharray="10 8"
				strokeWidth="3"
			/>
			<circle cy="-104" fill="var(--tf2c-beacon-halo)" r="26" />
			<circle
				className="game-pulse"
				cy="-104"
				fill="var(--tf2c-beacon)"
				r="10"
			/>
		</g>
	);
}

/** The escort's long car with tail fins, facing left, its lamps lit at night. */
export function EscortCar({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-100-30L-250-12V0z" fill="var(--tf2c-beam)" />
			<path d="M70-40l28-14 4 14z" fill="var(--tf2c-car)" />
			<path d="M-46-40l20-22h78l20 22z" fill="var(--tf2c-car)" />
			<path
				d="M-38-42l15-16h28v16zM12-58h36l14 16H12z"
				fill="var(--tf2c-glass)"
			/>
			<path d="M-100-12v-20l8-8h184l8 8v20z" fill="var(--tf2c-car)" />
			<path d="M-96-26h192" stroke="var(--tf2c-chrome)" strokeWidth="3" />
			<path d="M-106-16h10v-6h-10zM96-16h10v-6H96z" fill="var(--tf2c-chrome)" />
			<path d="M-100-34h8v-6h-8z" fill="var(--tf2c-headlight)" />
			<circle cx="-62" cy="-12" fill="var(--tf2c-tyre)" r="13" />
			<circle cx="62" cy="-12" fill="var(--tf2c-tyre)" r="13" />
			<circle cx="-62" cy="-12" fill="var(--tf2c-chrome)" r="5" />
			<circle cx="62" cy="-12" fill="var(--tf2c-chrome)" r="5" />
		</g>
	);
}
