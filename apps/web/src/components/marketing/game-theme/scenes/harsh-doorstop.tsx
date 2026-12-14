import {
	bags,
	Gabions,
	Tent,
	Truck,
	Watchtower,
	wire,
} from "./harsh-doorstop-parts";

/**
 * The backdrop of the Operation: Harsh Doorstop page: an original flat
 * illustration of a forward base being built on open farmland. Low wooded
 * hills, a town of panel blocks, a chimney and a water tower lie behind; in
 * the middle a line of earth-filled gabions with a striped gate holds the
 * camp, a watchtower throws its floodlight over the wall, a ridge tent and a
 * radio mast stand inside, and the outline of the next wall section waits to
 * be placed. A covered cargo truck pulls up at the gate beside a sandbagged
 * machine-gun nest and ammunition crates, behind coils of wire. Colours are
 * CSS variables (`--harsh-doorstop-*` in themes/harsh-doorstop.css): an
 * overcast day, and a night under the floodlight and a falling flare.
 */

const STARS = Array.from({ length: 30 }, (_, index) => ({
	r: index % 5 === 0 ? 1.5 : 1,
	x: (index * 409 + 71) % 1600,
	y: 10 + ((index * 167) % 180),
}));

/** Panel blocks of the far town, as [x, width, height]. */
const BLOCKS = [
	[1170, 60, 60],
	[1236, 44, 84],
	[1286, 70, 52],
	[1362, 48, 72],
];

/** Round canopies of the tree lines, as [x, y, radius]. */
const TREES = [
	[20, 286, 24],
	[60, 280, 30],
	[104, 288, 22],
	[150, 282, 28],
	[196, 290, 20],
	[240, 284, 26],
	[286, 290, 20],
	[1180, 288, 22],
	[1222, 282, 28],
	[1266, 290, 20],
	[1450, 284, 26],
	[1494, 278, 30],
	[1540, 286, 24],
	[1584, 282, 28],
];

export function HarshDoorstopScene() {
	return (
		<>
			{/* Stars, the pale sun or moon, cloud banks and the flare. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--harsh-doorstop-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle
					cx="1400"
					cy="80"
					fill="var(--harsh-doorstop-sun-halo)"
					r="60"
				/>
				<circle cx="1400" cy="80" fill="var(--harsh-doorstop-sun)" r="24" />
				<g className="game-drift" fill="var(--harsh-doorstop-cloud)">
					<path d="M760 70c14-24 60-28 80-8 18-14 58-10 66 14 28 0 38 22 18 30H770c-24-4-26-26-10-36z" />
					<path d="M1180 134c12-18 46-20 60-6 14-10 44-6 50 10 20 2 26 18 12 24h-118c-16-4-16-20-4-28z" />
					<path d="M1460 160c10-14 34-16 46-4 10-8 32-4 36 8 14 2 18 14 6 18h-88c-12-4-10-16 0-22z" />
				</g>
				<circle
					className="game-pulse"
					cx="1010"
					cy="120"
					fill="var(--harsh-doorstop-flare-halo)"
					r="40"
				/>
				<circle cx="1010" cy="120" fill="var(--harsh-doorstop-flare)" r="5" />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Wooded hills, the far town, its chimney and a water tower. */}
				<path
					d="M0 440V254c60-20 120-22 180-6 50-18 110-20 170-2 70-24 150-24 230 0 60-16 120-14 180 4 80-22 170-22 250 0 70-18 140-16 210 2 60-14 120-14 180 0 70-16 140-12 200 2V440z"
					fill="var(--harsh-doorstop-hill-far)"
				/>
				{BLOCKS.map(([x, w, h]) => (
					<g key={x}>
						<path
							d={`M${x} 262v-${h}h${w}v${h}z`}
							fill="var(--harsh-doorstop-block)"
						/>
						<path
							d={Array.from(
								{ length: Math.floor(h / 14) - 1 },
								(_, row) =>
									`M${x + 6} ${262 - h + 8 + row * 14}h${w - 12}v5h-${w - 12}z`
							).join("")}
							fill="var(--harsh-doorstop-lit)"
							opacity="0.55"
						/>
					</g>
				))}
				<path
					d="M1450 262l6-122h12l6 122z"
					fill="var(--harsh-doorstop-chimney)"
				/>
				<path
					d="M1454 170h16v10h-16zM1452 210h20v10h-20z"
					fill="var(--harsh-doorstop-chimney-band)"
				/>
				<path
					d="M300 262l8-50h24l8 50M312 212l-4-6h32l-4 6zM304 206a16 14 0 0 1 32 0z"
					fill="var(--harsh-doorstop-water-tower)"
				/>

				{/* Fields and tree lines. */}
				<path d="M0 440V280h1600v160z" fill="var(--harsh-doorstop-field)" />
				{TREES.map(([cx, cy, r]) => (
					<circle
						cx={cx}
						cy={cy}
						fill={
							r > 25
								? "var(--harsh-doorstop-tree-dark)"
								: "var(--harsh-doorstop-tree)"
						}
						key={cx}
						r={r}
					/>
				))}

				{/* The camp: tower and floodlight, tent, radio mast, gabion wall. */}
				<Tent x={940} />
				<path
					d="M1090 300V150M1090 160l-14 30M1090 176l12 22"
					stroke="var(--harsh-doorstop-antenna)"
					strokeWidth="3"
				/>
				<Watchtower x={640} />
				<Gabions count={8} x={530} />
				<Gabions count={5} x={884} />
				<path
					d="M754 346v-50h10v50zM874 346v-50h10v50z"
					fill="var(--harsh-doorstop-tower-dark)"
				/>
				<path d="M764 312h110v8H764z" fill="var(--harsh-doorstop-barrier)" />
				<path
					d="M776 312h12v8h-12zM800 312h12v8h-12zM824 312h12v8h-12zM848 312h12v8h-12z"
					fill="var(--harsh-doorstop-barrier-stripe)"
				/>
				<path
					d="M1028 346v-46h84v46z"
					fill="var(--harsh-doorstop-blueprint-fill)"
					stroke="var(--harsh-doorstop-blueprint)"
					strokeDasharray="8 6"
					strokeWidth="3"
				/>
				<path
					d="M1056 300v46M1084 300v46"
					stroke="var(--harsh-doorstop-blueprint)"
					strokeDasharray="4 6"
					strokeWidth="2"
				/>

				{/* The churned ground, the truck, the gun nest and the crates. */}
				<path
					d="M0 440V352c240-8 520-10 800-4s560 6 800-2V440z"
					fill="var(--harsh-doorstop-mud)"
				/>
				<path
					d="M640 440c40-30 100-50 160-60M700 440c40-28 96-46 150-56M1000 380c120 10 260 20 420 60"
					fill="none"
					stroke="var(--harsh-doorstop-mud-dark)"
					strokeWidth="6"
				/>
				<Truck x={760} y={404} />
				<path d={bags(520, 404, 5, 3)} fill="var(--harsh-doorstop-bag)" />
				<path d={bags(500, 416, 6, 1)} fill="var(--harsh-doorstop-bag-dark)" />
				<path
					d="M560 380l20-16M580 380l-8-16M576 366h40v-6h-40zM614 364h22v-3h-22z"
					stroke="var(--harsh-doorstop-gun)"
					strokeWidth="3"
				/>
				<path
					d="M1000 410v-26h44v26zM1008 384v-20h36v20zM1050 410v-22h30v22z"
					fill="var(--harsh-doorstop-crate)"
				/>
				<path
					d="M1000 397h44M1008 374h36M1050 399h30"
					stroke="var(--harsh-doorstop-crate-dark)"
					strokeWidth="3"
				/>
				<path
					d="M1100 412c10-22 40-26 60 0z"
					fill="var(--harsh-doorstop-mud-dark)"
				/>
				<path
					d="M1136 404l14-40M1144 362l12 4"
					stroke="var(--harsh-doorstop-picket)"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* Up front: pickets and coils of wire, the mud lip. */}
				<path
					d="M0 440v-20c120-10 260-8 400 4l60 16zM1200 440c100-18 260-24 400-20v20z"
					fill="var(--harsh-doorstop-front)"
				/>
				<path
					d="M20 430v-40M140 428v-40M260 428v-40M380 430v-40M1260 430v-40M1380 428v-40M1500 428v-40"
					stroke="var(--harsh-doorstop-picket)"
					strokeWidth="5"
				/>
				<path
					d={`${wire(20, 408, 19)}${wire(1260, 408, 17)}`}
					fill="none"
					stroke="var(--harsh-doorstop-wire)"
					strokeWidth="2"
				/>
			</svg>
		</>
	);
}
