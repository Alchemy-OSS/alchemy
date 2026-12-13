/**
 * Pieces of the Veloren scene (scenes/veloren.tsx). Everything is built from
 * square-ish voxel steps: skylines from height lists, canopies and clouds
 * from circles snapped to a block grid.
 */

export const v = (name: string) => `var(--veloren-${name})`;

/** A stepped skyline: columns `w` wide from `x0`, each rising to its top. */
export function steps(x0: number, w: number, base: number, tops: number[]) {
	const body = tops
		.map((top, index) => `V${top}H${x0 + (index + 1) * w}`)
		.join("");
	return `M${x0} ${base}${body}V${base}z`;
}

/** An ellipse snapped to rows of `cell`-sized blocks. */
export function blob(
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	cell: number
) {
	const rows: string[] = [];
	for (let y = -ry; y < ry; y += cell) {
		const mid = y + cell / 2;
		const span = rx * Math.sqrt(Math.max(0, 1 - (mid / ry) ** 2));
		const half = Math.round(span / cell) * cell;
		if (half > 0) {
			rows.push(`M${cx - half} ${cy + y}h${half * 2}v${cell}h${-half * 2}z`);
		}
	}
	return rows.join("");
}

/** A giant round-canopy tree in three tones of leaf. */
export function Tree({
	base,
	cy,
	rx,
	ry,
	x,
}: {
	base: number;
	cy: number;
	rx: number;
	ry: number;
	x: number;
}) {
	return (
		<g>
			<path
				d={`M${x - 14} ${base}V${cy}h28V${base}zM${x - 28} ${base}v-10h14v-8h28v8h14v10z`}
				fill={v("trunk")}
			/>
			<path d={blob(x + 12, cy + 12, rx, ry, 12)} fill={v("canopy-shade")} />
			<path d={blob(x, cy, rx, ry, 12)} fill={v("canopy")} />
			<path
				d={blob(x - rx / 3, cy - ry / 3, rx / 2, ry / 2, 12)}
				fill={v("canopy-light")}
			/>
		</g>
	);
}

const CRENELS = [748, 770, 792, 814, 836]
	.map((x) => `M${x} 168v-12h14v12z`)
	.join("");
const BLOCKS = [
	[772, 200],
	[796, 230],
	[770, 252],
	[804, 278],
	[778, 296],
	[756, 326],
	[812, 340],
	[760, 356],
]
	.map(([x, y]) => `M${x} ${y}h18v6h-18z`)
	.join("");

/** The stone airship dock at the heart of the town, flag flying. */
export function Tower() {
	return (
		<g>
			<path
				d="M736 372v-16h128v16zM748 356v-44h104v44zM764 312V186h72v126zM748 186v-18h104v18z"
				fill={v("stone")}
			/>
			<path d={CRENELS} fill={v("stone")} />
			<path
				d="M820 312V186h16v126zM832 356v-44h20v44zM840 186v-18h12v18zM848 372v-16h16v16z"
				fill={v("stone-shade")}
			/>
			<path d={BLOCKS} fill={v("stone-shade")} />
			<path
				d="M852 176v-8h60v8zM852 202v-8h8l40-18h8v6l-48 20z"
				fill={v("timber")}
			/>
			<path
				d="M786 372v-30h4v-6h4v-4h12v4h4v6h4v30z"
				fill={v("stone-dark")}
			/>
			<path
				d="M792 214h16v28h-16zM792 262h16v24h-16z"
				fill={v("window")}
			/>
			<path d="M798 156v-44h4v44z" fill={v("timber")} />
			<path d="M802 114h32l-8 9 8 9h-32z" fill={v("banner")} />
		</g>
	);
}

const RIBS = [950, 1010, 1070].map((x) => `M${x - 2} 78h4v64h-4z`).join("");

/** The airship moored to the dock: a patched envelope over a wooden hull. */
export function Airship() {
	return (
		<g>
			<path
				d="M960 144l-14 30M1060 144l14 30M1010 146v28M912 172l26 6"
				fill="none"
				stroke={v("rope")}
				strokeWidth="2"
			/>
			<path d={blob(1018, 118, 124, 36, 12)} fill={v("envelope-shade")} />
			<path d={blob(1010, 110, 124, 36, 12)} fill={v("envelope")} />
			<path d={RIBS} fill={v("envelope-shade")} />
			<path
				d="M1126 98h22v-14h14v52h-14v-14h-22z"
				fill={v("envelope-shade")}
			/>
			<path d="M936 172h160v12h-12v12h-136v-12h-12z" fill={v("hull")} />
			<path d="M948 184h136v4h-136z" fill={v("hull-shade")} />
			<path
				d="M936 172v-8h4v8zM970 172v-8h4v8zM1004 172v-8h4v8zM1038 172v-8h4v8zM1072 172v-8h4v8zM936 166h160v-2h-160z"
				fill={v("hull-shade")}
			/>
			<path d="M1096 180h10v4h-10zM1106 168h4v28h-4z" fill={v("propeller")} />
		</g>
	);
}

/** A voxel cottage: timbered walls under a steep stepped roof. */
export function Cottage({ w, x }: { w: number; x: number }) {
	const base = 372;
	const top = base - 48;
	const rows = Math.floor((w + 16) / 16);
	const roof = Array.from({ length: rows }, (_, index) => {
		const left = x - 8 + index * 8;
		const width = w + 16 - index * 16;
		return `M${left} ${top - (index + 1) * 12}h${width}v12h${-width}z`;
	}).join("");
	const eaves = Array.from({ length: rows }, (_, index) => {
		const left = x - 8 + index * 8;
		const width = w + 16 - index * 16;
		return `M${left} ${top - index * 12 - 4}h${width}v4h${-width}z`;
	}).join("");
	return (
		<g>
			<path d={`M${x + w - 30} ${top - 30}v-48h14v48z`} fill={v("stone")} />
			<path d={`M${x} ${base}v-48h${w}v48z`} fill={v("wall")} />
			<path
				d={`M${x} ${top}h${w}v6h${-w}zM${x} ${base}v-48h6v48zM${x + w - 6} ${base}v-48h6v48zM${x + w / 2 - 3} ${base}v-48h6v48z`}
				fill={v("timber")}
			/>
			<path d={roof} fill={v("roof")} />
			<path d={eaves} fill={v("roof-shade")} />
			<path
				d={`M${x + 14} ${base - 34}h16v16h-16zM${x + w - 30} ${base - 34}h16v16h-16z`}
				fill={v("window")}
			/>
			<path
				d={`M${x + w / 2 - 22} ${base}v-26h16v26z`}
				fill={v("stone-dark")}
			/>
		</g>
	);
}

/** The campfire with log seats; its glow pulses. */
export function Campfire() {
	return (
		<g>
			<path
				className="game-pulse"
				d={blob(900, 372, 48, 48, 12)}
				fill={v("fire-glow")}
			/>
			<path
				d="M846 392v-8h22v8zM932 392v-8h22v8zM874 392l50-10v6l-50 10zM874 382l50 10v6l-50-10z"
				fill={v("timber")}
			/>
			<path
				d="M888 384v-12h6v-8h6v-12h6v12h6v8h4v12z"
				fill={v("fire")}
			/>
			<path d="M896 384v-10h6v-6h4v6h4v10z" fill={v("fire-core")} />
			<path d="M870 392h10v-6h-10zM920 392h10v-6h-10z" fill={v("stone")} />
		</g>
	);
}

/** A carved stone totem whose eyes glow cyan. */
export function Totem() {
	return (
		<g>
			<path d="M1168 388v-52h28v52zM1162 336v-10h40v10z" fill={v("totem")} />
			<path d="M1174 374h16v4h-16z" fill={v("stone-dark")} />
			<path d="M1172 346h6v8h-6zM1186 346h6v8h-6z" fill={v("totem-eye")} />
		</g>
	);
}
