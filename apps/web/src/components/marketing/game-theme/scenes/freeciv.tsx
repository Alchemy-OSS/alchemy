import {
	City,
	Forest,
	Lighthouse,
	Tiles,
	Trireme,
	Units,
} from "./freeciv-parts";

/**
 * The backdrop of the Freeciv page: an original flat illustration of an
 * early empire. A walled capital with a temple and a domed palace stands on
 * a hill over a river; snow peaks and a pyramid lie behind, a trireme sails
 * the bay towards the lighthouse wonder. The front of the picture turns into
 * the game's own map: rows of diamond terrain tiles with irrigation, hills,
 * forest, a settlers' wagon and a catapult. Colours are CSS variables
 * (`--freeciv-*` in themes/freeciv.css): a clear day, and a night with
 * torches at the gate and the lighthouse fire burning.
 */

const STARS = Array.from({ length: 34 }, (_, index) => {
	const x = 620 + ((index * 137) % 960);
	const y = 12 + ((index * 61) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const PEAKS =
	"M0 300l120-50 70 22 80-46 90 40 80-26 110 44 120-64 130 50 130-80 150 70 120-46 150 50 120-30 130 40V320H0z";
const SNOW =
	"M250 230l20-4 14 12-16-2-14 8zM670 222l20-6 18 14-20-4-16 8zM920 196l20-6 22 16-22-4-20 10zM1180 218l20-4 16 12-18-2z";
const HILL = "M0 330q200-34 420-18 140-50 380-60 200 8 310 66V370H0z";
const RIVER =
	"M0 342q160-12 300 0t300-2 260 4 260-4 120-2v14q-60 2-120 2t-260 4-260-4-300 2T0 356z";
const SEA = "M1110 312q240-14 490-6v62h-490z";
const FORESTS: [number, number][] = [
	[120, 326],
	[470, 318],
	[1080, 318],
	[840, 404],
	[1440, 404],
	[300, 434],
];

export function FreecivScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--freeciv-star)" />
				<g fill="var(--freeciv-cloud)">
					<rect height="20" rx="10" width="210" x="760" y="60" />
					<rect height="16" rx="8" width="130" x="800" y="46" />
					<rect height="22" rx="11" width="240" x="1230" y="90" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<circle cx="1150" cy="96" fill="var(--freeciv-halo)" r="84" />
				<circle cx="1150" cy="96" fill="var(--freeciv-sun)" r="30" />

				<path d={PEAKS} fill="var(--freeciv-mountain)" />
				<path d={SNOW} fill="var(--freeciv-snow)" />

				{/* A pyramid on the far plain. */}
				<path d="M352 312l60-56 60 56z" fill="var(--freeciv-desert)" />
				<path d="M412 256l60 56h-36z" fill="var(--freeciv-plains)" />

				<path d={SEA} fill="var(--freeciv-water)" />
				<path
					d="M1160 330h50M1250 352h70M1400 332h40M1520 350h50"
					stroke="var(--freeciv-water-light)"
					strokeWidth="3"
				/>
				<Trireme />
				<Lighthouse />

				<path d={HILL} fill="var(--freeciv-hill)" />
				<City />
				<path d={RIVER} fill="var(--freeciv-water)" />
				<path d="M776 340h48v8h-48z" fill="var(--freeciv-wall-shade)" />

				<path d="M0 360h1600v80H0z" fill="var(--freeciv-grass-dark)" />
				<Tiles />
				{FORESTS.map(([x, y]) => (
					<Forest key={x} x={x} y={y} />
				))}
				<Units />
				<path d="M0 440v-8q800-8 1600 0v8z" fill="var(--freeciv-front)" />
			</svg>
		</>
	);
}
