/**
 * The backdrop of the Valheim page: an original flat illustration of a Norse
 * fjord. Snowy ranges fold away behind bands of mist to a low sun, and steep
 * forested walls run down to still water. On the near shore stand a longhouse
 * with smoke rising from its roof hole, a campfire and a carved standing
 * stone; a longship with a striped sail lies moored at a wooden pier. Colours
 * are CSS variables (`--vh-*` in themes/valheim.css): a cold, bright morning
 * by day and northern lights over the water by night.
 */

type Point = readonly [number, number];

const HORIZON = 286;
const SUN: Point = [820, 214];

/** Park and Miller's generator: exact in doubles, the same in every engine. */
function seeded(seed: number) {
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

const round = (value: number) => Math.round(value * 10) / 10;
const lerp = (a: Point, b: Point, t: number): Point => [
	round(a[0] + (b[0] - a[0]) * t),
	round(a[1] + (b[1] - a[1]) * t),
];
const at = ([x, y]: Point) => `${x} ${y}`;

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
function scatter(count: number, seed: number, top: number, bottom: number) {
	const next = seeded(seed);
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.7 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (bottom - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

const HIGH_STARS = scatter(70, 11, 8, 400);
const LOW_STARS = scatter(40, 29, 12, 230);

/* ------------------------------------------------------------- mountains */

/** A range drawn from the waterline up through its ridge points and back down. */
const ridge = (points: readonly Point[]) =>
	`M${points[0][0]} ${HORIZON}L${points.map(at).join("L")}V${HORIZON}Z`;

/** Every point of a ridge that stands higher than both of its neighbours. */
function summits(points: readonly Point[]) {
	return points.flatMap((peak, index) => {
		const left = points[index - 1];
		const right = points[index + 1];
		if (!(left && right) || peak[1] >= left[1] || peak[1] >= right[1]) {
			return [];
		}
		return [{ left, peak, right }];
	});
}

/** Snow on the summits above `line`, with a ragged lower edge. */
function snowCaps(points: readonly Point[], line: number, depth: number) {
	return summits(points)
		.filter(({ peak }) => peak[1] < line)
		.map(({ left, peak, right }) => {
			const a = lerp(peak, left, Math.min(0.55, depth / (left[1] - peak[1])));
			const b = lerp(peak, right, Math.min(0.55, depth / (right[1] - peak[1])));
			const low = lerp(b, a, 0.3);
			const high = lerp(b, a, 0.64);
			return `M${at(peak)}L${at(b)}L${low[0]} ${low[1] + 5}L${high[0]} ${high[1] - 3}L${at(a)}Z`;
		})
		.join("");
}

/** The face of each summit turned away from the sun, as a long shaded wedge. */
function facets(points: readonly Point[]) {
	return summits(points)
		.map(({ left, peak, right }) => {
			const side = peak[0] < SUN[0] ? left : right;
			const foot = round(peak[0] + (side[0] - peak[0]) * 0.45);
			return `M${at(peak)}L${at(side)}L${foot} ${HORIZON}Z`;
		})
		.join("");
}

const FAR: Point[] = [
	[0, 150],
	[50, 128],
	[96, 146],
	[150, 112],
	[210, 140],
	[262, 124],
	[330, 168],
	[392, 150],
	[450, 186],
	[520, 170],
	[590, 206],
	[650, 198],
	[720, 232],
	[780, 242],
	[860, 238],
	[930, 222],
	[990, 192],
	[1040, 206],
	[1100, 160],
	[1160, 178],
	[1220, 132],
	[1290, 160],
	[1350, 118],
	[1420, 150],
	[1480, 126],
	[1540, 146],
	[1600, 132],
];
const MID_LEFT: Point[] = [
	[0, 206],
	[44, 184],
	[92, 196],
	[150, 158],
	[204, 182],
	[256, 170],
	[312, 200],
	[370, 192],
	[430, 222],
	[500, 244],
	[560, 262],
	[620, 280],
	[650, 286],
];
const MID_RIGHT: Point[] = [
	[960, 286],
	[1010, 272],
	[1060, 252],
	[1110, 240],
	[1160, 206],
	[1210, 216],
	[1262, 176],
	[1318, 198],
	[1372, 162],
	[1430, 188],
	[1490, 168],
	[1544, 190],
	[1600, 178],
];
const NEAR_LEFT: Point[] = [
	[0, 192],
	[40, 176],
	[78, 194],
	[120, 186],
	[168, 214],
	[214, 228],
	[262, 250],
	[318, 268],
	[380, 280],
	[430, 286],
];
const NEAR_RIGHT: Point[] = [
	[1180, 286],
	[1236, 274],
	[1290, 252],
	[1336, 228],
	[1380, 214],
	[1420, 186],
	[1466, 198],
	[1506, 170],
	[1552, 186],
	[1600, 176],
];

/** Mirror a shape in the water, flattened, about the waterline. */
const MIRROR = `matrix(1 0 0 -0.45 0 ${round(HORIZON * 1.45)})`;

/** Rows of small spruces along the foot of the cliffs. */
function treeline(
	from: number,
	to: number,
	base: number,
	seed: number,
	low: number,
	high: number
) {
	const next = seeded(seed);
	const trees: string[] = [];
	for (let x = from; x <= to; x += 7 + Math.round(next() * 5)) {
		const h = round(low + next() * (high - low));
		const w = round(h * 0.32);
		trees.push(`M${x - w} ${base}L${x} ${base - h}L${x + w} ${base}Z`);
	}
	return trees.join("");
}

const BACK_TREES = [
	treeline(0, 440, HORIZON - 6, 3, 8, 16),
	treeline(1170, 1600, HORIZON - 6, 5, 8, 16),
].join("");
const FRONT_TREES = [
	treeline(4, 420, HORIZON + 1, 7, 11, 24),
	treeline(1186, 1596, HORIZON + 1, 9, 11, 24),
].join("");
const SHORE_TREES = treeline(470, 1160, HORIZON + 1, 13, 4, 8);

/* ---------------------------------------------------------------- aurora */

/**
 * A curtain of the northern lights hanging from a wavy hem. Veils of falling
 * height are stacked on the hem, so the light is strongest along it and fades
 * upwards; thin rays of uneven height rise through them. The curtain thins
 * out towards its ends over `fade` units.
 */
function aurora({
	fade,
	from,
	hem,
	reach,
	seed,
	to,
}: {
	fade: [number, number];
	from: number;
	hem: (x: number) => number;
	reach: number;
	seed: number;
	to: number;
}) {
	const taper = (x: number) =>
		Math.min(1, (x - from) / fade[0], (to - x) / fade[1]) ** 0.7;
	const height = (x: number, share: number) =>
		reach * share * taper(x) * (0.72 + 0.28 * Math.sin(x / 41 + seed));
	const xs = Array.from(
		{ length: Math.floor((to - from) / 12) + 1 },
		(_, index) => from + index * 12
	);
	const band = (share: number, below: number) =>
		`M${xs.map((x) => `${x} ${round(hem(x) - height(x, share))}`).join("L")}L${xs
			.toReversed()
			.map((x) => `${x} ${round(hem(x) + below * taper(x))}`)
			.join("L")}Z`;

	const next = seeded(seed);
	const rays: string[] = [];
	for (let x = from + 6; x < to; x += 9 + Math.round(next() * 16)) {
		const rise = round(height(x, 0.5 + next() * 0.6));
		rays.push(`M${x} ${round(hem(x) + 3)}h2v${-rise}h-2z`);
	}
	return {
		body: band(0.55, 6),
		core: band(0.24, 7),
		hem: band(0.04, 3),
		rays: rays.join(""),
		veil: band(1, 4),
	};
}

const HIGH_AURORA = aurora({
	fade: [320, 1],
	from: 600,
	hem: (x) => 250 - (x - 600) * 0.1 + 20 * Math.sin(x / 110),
	reach: 120,
	seed: 17,
	to: 1612,
});
const LOW_AURORA = aurora({
	fade: [300, 1],
	from: 440,
	hem: (x) => 188 - (x - 440) * 0.04 + 14 * Math.sin(x / 80),
	reach: 48,
	seed: 19,
	to: 1612,
});

/* -------------------------------------------------------- longship, pier */

const SHIELDS = Array.from({ length: 10 }, (_, index) => -72 + index * 16);

/** The bands of the sail, every other one striped: top edge straight, foot sagging. */
const SAIL_BANDS = 7;
const sailEdge = (u: number) => ({
	bottom: [round(-60 + 120 * u), round(-60 + 24 * u * (1 - u))] as Point,
	top: [round(-56 + 112 * u), -136] as Point,
});
const SAIL_STRIPES = Array.from(
	{ length: Math.floor(SAIL_BANDS / 2) },
	(_, index) => {
		const a = sailEdge((index * 2 + 1) / SAIL_BANDS);
		const b = sailEdge((index * 2 + 2) / SAIL_BANDS);
		return `M${at(a.top)}L${at(b.top)}L${at(b.bottom)}L${at(a.bottom)}Z`;
	}
).join("");

const PIER_POSTS = [884, 920, 956, 992, 1028, 1056];

/* ------------------------------------------------------------- longhouse */

const WALL_PLANKS = Array.from({ length: 19 }, (_, index) => 548 + index * 9)
	.map((x) => `M${x} 330v24`)
	.join("");
/** Boards of the gable end, cut off by its two sloping edges. */
const GABLE_PLANKS = Array.from({ length: 6 }, (_, index) => 732 + index * 8)
	.map((x) => {
		const rise = x < 754 ? x - 726 : 782 - x;
		return `M${x} ${round(330 - (rise / 28) * 62)}V354`;
	})
	.join("");
/** Rows of shingles across the roof, following its sloping ends. */
const SHINGLES = [278, 292, 306, 318]
	.map((y) => {
		const shift = round(((326 - y) / 62) * 28);
		return `M${528 + shift} ${y}H${726 + shift}`;
	})
	.join("");

/**
 * The smoke from the roof hole: puffs that swell and lean downwind, drawn as
 * one shape so where they overlap the smoke does not thicken.
 */
const SMOKE = Array.from({ length: 11 }, (_, index) => {
	const t = index / 10;
	const r = round(3.5 + 10.5 * t);
	const x = round(641 + 70 * t * t + 4 * Math.sin(t * 9));
	const y = round(254 - 118 * t);
	return `M${round(x - r)} ${y}a${r} ${r} 0 1 0 ${r * 2} 0a${r} ${r} 0 1 0 ${-r * 2} 0z`;
}).join("");

/* ---------------------------------------------------------------- meadow */

const FLOWER_COLOURS = ["a", "b", "c"] as const;
function flowers(
	count: number,
	seed: number,
	[left, top]: Point,
	[right, bottom]: Point
) {
	const next = seeded(seed);
	return Array.from({ length: count }, (_, index) => {
		const x = Math.round(left + next() * (right - left));
		const y = Math.round(top + next() * (bottom - top));
		return { colour: FLOWER_COLOURS[index % 3], key: `${x}-${y}`, x, y };
	});
}

const FLOWERS = [
	...flowers(22, 31, [262, 368], [540, 404]),
	...flowers(16, 37, [1170, 360], [1420, 404]),
];

const MEADOW_TUFTS: Point[] = [
	[286, 372],
	[352, 392],
	[420, 368],
	[512, 384],
	[574, 372],
	[700, 380],
	[760, 366],
	[1186, 384],
	[1268, 370],
	[1336, 392],
	[1410, 376],
];
const FRONT_TUFTS = [
	18, 96, 170, 244, 330, 404, 486, 560, 652, 736, 834, 1166, 1240, 1322, 1398,
	1470, 1548,
];

/* ----------------------------------------------------------------- parts */

/** A spruce in tiers, drawn around the foot of its trunk; the lit half faces the sun. */
function Pine({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	const flip = x > SUN[0] ? -scale : scale;
	return (
		<g transform={`translate(${x} ${y}) scale(${flip} ${scale})`}>
			<rect fill="var(--vh-beam)" height="20" width="7" x="-3.5" y="-18" />
			<path
				d="M0-130l12 26H6l14 26h-8l16 30H18l16 30h-68l16-30h-10l16-30h-8l14-26h-6z"
				fill="var(--vh-pine-near)"
			/>
			<path
				d="M0-130l12 26H6l14 26h-8l16 30H18l16 30H0z"
				fill="var(--vh-pine-light)"
			/>
		</g>
	);
}

/** A birch with a round crown, standing on the middle of its trunk. */
function Birch({
	crown,
	scale = 1,
	x,
	y,
}: {
	crown: string;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M-3.5 0l1.5-74h4l1.5 74z" fill="var(--vh-birch)" />
			<path
				d="M-3-12h4v2h-4zM0-24h3v2H0zM-3-36h3v2h-3zM0-48h3v2H0zM-2-60h3v2h-3z"
				fill="var(--vh-birch-mark)"
			/>
			<path
				d="M0-52l-12-14M1-60l11-12"
				stroke="var(--vh-birch)"
				strokeWidth="2"
			/>
			<g fill={crown}>
				<circle cx="0" cy="-78" r="22" />
				<circle cx="-16" cy="-66" r="15" />
				<circle cx="16" cy="-64" r="16" />
				<circle cx="3" cy="-98" r="15" />
			</g>
			<path
				d="M-30-62a16 16 0 0 0 30 6 16 16 0 0 0 31-6 16 16 0 0 1-31 14 16 16 0 0 1-30-14z"
				fill="var(--vh-shade)"
				opacity="0.2"
			/>
		</g>
	);
}

/** A grey boulder with moss on its crown. */
function Rock({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M-24 0l4-14 12-9 15 2 11 10 4 11z" fill="var(--vh-stone)" />
			<path d="M7-21l11 10 4 11H6l-2-12z" fill="var(--vh-stone-dark)" />
			<path d="M-20-14l12-9 15 2-6 5-12-1z" fill="var(--vh-moss)" />
		</g>
	);
}

/** A tuft of grass. */
function Tuft({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<path
			d="M-9 0l-2-9 5 5 0-12 4 11 2-14 3 13 4-10 0 9 5-6-2 13z"
			fill={fill}
			transform={`translate(${x} ${y})`}
		/>
	);
}

/** A round wooden shield with an iron boss, around its middle. */
function Shield({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<g>
			<circle
				cx={x}
				cy={y}
				fill={fill}
				r="7.5"
				stroke="var(--vh-ship)"
				strokeWidth="1.2"
			/>
			<circle cx={x} cy={y} fill="var(--vh-ship)" r="2" />
		</g>
	);
}

/** One curtain of the northern lights; it only shows at night. */
function Aurora({
	className,
	curtain,
}: {
	className?: string;
	curtain: ReturnType<typeof aurora>;
}) {
	return (
		<g className={className}>
			<path d={curtain.veil} fill="var(--vh-aurora-b)" />
			<path d={curtain.body} fill="var(--vh-aurora-b)" />
			<path d={curtain.rays} fill="var(--vh-aurora-c)" />
			<path d={curtain.core} fill="var(--vh-aurora-a)" />
			<path d={curtain.hem} fill="var(--vh-aurora-glint)" />
		</g>
	);
}

/** A long flat cloud, as a bar with a shorter bar beneath it. */
function Cloud({ w, x, y }: { w: number; x: number; y: number }) {
	return (
		<g fill="var(--vh-cloud)">
			<rect height="8" rx="4" width={w} x={x} y={y} />
			<rect
				height="6"
				rx="3"
				width={Math.round(w * 0.5)}
				x={x + Math.round(w * 0.3)}
				y={y + 13}
			/>
		</g>
	);
}

export function FjordScene() {
	return (
		<>
			{/* Stars, the high fold of the aurora, clouds and birds, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--vh-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<Aurora className="game-drift" curtain={HIGH_AURORA} />
				<Cloud w={240} x={1060} y={110} />
				<Cloud w={180} x={1360} y={206} />
				<Cloud w={140} x={880} y={268} />
				<path
					d="M1220 160q5-5 10 0q5-5 10 0M1252 176q4-4 8 0q4-4 8 0M1196 182q4-4 8 0q4-4 8 0"
					fill="none"
					stroke="var(--vh-bird)"
					strokeLinecap="round"
					strokeWidth="1.8"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, the aurora, the sun or the moon, and birds. */}
				<g fill="var(--vh-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<Aurora curtain={LOW_AURORA} />
				<Cloud w={200} x={300} y={150} />
				<Cloud w={170} x={1180} y={92} />
				<circle cx={SUN[0]} cy={SUN[1]} fill="var(--vh-sun-halo)" r="70" />
				<circle cx={SUN[0]} cy={SUN[1]} fill="var(--vh-sun)" r="38" />
				<path
					d="M930 150q5-5 10 0q5-5 10 0M956 136q4-4 8 0q4-4 8 0M1010 162q4-4 8 0q4-4 8 0"
					fill="none"
					stroke="var(--vh-bird)"
					strokeLinecap="round"
					strokeWidth="1.8"
				/>

				{/* The far ranges, snow on their summits, half lost in mist. */}
				<path d={ridge(FAR)} fill="var(--vh-peak-far)" />
				<path d={facets(FAR)} fill="var(--vh-shade)" opacity="0.1" />
				<path d={snowCaps(FAR, 200, 22)} fill="var(--vh-snow)" />
				<g className="game-drift" fill="var(--vh-mist)">
					<rect height="12" rx="6" width="560" x="420" y="246" />
					<rect height="9" rx="4.5" width="300" x="1040" y="232" />
					<rect height="9" rx="4.5" width="260" x="120" y="222" />
				</g>
				<path
					d={SHORE_TREES}
					fill="var(--vh-tree)"
					style={{ opacity: "var(--vh-tree-opacity)" }}
				/>

				<path d={ridge(MID_LEFT)} fill="var(--vh-peak-mid)" />
				<path d={ridge(MID_RIGHT)} fill="var(--vh-peak-mid)" />
				<path
					d={facets(MID_LEFT) + facets(MID_RIGHT)}
					fill="var(--vh-shade)"
					opacity="0.12"
				/>
				<path
					d={snowCaps(MID_LEFT, 190, 16) + snowCaps(MID_RIGHT, 190, 16)}
					fill="var(--vh-snow)"
				/>
				<g fill="var(--vh-mist)">
					<rect height="10" rx="5" width="420" x="200" y="262" />
					<rect height="10" rx="5" width="380" x="1020" y="258" />
					<rect height="6" rx="3" width="300" x="560" y="276" />
				</g>

				{/* The fjord walls, forested down to the water, and a waterfall. */}
				<path d={ridge(NEAR_LEFT)} fill="var(--vh-peak-near)" />
				<path d={ridge(NEAR_RIGHT)} fill="var(--vh-peak-near)" />
				<path
					d={facets(NEAR_LEFT) + facets(NEAR_RIGHT)}
					fill="var(--vh-shade)"
					opacity="0.14"
				/>
				<path
					d={snowCaps(NEAR_LEFT, 185, 12) + snowCaps(NEAR_RIGHT, 185, 12)}
					fill="var(--vh-snow)"
				/>
				<path
					d="M1441 200c-2 30 2 56 0 84"
					fill="none"
					stroke="var(--vh-water-light)"
					strokeLinecap="round"
					strokeWidth="4"
				/>
				<path d={BACK_TREES} fill="var(--vh-pine)" opacity="0.75" />
				<path d={FRONT_TREES} fill="var(--vh-pine)" />

				{/* The water, the walls mirrored in it, and the light lying on it. */}
				<rect
					fill="var(--vh-water)"
					height={440 - HORIZON}
					width="1600"
					y={HORIZON}
				/>
				<g fill="var(--vh-reflect)" opacity="0.3" transform={MIRROR}>
					<path d={ridge(MID_LEFT)} />
					<path d={ridge(MID_RIGHT)} />
					<path d={ridge(NEAR_LEFT)} />
					<path d={ridge(NEAR_RIGHT)} />
				</g>
				<path d={FRONT_TREES} fill="var(--vh-reflect)" transform={MIRROR} />
				<rect
					fill="var(--vh-water-light)"
					height="2.5"
					width="1600"
					y={HORIZON}
				/>
				<path
					d="M120 304h40M230 316h28M470 298h44M540 312h30M1130 300h36M1190 314h48M1330 302h30M1420 318h44M1520 306h34"
					stroke="var(--vh-water-light)"
					strokeLinecap="round"
					strokeWidth="2.5"
				/>
				<path
					d="M780 294h80M794 302h52M772 310h96M800 318h40M786 326h68M806 334h28"
					stroke="var(--vh-glint)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* The longship, moored behind the pier. */}
				<g transform="translate(982 372)">
					<path
						d="M-82 6h164M-62 13h124M-40 20h80"
						opacity="0.5"
						stroke="var(--vh-reflect)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
					<path
						d="M0-150L-88-24M0-150L86-24M0-150l-56 14M0-150l56 14"
						fill="none"
						stroke="var(--vh-ship)"
						strokeWidth="1.2"
					/>
					<rect
						fill="var(--vh-ship)"
						height="128"
						width="5"
						x="-2.5"
						y="-152"
					/>
					<path d="M-56-136H56L60-60Q0-48-60-60z" fill="var(--vh-sail)" />
					<path d={SAIL_STRIPES} fill="var(--vh-sail-stripe)" />
					<path d="M-56-136H56v7H-56z" fill="var(--vh-ship)" opacity="0.18" />
					<rect
						fill="var(--vh-beam)"
						height="5"
						rx="2.5"
						width="128"
						x="-64"
						y="-140"
					/>
					<path
						d="M-90-20c-14-18-14-44 0-52 10-6 18 4 10 10"
						fill="none"
						stroke="var(--vh-ship)"
						strokeLinecap="round"
						strokeWidth="7"
					/>
					<path
						d="M90-20c12-14 12-32 2-38-6-3-11 3-6 7"
						fill="none"
						stroke="var(--vh-ship)"
						strokeLinecap="round"
						strokeWidth="6"
					/>
					<path
						d="M-93-24C-85-4-66 4-44 4h88c22 0 41-8 49-28z"
						fill="var(--vh-ship)"
					/>
					<path
						d="M-84-12C-72-3-60 0-44 0h88c16 0 28-3 40-12"
						fill="none"
						opacity="0.55"
						stroke="var(--vh-wood)"
						strokeWidth="2"
					/>
					{SHIELDS.map((x, index) => (
						<Shield
							fill={index % 2 ? "var(--vh-shield-b)" : "var(--vh-shield-a)"}
							key={x}
							x={x}
							y={-21}
						/>
					))}
				</g>

				{/* The far shore on the right, with a rack of drying fish. */}
				<path
					d="M1596 440V322c-120-2-260 4-350 14-60 8-98 24-110 52-8 20-6 38-4 52z"
					fill="var(--vh-path)"
				/>
				<path
					d="M1600 440V326c-120-2-260 4-350 14-60 8-98 24-110 52-8 20-6 38-4 48z"
					fill="var(--vh-meadow)"
				/>
				<path
					d="M1600 440v-48c-140-8-300 0-420 8-20 10-34 24-40 40z"
					fill="var(--vh-meadow-dark)"
				/>
				<g transform="translate(1214 368)">
					<path
						d="M-34 0l10-44M-14 0l-10-44M14 0l10-44M34 0l-10-44M-30-40h60"
						stroke="var(--vh-beam)"
						strokeWidth="3"
					/>
					<path
						d="M-20-40v4l-3 4 3 14 3-14-3-4M-8-40v4l-3 4 3 14 3-14-3-4M4-40v4l-3 4 3 14 3-14-3-4M16-40v4l-3 4 3 14 3-14-3-4"
						fill="var(--vh-fish)"
						stroke="var(--vh-fish)"
						strokeLinejoin="round"
						strokeWidth="1.5"
					/>
				</g>

				{/* The near shore: a sandy edge, the meadow and the paths. */}
				<path
					d="M0 440V324c160-4 330 2 480 6 140 4 280 6 370 16 34 6 50 22 54 50 2 20-2 32-4 44z"
					fill="var(--vh-path)"
				/>
				<path
					d="M0 440V328c160-4 330 2 480 6 140 4 280 6 370 16 30 6 46 22 50 50 2 20-2 32-4 40z"
					fill="var(--vh-meadow)"
				/>
				<path
					d="M0 392v-36c80-18 190-22 290-8 50 8 90 22 112 34-122-4-262 0-402 10z"
					fill="var(--vh-meadow-light)"
				/>
				<path
					d="M0 440v-46c200-10 420 2 620-2 140-2 230 4 270 16 4 12 4 22 2 32z"
					fill="var(--vh-meadow-dark)"
				/>
				<path
					d="M624 356h18c6 30 28 58 66 84h-48c-26-26-38-54-36-84zM650 402c80-4 160-12 222-20l2 7c-62 10-142 18-218 22z"
					fill="var(--vh-path)"
				/>

				{/* The pier. */}
				<g>
					<path
						d={PIER_POSTS.map((x) => `M${x} 406h6`).join("")}
						opacity="0.5"
						stroke="var(--vh-reflect)"
						strokeWidth="2"
					/>
					<path
						d={PIER_POSTS.map((x) => `M${x} 376h6v28h-6z`).join("")}
						fill="var(--vh-wood-dark)"
					/>
					<rect fill="var(--vh-wood)" height="6" width="196" x="866" y="380" />
					<rect
						fill="var(--vh-beam)"
						height="3"
						opacity="0.5"
						width="196"
						x="866"
						y="386"
					/>
					<path
						d={Array.from(
							{ length: 16 },
							(_, index) => `M${878 + index * 12} 380v6`
						).join("")}
						opacity="0.5"
						stroke="var(--vh-wood-dark)"
						strokeWidth="1.2"
					/>
					<path
						d="M930 352q-6 14-10 24"
						fill="none"
						stroke="var(--vh-beam)"
						strokeWidth="1.5"
					/>
				</g>

				{/* The longhouse, smoke rising from the hole in its roof. */}
				<g>
					<path className="game-drift" d={SMOKE} fill="var(--vh-smoke)" />
					<ellipse
						cx="633"
						cy="360"
						fill="var(--vh-glow-spill)"
						rx="34"
						ry="7"
					/>
					<rect
						fill="var(--vh-stone-dark)"
						height="5"
						width="252"
						x="534"
						y="351"
					/>
					<rect fill="var(--vh-wood)" height="28" width="186" x="540" y="326" />
					<path
						d={WALL_PLANKS}
						opacity="0.5"
						stroke="var(--vh-wood-dark)"
						strokeWidth="1.5"
					/>
					<path d="M726 354V326l28-62 28 62v28z" fill="var(--vh-wood-dark)" />
					<path
						d={GABLE_PLANKS}
						opacity="0.5"
						stroke="var(--vh-beam)"
						strokeWidth="1.5"
					/>
					<rect fill="var(--vh-window)" height="8" width="12" x="748" y="334" />
					<path
						d="M540 326h4v28h-4zM598 326h4v28h-4zM664 326h4v28h-4zM722 326h4v28h-4zM780 326h2v28h-2z"
						fill="var(--vh-beam)"
					/>
					<rect
						fill="var(--vh-beam)"
						height="5"
						opacity="0.35"
						width="186"
						x="540"
						y="326"
					/>
					<path d="M528 326l28-62h198l-28 62z" fill="var(--vh-roof)" />
					<path d={SHINGLES} stroke="var(--vh-roof-dark)" strokeWidth="2" />
					<path d="M720 326l34-62 6 12-28 50z" fill="var(--vh-roof-dark)" />
					<rect fill="var(--vh-beam)" height="5" width="206" x="552" y="260" />
					<path d="M634 262v-6h14v6z" fill="var(--vh-beam)" />
					<path
						d="M724 330l36-80M784 330l-36-80M526 330l34-76M548 252l16 18"
						stroke="var(--vh-beam)"
						strokeLinecap="round"
						strokeWidth="5"
					/>
					<path
						d="M621 354v-17a12 7 0 0 1 24 0v17z"
						fill="var(--vh-window)"
						stroke="var(--vh-beam)"
						strokeWidth="3"
					/>
					<Shield fill="var(--vh-shield-b)" x={572} y={340} />
					<Shield fill="var(--vh-shield-a)" x={694} y={340} />
				</g>

				{/* A woodpile against the west end. */}
				<g>
					<rect
						fill="var(--vh-wood-dark)"
						height="16"
						width="32"
						x="498"
						y="340"
					/>
					<g fill="var(--vh-wood)">
						<circle cx="504" cy="350" r="4.5" />
						<circle cx="514" cy="350" r="4.5" />
						<circle cx="524" cy="350" r="4.5" />
						<circle cx="509" cy="342" r="4.5" />
						<circle cx="519" cy="342" r="4.5" />
					</g>
					<g fill="var(--vh-wood-dark)">
						<circle cx="504" cy="350" r="1.5" />
						<circle cx="514" cy="350" r="1.5" />
						<circle cx="524" cy="350" r="1.5" />
						<circle cx="509" cy="342" r="1.5" />
						<circle cx="519" cy="342" r="1.5" />
					</g>
				</g>

				{/* The standing stone, its carving lit at night. */}
				<g transform="translate(452 386) scale(1.1)">
					<ellipse cy="-30" fill="var(--vh-mark-halo)" rx="34" ry="40" />
					<ellipse cy="0" fill="var(--vh-moss)" rx="24" ry="4" />
					<path
						d="M-17 0c-3-20 0-44 11-56 8-6 18-2 22 10 4 16 4 32 2 46z"
						fill="var(--vh-stone)"
					/>
					<path
						d="M6-58c6 2 9 8 10 12 4 16 4 32 2 46H6c4-20 4-40 0-58z"
						fill="var(--vh-stone-dark)"
					/>
					<path
						d="M-12-40c2-8 6-14 12-16-2 6-8 12-12 16z"
						fill="var(--vh-moss)"
					/>
					<path
						d="M-7-5c-6-16-4-34 6-40 9 6 10 24 4 40M-3-34l3-5 3 5M-4-25h7M-1-19v8"
						fill="none"
						stroke="var(--vh-mark)"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="2.2"
					/>
				</g>

				{/* The campfire, with a log to sit on. */}
				<g transform="translate(820 380)">
					<circle fill="var(--vh-fire-glow)" r="40" />
					<g className="game-drift" fill="var(--vh-smoke)" opacity="0.6">
						<circle cx="4" cy="-38" r="4" />
						<circle cx="10" cy="-52" r="6" />
						<circle cx="20" cy="-70" r="8" />
					</g>
					<path
						d="M-14 2l28-8M14 2l-28-8"
						stroke="var(--vh-wood-dark)"
						strokeLinecap="round"
						strokeWidth="5"
					/>
					<path
						d="M-9-2c-5-10 4-14 3-25 8 6 6 12 9 16 2-4 2-7 1-10 7 7 8 13 4 19z"
						fill="var(--vh-fire)"
					/>
					<path
						d="M-4-2c-2-6 2-8 3-13 4 4 6 8 3 13z"
						fill="var(--vh-fire-core)"
					/>
					<g className="game-pulse" fill="var(--vh-fire-core)">
						<circle cx="-6" cy="-34" r="1.4" />
						<circle cx="6" cy="-42" r="1.2" />
						<circle cx="-1" cy="-50" r="1" />
					</g>
					<g fill="var(--vh-stone-dark)">
						<ellipse cx="-15" cy="3" rx="5" ry="3" />
						<ellipse cx="15" cy="3" rx="5" ry="3" />
						<ellipse cx="0" cy="5" rx="6" ry="3" />
					</g>
					<rect
						fill="var(--vh-wood-dark)"
						height="8"
						rx="4"
						width="30"
						x="26"
						y="2"
					/>
					<ellipse cx="54" cy="6" fill="var(--vh-wood)" rx="3" ry="4" />
				</g>

				{/* Trees and rocks along both shores. */}
				<Birch crown="var(--vh-leaf-light)" scale={0.8} x={318} y={358} />
				<Birch crown="var(--vh-leaf)" x={378} y={364} />
				<Birch crown="var(--vh-leaf-light)" scale={0.9} x={1272} y={360} />
				<Pine scale={1.7} x={34} y={352} />
				<Pine scale={1.15} x={112} y={356} />
				<Pine scale={1.45} x={190} y={354} />
				<Pine scale={0.95} x={254} y={358} />
				<Pine scale={1.1} x={1318} y={354} />
				<Pine scale={1.65} x={1384} y={350} />
				<Pine scale={1.2} x={1460} y={352} />
				<Pine scale={1.75} x={1530} y={348} />
				<Pine scale={1.15} x={1594} y={352} />
				<Rock x={222} y={392} />
				<Rock scale={0.7} x={540} y={392} />
				<Rock scale={1.2} x={1168} y={396} />
				<Rock scale={0.8} x={1440} y={398} />

				<g>
					{FLOWERS.map(({ colour, key, x, y }) => (
						<circle
							cx={x}
							cy={y}
							fill={`var(--vh-flower-${colour})`}
							key={key}
							r="2"
						/>
					))}
				</g>
				{MEADOW_TUFTS.map(([x, y]) => (
					<Tuft fill="var(--vh-grass-light)" key={x} x={x} y={y} />
				))}

				{/* Up front: a dark grassy bank. */}
				<path
					d="M0 440v-22c120-6 240 2 380-2s260-4 380 2 240 4 360-2 280-4 480 2v22z"
					fill="var(--vh-grass)"
				/>
				{FRONT_TUFTS.map((x) => (
					<Tuft fill="var(--vh-grass)" key={x} x={x} y={420} />
				))}
			</svg>
		</>
	);
}
