import { Crate, Drum, Fence, Van, Vent } from "./cs16-parts";

/**
 * The backdrop of the Counter-Strike 1.6 page: an original flat illustration
 * of a warehouse yard on the edge of a city. A big corrugated shed stands in
 * the middle with roof vents and a half-open roller door, a smaller shed and
 * a crane are off to the sides, a box van is parked under a floodlight, and a
 * chain fence runs across the front. Colours are CSS variables (`--cs16-*` in
 * themes/cs16.css): an overcast day, and a night lit by the floodlight and
 * the open door.
 */

const STARS = Array.from({ length: 34 }, (_, index) => ({
	r: index % 5 === 0 ? 1.5 : 1,
	x: (index * 397 + 29) % 1600,
	y: 8 + ((index * 163) % 180),
}));

const BLOCKS = [
	[0, 60, 236],
	[60, 50, 222],
	[110, 70, 240],
	[180, 40, 214],
	[220, 80, 232],
	[300, 60, 218],
	[360, 70, 238],
	[430, 50, 210],
	[480, 90, 228],
	[570, 60, 206],
	[630, 80, 224],
	[710, 50, 190],
	[760, 90, 214],
	[850, 60, 200],
	[910, 80, 226],
	[990, 60, 196],
	[1050, 90, 220],
	[1140, 70, 204],
	[1210, 80, 230],
	[1290, 60, 212],
	[1350, 90, 228],
	[1440, 70, 200],
	[1510, 90, 222],
];
const STACKS =
	"M1298 214V128h18v86zM1334 214V140h16v74zM1470 214V124h8v90zM1546 214V124h8v90zM1456 116h124v10H1456zM1508 126h4v40h-4z";
const CITY =
	BLOCKS.map(([x, width, top]) => `M${x} 440V${top}h${width}V440z`).join("") +
	STACKS;
const CITY_LIGHTS = BLOCKS.filter((_, index) => index % 2 === 0)
	.map(([x, width, top]) => `M${x + width / 2 - 4} ${top + 12}h8v5h-8z`)
	.join("");

function ribs(from: number, to: number, top: number) {
	return Array.from(
		{ length: Math.floor((to - from) / 14) },
		(_, index) => `M${from + 7 + index * 14} ${top}V344`
	).join("");
}

const SLATS = Array.from({ length: 8 }, (_, index) => {
	const y = 240 + index * 8;
	return `M700 ${y}h180`;
}).join("");
const HAZARD = Array.from({ length: 9 }, (_, index) => {
	const x = 680 + index * 24;
	return `M${x} 348l10-14`;
}).join("");
const STEAM = [
	[760, 150, 7],
	[770, 136, 9],
	[784, 120, 11],
];

export function Cs16Scene() {
	return (
		<>
			{/* Stars and low cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--cs16-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<path
					d="M900 96h240M960 112h140M1240 170h220M1300 186h110"
					stroke="var(--cs16-cloud)"
					strokeLinecap="round"
					strokeWidth="14"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1390" cy="78" fill="var(--cs16-moon-halo)" r="50" />
					<circle cx="1390" cy="78" fill="var(--cs16-moon)" r="26" />
					<g fill="var(--cs16-moon-mark)">
						<circle cx="1382" cy="72" r="5" />
						<circle cx="1398" cy="86" r="6" />
					</g>
				</g>

				{/* The city behind: blocks, two stacks and a crane. */}
				<path d={CITY} fill="var(--cs16-city)" />
				<path d={CITY_LIGHTS} fill="var(--cs16-city-light)" />

				{/* The small shed on the left, its door shut. */}
				<rect fill="var(--cs16-wall-dark)" height="96" width="520" y="248" />
				<path d={ribs(0, 520, 248)} stroke="var(--cs16-rib)" strokeWidth="2" />
				<rect fill="var(--cs16-roof-edge)" height="8" width="528" y="242" />
				<Vent x={120} y={242} />
				<Vent x={230} y={242} />
				<rect fill="var(--cs16-door)" height="62" width="120" x="300" y="282" />
				<path
					d="M300 290h120M300 300h120M300 310h120M300 320h120M300 330h120"
					stroke="var(--cs16-door-slat)"
					strokeWidth="2"
				/>

				{/* The main shed: ribbed walls, vents and the roller door. */}
				<rect
					fill="var(--cs16-wall)"
					height="144"
					width="550"
					x="560"
					y="200"
				/>
				<path
					d={ribs(560, 1110, 200)}
					stroke="var(--cs16-rib)"
					strokeWidth="2"
				/>
				<path d="M548 204L835 166l287 38z" fill="var(--cs16-roof)" />
				<path
					d="M548 204L835 166l287 38"
					fill="none"
					stroke="var(--cs16-roof-edge)"
					strokeLinejoin="round"
					strokeWidth="6"
				/>
				<Vent x={660} y={190} />
				<Vent x={760} y={177} />
				<Vent x={910} y={177} />
				<Vent x={1010} y={190} />
				<g className="game-drift" fill="var(--cs16-steam)">
					{STEAM.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<rect fill="var(--cs16-sign)" height="26" width="84" x="590" y="214" />
				<path
					d="M980 212h120v14H980z"
					fill="var(--cs16-window)"
					stroke="var(--cs16-trim)"
					strokeWidth="3"
				/>
				<rect
					fill="var(--cs16-trim)"
					height="116"
					width="196"
					x="692"
					y="228"
				/>
				<rect
					fill="var(--cs16-door-gap)"
					height="44"
					width="180"
					x="700"
					y="300"
				/>
				<rect fill="var(--cs16-door)" height="64" width="180" x="700" y="236" />
				<path d={SLATS} stroke="var(--cs16-door-slat)" strokeWidth="2" />
				<Crate size={30} x={722} y={314} />
				<rect fill="var(--cs16-door)" height="48" width="32" x="920" y="296" />
				<circle cx="936" cy="282" fill="var(--cs16-lamp-halo)" r="22" />
				<path d="M928 286h16l-3-6h-10z" fill="var(--cs16-lamp)" />
				<path d="M1092 204v140" stroke="var(--cs16-trim)" strokeWidth="6" />

				{/* The loading dock, with its hazard edge. */}
				<path d="M672 334h236v14H672z" fill="var(--cs16-dock)" />
				<path d={HAZARD} stroke="var(--cs16-hazard)" strokeWidth="7" />

				{/* The yard: asphalt, the light from the door and the bays. */}
				<rect fill="var(--cs16-ground)" height="96" width="1600" y="344" />
				<path d="M700 348h180l70 60H630z" fill="var(--cs16-spill)" />
				<path
					d="M1210 360l-24 44M1290 360l-24 44M1370 360l-24 44M440 360l-24 44"
					stroke="var(--cs16-paint)"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* The floodlight, its beam, the van under it and the props. */}
				<path
					className="game-pulse"
					d="M1196 122h24l120 254H1000z"
					fill="var(--cs16-beam)"
				/>
				<path d="M1206 360V118" stroke="var(--cs16-pole)" strokeWidth="7" />
				<circle cx="1208" cy="118" fill="var(--cs16-lamp-halo)" r="26" />
				<path d="M1190 108h36l-4 14h-28z" fill="var(--cs16-pole)" />
				<path d="M1196 122h24v4h-24z" fill="var(--cs16-lamp)" />
				<Van x={1000} y={372} />
				<ellipse cx="1180" cy="392" fill="var(--cs16-puddle)" rx="56" ry="7" />
				<Crate size={32} x={590} y={312} />
				<Crate size={32} x={626} y={312} />
				<Crate size={30} x={608} y={282} />
				<Drum x={460} y={360} />
				<Drum x={490} y={364} />

				{/* Up front: the chain fence and the verge. */}
				<Fence foot={402} from={0} to={480} top={300} />
				<Fence foot={402} from={1260} to={1600} top={300} />
				<path
					d="M0 440V398c180-4 360 4 540 2s400-6 560-2 340 4 500 0v42z"
					fill="var(--cs16-front)"
				/>
			</svg>
		</>
	);
}
