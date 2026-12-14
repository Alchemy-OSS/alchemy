/**
 * Pieces of the Survive the Nights scene (scenes/survive-the-nights.tsx):
 * pines, the power station across the lake, the trailer and its yard.
 */

export const v = (name: string) => `var(--survive-the-nights-${name})`;

const PINE = [
	[0, 0],
	[0.3, 0.3],
	[0.16, 0.3],
	[0.42, 0.62],
	[0.26, 0.62],
	[0.5, 0.92],
	[0.06, 0.92],
	[0.06, 1],
];

/** A three-tier pine `h` tall standing on `base`. */
export function pine(x: number, base: number, h: number) {
	const w = h * 0.5;
	const at = (dx: number, dy: number) =>
		`${Math.round(x + dx * w)} ${Math.round(base - h + dy * h)}`;
	const right = PINE.map(([dx, dy]) => at(dx, dy));
	const left = PINE.slice(1)
		.reverse()
		.map(([dx, dy]) => at(-dx, dy));
	return `M${[...right, ...left].join("L")}z`;
}

/** Snow lying on the tiers of a pine drawn with `pine`. */
export function pineSnow(x: number, base: number, h: number) {
	const w = h * 0.5;
	const top = base - h;
	const cap = `M${x} ${top}l${w * 0.12} ${h * 0.12}h${-w * 0.24}z`;
	const ledges = [0.3, 0.62]
		.map((dy) => {
			const y = top + dy * h;
			return `M${x - w * 0.26} ${y + h * 0.05}Q${x} ${y - h * 0.03} ${x + w * 0.26} ${y + h * 0.05}l${-w * 0.04} ${h * 0.03}Q${x} ${y + h * 0.01} ${x - w * 0.22} ${y + h * 0.08}z`;
		})
		.join("");
	return cap + ledges;
}

/** A row of pines between `x0` and `x1` with varied heights. */
export function forest(
	x0: number,
	x1: number,
	gap: number,
	base: number,
	h: number,
	snowy: boolean
) {
	const count = Math.floor((x1 - x0) / gap);
	return Array.from({ length: count }, (_, index) => {
		const x = x0 + index * gap + ((index * 7) % 5) * 3;
		const tall = h * (0.7 + ((index * 5) % 4) * 0.1);
		return snowy ? pineSnow(x, base, tall) : pine(x, base, tall);
	}).join("");
}

/** A lattice pylon carrying the power lines. */
function pylon(x: number, base: number, h: number) {
	const top = base - h;
	return `M${x - 14} ${base}L${x - 3} ${top}M${x + 14} ${base}L${x + 3} ${top}M${x - 22} ${top + 10}h44M${x - 16} ${top + 26}h32M${x - 10} ${base - h * 0.55}L${x + 6} ${top + 26}M${x + 10} ${base - h * 0.55}L${x - 6} ${top + 26}M${x - 13} ${base - 4}L${x + 8} ${base - h * 0.55}M${x + 13} ${base - 4}L${x - 8} ${base - h * 0.55}`;
}

const STATION_WINDOWS = Array.from({ length: 10 }, (_, index) => {
	const x = 1160 + (index % 5) * 30;
	const y = 248 + Math.floor(index / 5) * 20;
	return `M${x} ${y}h14v8h-14z`;
}).join("");

/** The power station across the lake, its stacks lit red at night. */
export function PowerStation() {
	return (
		<g>
			<path
				d={`${pylon(1010, 304, 92)}${pylon(1470, 304, 96)}${pylon(1570, 306, 88)}`}
				fill="none"
				stroke={v("pylon")}
				strokeWidth="3"
			/>
			<path
				d="M988 222Q1060 246 1150 236M1032 222Q1090 240 1150 244M1380 236Q1420 244 1448 218M1492 218Q1530 236 1548 226M1592 226L1600 230"
				fill="none"
				stroke={v("wire")}
				strokeWidth="1.5"
			/>
			<path
				d="M1192 230l4-128h14l4 128zM1240 230l4-110h14l4 110z"
				fill={v("stack")}
			/>
			<path
				d="M1196 114h14v10h-14zM1244 132h14v10h-14z"
				fill={v("stack-band")}
			/>
			<path d="M1150 304v-70l20-14h120l20 14v70z" fill={v("station")} />
			<path
				d="M1310 304v-52h70v52zM1150 240h160v-6h-160z"
				fill={v("station-dark")}
			/>
			<path d={STATION_WINDOWS} fill={v("station-window")} />
			<g className="game-pulse" fill={v("warn")}>
				<circle cx="1203" cy="98" r="4" />
				<circle cx="1251" cy="116" r="4" />
				<circle cx="1470" cy="206" r="3" />
			</g>
		</g>
	);
}

/** The mobile home: a boarded window, a stove pipe and snow on the roof. */
export function Trailer() {
	return (
		<g>
			<path d="M626 284v-26h8v26z" fill={v("pipe")} />
			<circle cx="636" cy="242" fill={v("smoke")} r="9" />
			<circle cx="648" cy="222" fill={v("smoke")} r="12" />
			<circle cx="666" cy="198" fill={v("smoke")} r="15" />
			<path d="M590 356v-58q0-8 8-8h244q8 0 8 8v58z" fill={v("trailer-wall")} />
			<path d="M590 330h260v-8h-260z" fill={v("trailer-stripe")} />
			<path
				d="M586 294q0-12 14-12h240q14 0 14 12v2h-268z"
				fill={v("snow-near")}
			/>
			<path
				d="M606 304h44v22h-44zM712 304h44v22h-44zM788 304h44v22h-44z"
				fill={v("window")}
			/>
			<path
				d="M706 308h56v6h-56zM706 318h56v6h-56zM708 302l50 26-3 4-50-26z"
				fill={v("plank")}
			/>
			<path d="M664 356v-46h26v46z" fill={v("door")} />
			<path
				d="M598 362v-6h244v6zM850 348h24v4h-24z"
				fill={v("trailer-skirt")}
			/>
			<path d="M656 364h42v-8h-42z" fill={v("plank-dark")} />
		</g>
	);
}

const LOGS = [
	[452, 362],
	[466, 362],
	[480, 362],
	[494, 362],
	[508, 362],
	[459, 350],
	[473, 350],
	[487, 350],
	[501, 350],
	[466, 338],
	[480, 338],
	[494, 338],
];

/** The yard: floodlight pole, woodpile, generator and burning barrel. */
export function Yard() {
	return (
		<g>
			<path d="M552 228L462 372h196z" fill={v("light-cone")} />
			<path d="M538 372V214h6v158zM530 232h22v4h-22z" fill={v("pole")} />
			<path d="M544 212h24v14h-24z" fill={v("lamp")} />
			<path d="M444 372v-40h76v40z" fill={v("wood")} />
			<g fill={v("wood-end")}>
				{LOGS.map(([x, y]) => (
					<circle cx={x} cy={y} key={`${x}-${y}`} r="6" />
				))}
			</g>
			<path d="M440 334q40-14 84 0v-4q-42-12-84 0z" fill={v("snow-near")} />
			<path
				d="M874 350q-12 0-18-6"
				fill="none"
				stroke={v("cable")}
				strokeWidth="2"
			/>
			<path d="M874 372v-30h52v30z" fill={v("gen")} />
			<path d="M882 364v-14h20v14zM914 342v-10h6v10z" fill={v("gen-dark")} />
			<circle
				className="game-pulse"
				cx="962"
				cy="350"
				fill={v("fire-glow")}
				r="40"
			/>
			<path d="M946 384v-32h32v32z" fill={v("barrel")} />
			<path d="M946 362h32v-4h-32zM946 376h32v-4h-32z" fill={v("barrel-rib")} />
			<path d="M950 352l4-14 5 8 4-18 5 12 4-8 4 20z" fill={v("fire")} />
			<path d="M958 352l3-8 3 4 3-8 3 12z" fill={v("fire-core")} />
		</g>
	);
}

/** An old pickup parked by the lake shore, snow on the hood and bed. */
export function Pickup() {
	return (
		<g>
			<path d="M1004 384v-28l6-4h30l12-24h40l2 18h64v38z" fill={v("truck")} />
			<path d="M1054 350l8-18h28l2 18z" fill={v("glass")} />
			<path d="M1004 370h150v-4h-150z" fill={v("truck-dark")} />
			<path
				d="M1008 352q16-8 32 0zM1052 328q20-6 40 0v2h-40zM1096 346q30-10 62 0z"
				fill={v("snow-near")}
			/>
			<path d="M1004 360h6v6h-6z" fill={v("headlight")} />
			<circle cx="1036" cy="386" fill={v("tyre")} r="13" />
			<circle cx="1128" cy="386" fill={v("tyre")} r="13" />
		</g>
	);
}

/** A shambling figure at the tree line, only seen after dark. */
export function Shambler({ x, base }: { base: number; x: number }) {
	return (
		<g>
			<path
				d={`M${x - 4} ${base}l2-18-3-12 2-10h9l3 9 13 5-1 4-12-3 1 7-2 18h-4l-1-12-3 12z`}
				fill={v("zombie")}
			/>
			<circle cx={x + 3} cy={base - 44} fill={v("zombie")} r="6" />
			<path d={`M${x + 5} ${base - 46}h3v2h-3z`} fill={v("zombie-eye")} />
		</g>
	);
}
