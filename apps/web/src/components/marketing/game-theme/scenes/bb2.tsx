import {
	Barrel,
	Bus,
	FireEscape,
	LEFT,
	Lamp,
	RIGHT,
	Street,
} from "./bb2-parts";

/**
 * The backdrop of the BrainBread 2 page: an original flat illustration of a
 * barricaded downtown street, seen down its length to the vanishing point.
 * Brick blocks with boarded shop fronts line both sides; a city bus has
 * crashed across the road, oil drums burn beside it, sodium lamps lean over
 * the street and sandbags, planks and a fence close it off up front. Colours
 * are CSS variables (`--bb2-*` in themes/bb2.css): a grimy grey day, and a
 * night under a red sky with the lamps and fires lit.
 */

const STARS = Array.from({ length: 30 }, (_, index) => {
	const x = 640 + ((index * 149) % 960);
	const y = 10 + ((index * 59) % 140);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const SKYLINE =
	"M700 300V170h30v-20h20v20h20V120h40v40h14v-30h36v170zM740 150v-24h4v24z";
const FAR_LEFT = "M604 320V180h136v140z";
const FAR_RIGHT = "M860 320V170h138v150z";
const FAR_WINDOWS =
	"M620 196h14v18h-14zM650 196h14v18h-14zM680 196h14v18h-14zM710 196h14v18h-14zM876 186h14v18h-14zM906 186h14v18h-14zM936 186h14v18h-14zM966 186h14v18h-14zM876 220h14v18h-14zM966 220h14v18h-14z";
const ROAD = "M0 440L790 300h20L1600 440z";
const CURBS = "M0 440L790 300M1600 440L810 300";
const DASHES = "M800 312v8M800 334v12M800 364v16M800 400v22";
const SANDBAGS: [number, number][] = [
	[360, 414],
	[412, 414],
	[464, 414],
	[386, 396],
	[438, 396],
	[1120, 412],
	[1172, 412],
	[1224, 412],
	[1146, 394],
	[1198, 394],
];
const FENCE = Array.from(
	{ length: 9 },
	(_, index) => `M${150 + index * 18} 440l18-60M${168 + index * 18} 440l-18-60`
).join("");
/** Bays of each wall as [x1, x2], nearest first. */
const LEFT_BAYS: [number, number][] = [
	[20, 130],
	[170, 260],
	[296, 370],
	[402, 462],
	[490, 538],
	[560, 596],
];
const RIGHT_BAYS: [number, number][] = [
	[1004, 1040],
	[1062, 1110],
	[1138, 1198],
	[1230, 1304],
	[1340, 1430],
	[1470, 1580],
];

export function Bb2Scene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--bb2-star)" />
				<g className="game-drift" fill="var(--bb2-cloud)">
					<rect height="20" rx="10" width="340" x="760" y="80" />
					<rect height="14" rx="7" width="200" x="840" y="64" />
					<rect height="18" rx="9" width="260" x="1250" y="40" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* A low moon or a sun in smog, down the end of the street. */}
				<circle cx="800" cy="92" fill="var(--bb2-halo)" r="80" />
				<circle cx="800" cy="92" fill="var(--bb2-moon)" r="32" />

				{/* Towers far off, then the two blocks across the cross street. */}
				<path d={SKYLINE} fill="var(--bb2-far)" />
				<ellipse cx="800" cy="300" fill="var(--bb2-haze)" rx="260" ry="40" />
				<path d={FAR_LEFT} fill="var(--bb2-brick-far)" />
				<path d={FAR_RIGHT} fill="var(--bb2-brick-far)" />
				<path d={FAR_WINDOWS} fill="var(--bb2-window)" />
				<path
					d="M636 236h80v10h-80zM890 254h90v10h-90z"
					fill="var(--bb2-neon)"
				/>
				<FireEscape x={652} y={270} />

				{/* The road down to the vanishing point. */}
				<path d={ROAD} fill="var(--bb2-road)" />
				<path d={CURBS} stroke="var(--bb2-curb)" strokeWidth="8" />
				<path d={DASHES} stroke="var(--bb2-line)" strokeWidth="5" />

				<Street bays={LEFT_BAYS} wall={LEFT} />
				<Street bays={RIGHT_BAYS} wall={RIGHT} />

				{/* A traffic light hung on a wire across the street. */}
				<path
					d="M600 186q200 30 400 0"
					fill="none"
					stroke="var(--bb2-iron)"
					strokeWidth="2"
				/>
				<path d="M878 194h18v46h-18z" fill="var(--bb2-iron)" />
				<g fill="var(--bb2-signal)">
					<circle className="game-pulse" cx="887" cy="204" r="5" />
				</g>

				<Lamp flip={false} x={560} y={372} />
				<Lamp flip x={1060} y={372} />
				<Bus />
				<g className="game-drift" fill="var(--bb2-smoke)">
					<circle cx="990" cy="250" r="20" />
					<circle cx="1010" cy="214" r="28" />
					<circle cx="1050" cy="180" r="32" />
				</g>
				<Barrel x={580} y={392} />
				<Barrel x={1030} y={396} />

				{/* Up front: sandbags, a plank barricade, a fence panel, a cone. */}
				<path
					d="M0 440v-14q800-14 1600 0v14z"
					fill="var(--bb2-front)"
				/>
				<g fill="var(--bb2-sandbag)">
					{SANDBAGS.map(([x, y]) => (
						<rect height="20" key={`${x}-${y}`} rx="9" width="52" x={x} y={y} />
					))}
				</g>
				<path
					d="M1290 440l40-70M1420 440l-40-70M1300 392h110M1296 410h120"
					stroke="var(--bb2-plank)"
					strokeWidth="10"
				/>
				<path d={FENCE} stroke="var(--bb2-iron)" strokeWidth="2" />
				<path
					d="M148 440v-64h4v64zM310 440v-64h4v64zM148 378h166"
					fill="var(--bb2-iron)"
					stroke="var(--bb2-iron)"
					strokeWidth="3"
				/>
				<path d="M700 436l14-46h8l14 46z" fill="var(--bb2-cone)" />
				<path d="M708 414h20v8h-20z" fill="var(--bb2-sign)" />
			</svg>
		</>
	);
}
