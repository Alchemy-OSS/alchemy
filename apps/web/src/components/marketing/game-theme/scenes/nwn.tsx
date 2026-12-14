import { Bridge, Castle, House, Pine } from "./nwn-parts";

/**
 * The backdrop of the Neverwinter Nights page: an original flat illustration
 * of a walled city of the Sword Coast in winter. A river that never freezes
 * runs through snowy banks with warm mist rising off it; a stone bridge with
 * lanterns crosses it in the middle, and the castle's cone-roofed towers
 * stand on the rise behind. Timber-framed houses and a domed hall fill both
 * banks, a volcano smokes far off, snowy pines and a moored boat frame the
 * front. Colours are CSS variables (`--nwn-*` in themes/nwn.css): a cold
 * winter morning, and a blue night with lanterns and windows lit.
 */

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = 620 + ((index * 139) % 960);
	const y = 12 + ((index * 67) % 180);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const SNOWFALL = Array.from({ length: 28 }, (_, index) => {
	const x = 640 + ((index * 113) % 940);
	const y = 30 + ((index * 41) % 200);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

const HILLS_FAR = "M0 300q180-40 360-26t340-14 360 18 540-20V330H0z";
const VOLCANO = "M1260 300l150-104h50l140 96V310z";
const RIVER = "M760 312h80q40 60 240 128H520q200-68 240-128z";
const RIVER_LIGHT =
	"M780 330h36M760 356h60M840 362h50M700 392h80M860 398h90M640 424h70M900 428h80";
const BANKS = "M0 318q300-20 560-6 140 4 240 0t240 0 560 6v122H0z";
const HOUSES: [number, number, number][] = [
	[110, 318, 40],
	[170, 312, 48],
	[238, 320, 36],
	[288, 314, 44],
	[1150, 316, 44],
	[1214, 320, 36],
	[1264, 312, 48],
	[1330, 318, 40],
];
const PINES: [number, number, number][] = [
	[50, 410, 1.2],
	[130, 420, 0.9],
	[1460, 412, 1.1],
	[1540, 424, 1.3],
	[520, 336, 0.6],
	[1110, 334, 0.6],
];

export function NwnScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--nwn-star)" />
				<path d={SNOWFALL} fill="var(--nwn-flake)" />
				<g fill="var(--nwn-cloud)">
					<rect height="20" rx="10" width="240" x="700" y="60" />
					<rect height="16" rx="8" width="150" x="750" y="46" />
					<rect height="18" rx="9" width="200" x="1300" y="100" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<circle cx="1190" cy="96" fill="var(--nwn-halo)" r="86" />
				<circle cx="1190" cy="96" fill="var(--nwn-moon)" r="32" />

				{/* The volcano far off, smoking, its crater glowing at night. */}
				<path d={VOLCANO} fill="var(--nwn-mountain)" />
				<path
					d="M1408 198l12 14 14-8 12 10 14-18z"
					fill="var(--nwn-snow-shade)"
				/>
				<ellipse cx="1436" cy="196" fill="var(--nwn-lava)" rx="22" ry="5" />
				<g fill="var(--nwn-smoke)">
					<circle cx="1440" cy="170" r="16" />
					<circle cx="1462" cy="146" r="22" />
					<circle cx="1494" cy="124" r="18" />
				</g>
				<path d={HILLS_FAR} fill="var(--nwn-hill-far)" />

				<Castle />
				{/* A domed hall on the left bank. */}
				<path d="M380 310v-50h120v50z" fill="var(--nwn-stone)" />
				<path d="M396 260q44-56 88 0z" fill="var(--nwn-dome)" />
				<path d="M392 264h96v-6h-96z" fill="var(--nwn-stone-dark)" />
				<path
					d="M398 280h12v18h-12zM434 280h12v18h-12zM470 280h12v18h-12z"
					fill="var(--nwn-window)"
				/>

				<path d={BANKS} fill="var(--nwn-snow)" />
				{HOUSES.map(([x, y, w]) => (
					<House key={x} w={w} x={x} y={y} />
				))}
				<path d={RIVER} fill="var(--nwn-river)" />
				<path d={RIVER_LIGHT} stroke="var(--nwn-river-light)" strokeWidth="3" />
				<g className="game-drift" fill="var(--nwn-mist)">
					<ellipse cx="780" cy="326" rx="90" ry="10" />
					<ellipse cx="840" cy="392" rx="140" ry="12" />
					<ellipse cx="720" cy="418" rx="120" ry="9" />
				</g>
				<Bridge />

				{/* A rowboat moored in the river. */}
				<path d="M860 418h90l-12 14h-66z" fill="var(--nwn-timber)" />
				<path d="M872 410l70 16" stroke="var(--nwn-timber)" strokeWidth="4" />

				{PINES.map(([x, y, s]) => (
					<Pine key={x} s={s} x={x} y={y} />
				))}
				{/* Barrels and a crate on the right bank. */}
				<path
					d="M1180 420v-26h22v26zM1206 420v-26h22v26zM1236 420v-30h30v30z"
					fill="var(--nwn-timber)"
				/>
				<path
					d="M1180 404h48v4h-48zM1236 400h30v4h-30z"
					fill="var(--nwn-stone-dark)"
				/>
				<path d="M0 440v-12q800-14 1600 0v12z" fill="var(--nwn-snow-shade)" />
			</svg>
		</>
	);
}
