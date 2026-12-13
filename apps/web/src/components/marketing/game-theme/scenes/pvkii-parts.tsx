/**
 * The three camps of the Pirates, Vikings and Knights II scene: the knights'
 * castle on its headland, the pirates' galleon at anchor and the vikings'
 * longship run up on the sand. Colours are `--pk-*` variables.
 */

/** Battlements along a wall top: a merlon every 16 units. */
function merlons(x: number, y: number, count: number) {
	return Array.from(
		{ length: count },
		(_, index) => `M${x + index * 16} ${y}v-10h9v10z`
	).join("");
}

const CLIFF =
	"M0 372V252l60-8 80 4 90-6 110 10 60 30 50 40 40 50zM0 300h40l30 20 50-6 40 24 60-4V372H0z";
const CASTLE =
	"M70 252V224h250v28zM60 252V212h44v40zM286 252V212h44v40zM160 224V210h80v14z";
const SLITS =
	"M80 222h6v14h-6zM304 222h6v14h-6zM176 232h8v12h-8zM216 232h8v12h-8z";

const HULL = "M596 292h300v-16h60v12l-24 60H632z";
const GUNPORTS = Array.from(
	{ length: 8 },
	(_, index) => `M${650 + index * 30} 304h12v10h-12z`
).join("");
const RIGGING =
	"M540 262L683 110M683 110L600 290M783 80L683 140M783 80L896 276M883 140L956 276M883 140L783 120";

/** The square sails of the galleon: mast, top and width of each. */
const SAILS: [number, number, number][] = [
	[683, 128, 86],
	[683, 186, 100],
	[783, 98, 104],
	[783, 158, 120],
	[783, 220, 130],
	[883, 156, 76],
	[883, 208, 88],
];

const LONGSHIP =
	"M1084 316q16 44 80 46h190q60-2 76-52-30 26-80 28h-180q-56-2-86-22zM1084 316q-14-30 6-52 16-14 26 4-12-6-18 4-8 14 6 30zM1430 310q14-30-6-50-16-12-24 6 12-6 16 6 6 14-6 28z";
const SHIELDS = Array.from({ length: 11 }, (_, index) => 1124 + index * 26);
const SAIL_STRIPES = Array.from({ length: 4 }, (_, index) => {
	const x = 1188 + index * 36;
	return `M${x} 174h18v94h-18z`;
}).join("");

/** A torch on a wall, flickering at night. */
function Torch({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<circle cx={x} cy={y - 4} fill="var(--pk-torch-halo)" r="18" />
			<path d={`M${x - 1.5} ${y}h3v12h-3z`} fill="var(--pk-mast)" />
			<path
				className="game-pulse"
				d={`M${x} ${y - 12}q5 6 4 10h-8q-1-4 4-10z`}
				fill="var(--pk-torch)"
			/>
		</g>
	);
}

/** The knights' castle on its headland, banners down the walls. */
export function Castle() {
	return (
		<g>
			<path d={CLIFF} fill="var(--pk-rock)" />
			<path
				d="M340 254l60 30 50 40 40 48h-30l-40-44-50-36-40-20z"
				fill="var(--pk-rock-dark)"
			/>
			<path d="M0 252l60-8 80 4 90-6 110 10v8H0z" fill="var(--pk-grass)" />
			<path d={CASTLE} fill="var(--pk-stone)" />
			<path
				d={`${merlons(70, 224, 14)}${merlons(160, 210, 5)}`}
				fill="var(--pk-stone)"
			/>
			<path
				d="M60 212h44v6H60zM286 212h44v6h-44z"
				fill="var(--pk-stone-dark)"
			/>
			<path
				d="M92 212h12v40H92zM318 212h12v40h-12z"
				fill="var(--pk-stone-light)"
			/>
			<path d="M184 252v-22a16 16 0 0 1 32 0v22z" fill="var(--pk-stone-dark)" />
			<path d={SLITS} fill="var(--pk-window)" />
			<path
				d="M118 226h16v24l-8-6-8 6zM256 226h16v24l-8-6-8 6z"
				fill="var(--pk-gold)"
			/>
			<path d="M118 232h16v4h-16zM256 232h16v4h-16z" fill="var(--pk-red)" />
			<Torch x={150} y={222} />
			<Torch x={246} y={222} />
		</g>
	);
}

/** The pirates' galleon at anchor, lantern lit on the stern. */
export function Galleon() {
	return (
		<g>
			<path
				d="M540 262L600 290"
				stroke="var(--pk-mast)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<path d={RIGGING} stroke="var(--pk-rope)" strokeWidth="1.5" />
			<path
				d="M680 290V110h6v180zM780 290V80h6v210zM880 290V140h6v150z"
				fill="var(--pk-mast)"
			/>
			{SAILS.map(([x, y, width]) => (
				<g key={`${x}-${y}`}>
					<path
						d={`M${x - width / 2} ${y}h${width}q8 22 0 44h-${width}q-8-22 0-44z`}
						fill="var(--pk-sail)"
					/>
					<path
						d={`M${x - width / 2} ${y + 34}h${width}l-4 10h-${width - 8}z`}
						fill="var(--pk-sail-shade)"
					/>
					<path
						d={`M${x - width / 2 - 6} ${y}h${width + 12}`}
						stroke="var(--pk-mast)"
						strokeWidth="4"
					/>
				</g>
			))}
			<path d="M786 80l44 9-44 9z" fill="var(--pk-flag)" />
			<path d={HULL} fill="var(--pk-hull)" />
			<path d="M612 316h332l-4 10H616z" fill="var(--pk-hull-dark)" />
			<path d="M600 292h296v6H600zM896 276h60v5h-60z" fill="var(--pk-gold)" />
			<path d={GUNPORTS} fill="var(--pk-hull-dark)" />
			<path
				d="M906 282h10v8h-10zM922 282h10v8h-10zM938 282h10v8h-10z"
				fill="var(--pk-window)"
			/>
			<circle cx="962" cy="270" fill="var(--pk-lantern-halo)" r="20" />
			<circle cx="962" cy="270" fill="var(--pk-lantern)" r="5" />
			<path d="M640 344h288v4H640z" fill="var(--pk-hull-light)" />
		</g>
	);
}

/** The vikings' longship on the beach: shields on the rail, a striped sail. */
export function Longship() {
	return (
		<g>
			<path d="M1248 330V148h6v182z" fill="var(--pk-mast)" />
			<path d="M1180 172h140v100h-140z" fill="var(--pk-cream)" />
			<path d={SAIL_STRIPES} fill="var(--pk-red)" />
			<path d="M1172 170h156" stroke="var(--pk-mast)" strokeWidth="5" />
			<path
				d="M1180 272L1110 318M1320 272L1400 312M1251 148L1100 300M1251 148L1420 300"
				stroke="var(--pk-rope)"
				strokeWidth="1.5"
			/>
			<path d={LONGSHIP} fill="var(--pk-hull)" />
			<path d="M1150 344h240" stroke="var(--pk-hull-dark)" strokeWidth="3" />
			{SHIELDS.map((x, index) => (
				<g key={x}>
					<circle
						cx={x}
						cy="326"
						fill={index % 2 ? "var(--pk-gold)" : "var(--pk-blue)"}
						r="11"
					/>
					<circle cx={x} cy="326" fill="var(--pk-iron)" r="3.5" />
				</g>
			))}
		</g>
	);
}
