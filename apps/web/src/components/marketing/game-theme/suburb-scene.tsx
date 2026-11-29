/**
 * The backdrop of the Project Zomboid page: an original flat illustration of a
 * quiet small-town street in the fall, some weeks after everyone left. Clapboard
 * houses stand with boarded windows behind a picket fence and lawns gone to
 * seed, a water tower rises over the roofs, and a station wagon sits in the
 * road on a flat tyre. One house is still lived in: smoke from the chimney, a
 * lantern in an upstairs window, a porch light and a hand-painted sign on the
 * fence. Colours are CSS variables (`--pz-*` in themes/project-zomboid.css) for
 * an overcast afternoon and for night.
 */

/** Where the back yards meet the far trees. */
const HORIZON = 302;
/** The line the houses stand on. */
const YARD = 324;
/** The foot of the picket fence. */
const FENCE = 346;
/** Sidewalk, curb and the road below it. */
const WALK = 348;
const ROAD = 362;
const VERGE = 412;

/** Park and Miller's generator: exact in doubles, the same in every engine. */
function random(seed: number) {
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

/** Repeatable scatter of points, so the server and the browser draw the same. */
function scatter(
	count: number,
	seed: number,
	[left, right]: [number, number],
	[top, bottom]: [number, number]
) {
	const next = random(seed);
	return Array.from({ length: count }, (_, index) => {
		const x = Math.round(left + next() * (right - left));
		const y = Math.round(top + next() * (bottom - top));
		return { index, key: `${x}-${y}-${index}`, roll: next(), x, y };
	});
}

const HIGH_STARS = scatter(56, 11, [0, 1600], [8, 430]);
const LOW_STARS = scatter(30, 29, [560, 1600], [10, 210]);

type Leaf = "mustard" | "olive" | "orange" | "rust";
const LEAVES: Leaf[] = ["mustard", "rust", "orange", "olive"];

/** Fallen leaves, each lying at its own angle. */
function litter(
	count: number,
	seed: number,
	xs: [number, number],
	ys: [number, number]
) {
	return scatter(count, seed, xs, ys).map(({ key, roll, x, y }) => ({
		key,
		leaf: LEAVES[Math.floor(roll * 4)],
		tilt: Math.round(roll * 720) % 180,
		x,
		y,
	}));
}
const YARD_LEAVES = litter(70, 41, [0, 1600], [YARD + 4, FENCE - 2]);
const GUTTER_LEAVES = litter(26, 53, [0, 1600], [ROAD + 2, ROAD + 9]);
const VERGE_LEAVES = litter(30, 67, [0, 1600], [VERGE + 4, 436]);

/** Leaves on their way down, each with its own start in the fall. */
const FALLING = scatter(22, 83, [480, 1580], [150, 320]).map(
	({ index, key, roll, x, y }) => ({
		delay: -Math.round(roll * 90) / 10,
		key,
		leaf: LEAVES[index % 4],
		tilt: Math.round(roll * 360),
		x,
		y,
	})
);

/** The far woods: a row of rounded crowns, built from a fixed roll. */
function treeline(seed: number, base: number, low: number, high: number) {
	const next = random(seed);
	const bumps = Array.from({ length: 40 }, () =>
		Math.round(low + next() * (high - low))
	);
	return `M0 ${base}${bumps.map((h) => `a20 ${h} 0 0 1 40 0`).join("")}V${HORIZON + 8}H0z`;
}
const WOODS_FAR = treeline(5, HORIZON - 8, 14, 30);
const WOODS_NEAR = treeline(17, HORIZON, 8, 20);

/** The power line between two poles behind the houses, and where it sags. */
const WIRE_FROM: [number, number] = [600, 178];
const WIRE_TO: [number, number] = [1228, 178];
const WIRE_SAG = 28;
const wireAt = (x: number) => {
	const t = (x - WIRE_FROM[0]) / (WIRE_TO[0] - WIRE_FROM[0]);
	return Math.round((WIRE_FROM[1] + 4 * t * (1 - t) * WIRE_SAG) * 10) / 10;
};
const WIRE = `M${WIRE_FROM[0]} ${WIRE_FROM[1]}Q${(WIRE_FROM[0] + WIRE_TO[0]) / 2} ${WIRE_FROM[1] + WIRE_SAG * 2} ${WIRE_TO[0]} ${WIRE_TO[1]}`;
const CROWS: { flip?: boolean; x: number }[] = [
	{ x: 922 },
	{ flip: true, x: 944 },
	{ x: 990 },
];

/** Horizontal siding boards across a wall. */
function siding(x: number, top: number, w: number, h: number) {
	return Array.from(
		{ length: Math.floor(h / 8) },
		(_, index) => `M${x} ${top + 8 * (index + 1)}h${w}`
	).join("");
}

/** Pickets from one post to the next, leaving out the ones that fell. */
function pickets(from: number, to: number, missing: number[] = []) {
	const count = Math.floor((to - from) / 11);
	return Array.from({ length: count }, (_, index) => index)
		.filter((index) => !missing.includes(index))
		.map((index) => `M${from + index * 11} ${FENCE}v-19l3-4 3 4v19z`)
		.join("");
}

/** Long grass along a line: tufts of mixed height, scattered by a fixed roll. */
function grass(count: number, seed: number, y: number, tall: number) {
	return scatter(count, seed, [0, 1600], [0, 1])
		.map(({ roll, x }) => {
			const h = Math.round(tall * (0.6 + roll)) + 6;
			const lean = roll < 0.5 ? -2 : 2;
			return `M${x - 8} ${y}l${lean - 3}-${h} 6 ${h - 5} 3-${h + 7} 4 ${h + 5} 4-${h - 2} 3 ${h - 1} ${lean + 4}-${h - 6} 1 ${h - 6}z`;
		})
		.join("");
}

type Tone = "cream" | "mustard" | "olive" | "rust" | "teal";

/** A clapboard house with a gable or hip roof, standing on the yard line. */
function House({
	chimney,
	h,
	hip,
	roof,
	tone,
	w,
	x,
}: {
	chimney?: number;
	h: number;
	hip?: boolean;
	roof: number;
	tone: Tone;
	w: number;
	x: number;
}) {
	const top = YARD - h;
	const mid = x + w / 2;
	const ridge = hip ? w * 0.28 : 0;
	const eave = w / 2 + 12;
	const outline = hip
		? `M${x - 12} ${top}L${x + ridge} ${top - roof}H${x + w - ridge}L${x + w + 12} ${top}`
		: `M${x - 12} ${top}L${mid} ${top - roof}L${x + w + 12} ${top}`;
	const courses = Array.from({ length: Math.floor(roof / 7) }, (_, index) => {
		const y = top - roof + 7 * (index + 1);
		const share = (y - top + roof) / roof;
		const reach = hip
			? w / 2 - ridge + (eave - (w / 2 - ridge)) * share
			: eave * share;
		return `M${Math.round(mid - reach)} ${y}H${Math.round(mid + reach)}`;
	}).join("");
	return (
		<g>
			{chimney === undefined ? null : (
				<g>
					<rect
						fill="var(--pz-brick)"
						height={roof + 10}
						width="16"
						x={chimney}
						y={top - roof - 2}
					/>
					<rect
						fill="var(--pz-brick-dark)"
						height="5"
						width="20"
						x={chimney - 2}
						y={top - roof - 4}
					/>
				</g>
			)}
			<rect fill={`var(--pz-${tone})`} height={h} width={w} x={x} y={top} />
			<path
				d={siding(x, top, w, h)}
				stroke={`var(--pz-${tone}-shade)`}
				strokeWidth="1.4"
			/>
			<rect
				fill={`var(--pz-${tone}-shade)`}
				height="6"
				width={w}
				x={x}
				y={top}
			/>
			<path
				d={`M${x} ${top}v${h}M${x + w} ${top}v${h}`}
				stroke="var(--pz-trim)"
				strokeWidth="3"
			/>
			<path d={`${outline}z`} fill="var(--pz-roof)" />
			<path d={courses} stroke="var(--pz-roof-line)" strokeWidth="1.2" />
			<path
				d={outline}
				fill="none"
				stroke="var(--pz-trim)"
				strokeLinejoin="round"
				strokeWidth="2.5"
			/>
		</g>
	);
}

type Pane = "boarded" | "dark" | "lit" | "sheet";

/** A sash window in a white frame: empty, boarded over, sheeted, or lit. */
function Window({
	h = 28,
	state,
	w = 22,
	x,
	y,
}: {
	h?: number;
	state: Pane;
	w?: number;
	x: number;
	y: number;
}) {
	return (
		<g>
			{state === "lit" ? (
				<ellipse
					cx={x + w / 2}
					cy={y + h / 2}
					fill="var(--pz-glow-halo)"
					rx={w * 1.7}
					ry={h * 1.3}
				/>
			) : null}
			<rect
				fill="var(--pz-trim)"
				height={h + 6}
				width={w + 6}
				x={x - 3}
				y={y - 3}
			/>
			<rect
				fill={state === "lit" ? "var(--pz-glow)" : "var(--pz-window)"}
				height={h}
				width={w}
				x={x}
				y={y}
			/>
			{state === "dark" ? (
				<path
					d={`M${x} ${y}h${w * 0.42}q-4 ${h * 0.5} 0 ${h}H${x}z`}
					fill="var(--pz-curtain)"
				/>
			) : null}
			{state === "dark" || state === "lit" ? (
				<path
					d={`M${x + w / 2} ${y}v${h}M${x} ${y + h / 2}h${w}`}
					stroke="var(--pz-trim)"
					strokeWidth="2"
				/>
			) : null}
			{state === "boarded" ? (
				<g>
					<path
						d={`M${x - 5} ${y + 6}L${x + w + 5} ${y + h * 0.32}M${x - 5} ${y + h * 0.74}L${x + w + 5} ${y + h * 0.52}`}
						stroke="var(--pz-board)"
						strokeWidth="6"
					/>
					<path
						d={`M${x - 5} ${y + h * 0.95}L${x + w + 5} ${y + h * 0.88}`}
						stroke="var(--pz-board-dark)"
						strokeWidth="5"
					/>
				</g>
			) : null}
			{state === "sheet" ? (
				<g>
					<rect
						fill="var(--pz-board)"
						height={h + 8}
						width={w + 8}
						x={x - 4}
						y={y - 4}
					/>
					<path
						d={`M${x + w * 0.35} ${y - 4}v${h + 8}M${x + w * 0.7} ${y - 4}v${h + 8}`}
						stroke="var(--pz-board-dark)"
						strokeWidth="1"
					/>
					<g fill="var(--pz-ink)">
						<circle cx={x - 1} cy={y - 1} r="1.2" />
						<circle cx={x + w + 1} cy={y - 1} r="1.2" />
						<circle cx={x - 1} cy={y + h + 1} r="1.2" />
						<circle cx={x + w + 1} cy={y + h + 1} r="1.2" />
					</g>
				</g>
			) : null}
			<rect
				fill="var(--pz-trim)"
				height="4"
				width={w + 10}
				x={x - 5}
				y={y + h + 2}
			/>
		</g>
	);
}

/** A front door with a small pane, standing on the yard line. */
function Door({ boarded, x }: { boarded?: boolean; x: number }) {
	return (
		<g>
			<rect
				fill="var(--pz-trim)"
				height="44"
				width="30"
				x={x - 3}
				y={YARD - 44}
			/>
			<rect fill="var(--pz-door)" height="40" width="24" x={x} y={YARD - 40} />
			<rect
				fill="var(--pz-window)"
				height="9"
				width="14"
				x={x + 5}
				y={YARD - 35}
			/>
			{boarded ? (
				<path
					d={`M${x - 4} ${YARD - 34}L${x + 28} ${YARD - 14}M${x + 28} ${YARD - 34}L${x - 4} ${YARD - 14}`}
					stroke="var(--pz-board)"
					strokeWidth="5"
				/>
			) : null}
		</g>
	);
}

/** An autumn tree, drawn around the foot of its trunk. */
function Tree({
	leaves: [a, b, c],
	scale = 1,
	x,
	y,
}: {
	leaves: [Leaf, Leaf, Leaf];
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<ellipse cx="4" cy="1" fill={`var(--pz-leaf-${a})`} rx="46" ry="4" />
			<path
				d="M-6 0L-3-62-18-90l4-2 13 22 1-30h5l-1 32 15-22 4 3L5-56 6 0z"
				fill="var(--pz-trunk)"
			/>
			<circle cx="-30" cy="-100" fill={`var(--pz-leaf-${a})`} r="27" />
			<circle cx="27" cy="-102" fill={`var(--pz-leaf-${b})`} r="29" />
			<circle cx="-2" cy="-128" fill={`var(--pz-leaf-${c})`} r="31" />
			<circle cx="-8" cy="-94" fill={`var(--pz-leaf-${b})`} r="21" />
			<circle cx="20" cy="-138" fill={`var(--pz-leaf-${a})`} r="17" />
			<path
				d="M-30-118a14 14 0 0 1 14-10M-16-142a16 16 0 0 1 14-12M18-118a12 12 0 0 1 14-6"
				fill="none"
				stroke="var(--pz-shine)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<path
				d="M-44-84l-14-10M36-80l14-14M-12-158l-6-10M10-82l4 10"
				stroke="var(--pz-trunk)"
				strokeLinecap="round"
				strokeWidth="2.5"
			/>
		</g>
	);
}

/** A tree that has already dropped every leaf. */
function BareTree({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g
			fill="none"
			stroke="var(--pz-trunk)"
			strokeLinecap="round"
			transform={`translate(${x} ${y}) scale(${scale})`}
		>
			<path d="M0 0V-70" strokeWidth="7" />
			<path
				d="M0-56L-28-96M0-66L22-104M0-70V-128M-14-76L-40-82"
				strokeWidth="4"
			/>
			<path
				d="M-28-96l-6-22M-28-96l-18-8M22-104l-4-24M22-104l18-10M0-128l-10-16M0-128l12-14M-40-82l-10-12M8-100l-12-14"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A crow on the wire, its feet at the given point. */
function Crow({ flip, x, y }: { flip?: boolean; x: number; y: number }) {
	return (
		<g
			fill="var(--pz-crow)"
			transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}
		>
			<path d="M-1 0v-4M2 0v-4" stroke="var(--pz-crow)" strokeWidth="1" />
			<ellipse cx="0" cy="-8" rx="6" ry="4.2" />
			<circle cx="5" cy="-12" r="3" />
			<path d="M7.5-13l4 1.2-4 1.2zM-5-7l-8 4 2-6z" />
		</g>
	);
}

/** A low, flat bank of overcast cloud. */
function CloudBank({ w, x, y }: { w: number; x: number; y: number }) {
	return (
		<g>
			<rect fill="var(--pz-cloud)" height="22" rx="11" width={w} x={x} y={y} />
			<circle cx={x + w * 0.3} cy={y + 2} fill="var(--pz-cloud)" r="16" />
			<circle cx={x + w * 0.52} cy={y - 2} fill="var(--pz-cloud)" r="22" />
			<circle cx={x + w * 0.74} cy={y + 4} fill="var(--pz-cloud)" r="14" />
			<rect
				fill="var(--pz-cloud-shade)"
				height="7"
				rx="3.5"
				width={w * 0.8}
				x={x + w * 0.12}
				y={y + 17}
			/>
		</g>
	);
}

/** A leaf, on the ground or in the air, drawn around its middle. */
function LeafShape({ leaf, tilt }: { leaf: Leaf; tilt: number }) {
	return (
		<path
			d="M0-4C3-2 3 2 0 4-3 2-3-2 0-4z"
			fill={`var(--pz-leaf-${leaf})`}
			transform={`rotate(${tilt})`}
		/>
	);
}

/** A run of fallen leaves. */
function Litter({ leaves }: { leaves: typeof YARD_LEAVES }) {
	return (
		<g>
			{leaves.map(({ key, leaf, tilt, x, y }) => (
				<g key={key} transform={`translate(${x} ${y})`}>
					<LeafShape leaf={leaf} tilt={tilt} />
				</g>
			))}
		</g>
	);
}

/** "KEEP OUT", painted by hand in strokes, one letter after the next. */
const SIGN_LETTERS = [
	"M0 0v12M8 0L1 6l7 6",
	"M11 0v12M11 0h7M11 6h5M11 12h7",
	"M21 0v12M21 0h7M21 6h5M21 12h7",
	"M31 12V0h5a3 3 0 0 1 0 6h-5",
	"M51 0a4 6 0 1 0 0.1 0z",
	"M60 0v8a3.5 3.5 0 0 0 7 0V0",
	"M70 0h9M74.5 0v12",
].join("");

export function SuburbScene() {
	return (
		<>
			{/* High sky: stars, cloud banks and a skein of geese, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--pz-star)">
					{HIGH_STARS.map(({ key, roll, x, y }) => (
						<circle cx={x} cy={y} key={key} r={roll < 0.2 ? 1.7 : 1} />
					))}
				</g>
				<CloudBank w={260} x={1020} y={84} />
				<CloudBank w={200} x={1330} y={200} />
				<CloudBank w={150} x={860} y={250} />
				<path
					d="M1250 140l7-5 7 5M1266 150l7-5 7 5M1282 160l7-5 7 5M1240 156l7-5 7 5M1226 170l7-5 7 5"
					fill="none"
					stroke="var(--pz-bird)"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="1.8"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky over the street: low stars, the moon, low cloud. */}
				<g fill="var(--pz-star)">
					{LOW_STARS.map(({ key, roll, x, y }) => (
						<circle cx={x} cy={y} key={key} r={roll < 0.25 ? 1.6 : 1} />
					))}
				</g>
				<circle cx="1062" cy="136" fill="var(--pz-moon-halo)" r="38" />
				<circle cx="1062" cy="136" fill="var(--pz-moon)" r="22" />
				<g fill="var(--pz-moon-mark)">
					<circle cx="1054" cy="129" r="4.5" />
					<circle cx="1070" cy="143" r="3.2" />
					<circle cx="1056" cy="145" r="2.3" />
				</g>
				<CloudBank w={240} x={1240} y={150} />
				<CloudBank w={180} x={60} y={226} />

				{/* The far woods. */}
				<path d={WOODS_FAR} fill="var(--pz-woods-far)" />
				<path d={WOODS_NEAR} fill="var(--pz-woods)" />

				{/* The water tower over the roofs. */}
				<g>
					<path
						d="M922 166L906 304M998 166L1014 304M946 170L942 304M974 170L978 304"
						stroke="var(--pz-tower-leg)"
						strokeWidth="4"
					/>
					<path
						d="M920 200L976 240M1000 200L944 240M916 240L978 282M1004 240L942 282M916 240h88M912 282h96"
						stroke="var(--pz-tower-leg)"
						strokeWidth="1.6"
					/>
					<rect
						fill="var(--pz-tower-leg)"
						height="134"
						width="6"
						x="957"
						y="170"
					/>
					<path d="M912 158Q960 178 1008 158z" fill="var(--pz-tower-dark)" />
					<rect fill="var(--pz-tower)" height="48" width="96" x="912" y="112" />
					<rect
						fill="var(--pz-tower-light)"
						height="16"
						width="96"
						x="912"
						y="126"
					/>
					<rect
						fill="var(--pz-tower-dark)"
						height="48"
						width="18"
						x="990"
						y="112"
					/>
					<path
						d="M926 142v12M934 142v6M968 142v16M984 142v8"
						stroke="var(--pz-rust-stain)"
						strokeLinecap="round"
						strokeWidth="2.5"
					/>
					<path d="M904 114L960 88L1016 114z" fill="var(--pz-tower-dark)" />
					<path
						d="M906 160h108M910 160v-8M930 160v-8M950 160v-8M970 160v-8M990 160v-8M1010 160v-8M906 152h108"
						stroke="var(--pz-tower-leg)"
						strokeWidth="1.5"
					/>
					<path
						d="M1002 160v144M1010 160v144M1002 176h8M1002 192h8M1002 208h8M1002 224h8M1002 240h8M1002 256h8M1002 272h8M1002 288h8"
						stroke="var(--pz-tower-leg)"
						strokeWidth="1.2"
					/>
				</g>

				{/* The power line behind the houses, with crows on it. */}
				<g fill="none" stroke="var(--pz-pole)">
					<path d="M600 304V168M1228 304V168" strokeWidth="5" />
					<path d="M584 178h32M1212 178h32" strokeWidth="3" />
					<path d="M600 186L566 304" strokeWidth="1.2" />
				</g>
				<path
					d={`${WIRE}M1228 178Q1414 222 1600 190`}
					fill="none"
					stroke="var(--pz-wire)"
					strokeWidth="1.3"
				/>
				{CROWS.map(({ flip, x }) => (
					<Crow flip={flip} key={x} x={x} y={wireAt(x)} />
				))}

				{/* The yards. */}
				<rect
					fill="var(--pz-lawn-far)"
					height={WALK - HORIZON}
					width="1600"
					y={HORIZON}
				/>
				<rect
					fill="var(--pz-lawn)"
					height={WALK - YARD}
					width="1600"
					y={YARD}
				/>

				{/* Trees in the back yards. */}
				<BareTree scale={0.85} x={358} y={316} />
				<Tree
					leaves={["olive", "mustard", "olive"]}
					scale={0.7}
					x={1196}
					y={308}
				/>
				<Tree
					leaves={["rust", "orange", "rust"]}
					scale={0.62}
					x={652}
					y={306}
				/>

				{/* A ranch house with a hedge gone wild. */}
				<House h={58} hip roof={24} tone="teal" w={210} x={120} />
				<Window h={24} state="sheet" w={44} x={140} y={280} />
				<Door x={202} />
				<Window h={24} state="dark" x={248} y={280} />
				<Window h={24} state="boarded" x={292} y={280} />

				{/* A storey and a half in mustard, boarded up. */}
				<House chimney={410} h={92} roof={38} tone="mustard" w={170} x={390} />
				<path d="M466 222l9-8 9 8z" fill="var(--pz-window)" />
				<Window h={22} state="dark" x={412} y={246} />
				<Window h={22} state="boarded" x={516} y={246} />
				<Window h={26} state="boarded" x={412} y={284} />
				<Door boarded x={464} />
				<Window h={26} state="sheet" x={516} y={284} />

				{/* The olive house past the safehouse. */}
				<House h={104} roof={46} tone="olive" w={170} x={1010} />
				<circle cx="1095" cy="200" fill="var(--pz-window)" r="6" />
				<Window h={26} state="boarded" x={1032} y={234} />
				<Window h={26} state="dark" x={1136} y={234} />
				<Window h={26} state="dark" x={1032} y={280} />
				<Door x={1083} />
				<Window h={26} state="boarded" x={1136} y={280} />

				{/* A cream ranch house with its garage door stuck half open. */}
				<House h={60} hip roof={26} tone="cream" w={230} x={1250} />
				<Window h={24} state="dark" x={1270} y={280} />
				<Window h={24} state="boarded" x={1318} y={280} />
				<Door x={1360} />
				<rect fill="var(--pz-trim)" height="46" width="80" x="1396" y="278" />
				<rect fill="var(--pz-garage)" height="28" width="72" x="1400" y="282" />
				<path
					d="M1400 289h72M1400 296h72M1400 303h72"
					stroke="var(--pz-cream-shade)"
					strokeWidth="1.2"
				/>
				<rect fill="var(--pz-window)" height="14" width="72" x="1400" y="310" />

				{/* The next house along, cut off by the edge. */}
				<House h={100} roof={44} tone="teal" w={180} x={1556} />
				<Window h={26} state="boarded" x={1580} y={238} />
				<Window h={26} state="dark" x={1580} y={282} />

				{/* The safehouse: lived in, sheeted below and lit above. */}
				<g>
					<House chimney={850} h={120} roof={52} tone="rust" w={220} x={680} />
					<g className="game-drift" fill="var(--pz-smoke)">
						<circle cx="860" cy="140" r="6" />
						<circle cx="866" cy="124" r="8" />
						<circle cx="876" cy="104" r="10" />
						<circle cx="890" cy="82" r="12" />
					</g>
					<g
						fill="none"
						stroke="var(--pz-pole)"
						strokeLinecap="round"
						strokeWidth="1.8"
					>
						<path d="M738 174V124" strokeWidth="2.4" />
						<path d="M724 132h28M727 142h22M730 152h16" />
					</g>
					<circle cx="790" cy="182" fill="var(--pz-trim)" r="10" />
					<circle cx="790" cy="182" fill="var(--pz-window)" r="7" />
					<Window state="dark" x={702} y={220} />
					<Window state="boarded" x={779} y={220} />
					<Window state="lit" x={856} y={220} />
					{/* The lantern on the sill, and the edge of a curtain. */}
					<g>
						<path d="M856 220h7q-3 14 0 28h-7z" fill="var(--pz-curtain-lit)" />
						<path
							d="M872 236a5 5 0 0 1 10 0"
							fill="none"
							stroke="var(--pz-lantern)"
							strokeWidth="1.6"
						/>
						<rect
							fill="var(--pz-lantern)"
							height="3"
							width="12"
							x="871"
							y="236"
						/>
						<rect
							fill="var(--pz-flame)"
							height="8"
							rx="2"
							width="8"
							x="873"
							y="239"
						/>
						<rect
							fill="var(--pz-lantern)"
							height="3"
							width="14"
							x="870"
							y="246"
						/>
					</g>

					{/* The porch, its rail, its steps and its light. */}
					<path d="M668 272l8-12h228l8 12z" fill="var(--pz-roof)" />
					<rect fill="var(--pz-trim)" height="4" width="244" x="668" y="270" />
					<Window h={26} state="sheet" x={700} y={282} />
					<Window h={26} state="sheet" x={852} y={282} />
					<Door x={778} />
					<rect
						fill="var(--pz-trim-shade)"
						height="8"
						width="248"
						x="666"
						y={YARD - 8}
					/>
					<path
						d={`M682 274V${YARD - 8}M742 274V${YARD - 8}M838 274V${YARD - 8}M898 274V${YARD - 8}`}
						stroke="var(--pz-trim)"
						strokeWidth="5"
					/>
					<path
						d="M684 296h56M684 310h56M840 296h56M840 310h56M694 296v14M706 296v14M718 296v14M730 296v14M850 296v14M862 296v14M874 296v14M886 296v14"
						stroke="var(--pz-trim)"
						strokeWidth="2"
					/>
					<path
						d={`M774 ${YARD}h32l4 6h-40zM770 ${YARD + 6}h40l4 6h-48z`}
						fill="var(--pz-trim-shade)"
					/>
					<g className="pz-flicker">
						<ellipse
							cx="816"
							cy="288"
							fill="var(--pz-porch-glow)"
							rx="40"
							ry="34"
						/>
						<circle cx="816" cy="288" fill="var(--pz-porch-light)" r="3.6" />
					</g>
					<path d="M812 282h8v3h-8z" fill="var(--pz-lantern)" />

					{/* A rain barrel at the corner. */}
					<rect
						fill="var(--pz-barrel)"
						height="26"
						rx="3"
						width="18"
						x="912"
						y={YARD - 26}
					/>
					<path
						d={`M912 ${YARD - 18}h18M912 ${YARD - 7}h18`}
						stroke="var(--pz-ink)"
						strokeOpacity="0.35"
						strokeWidth="2"
					/>
				</g>

				{/* Trees in the front yards. */}
				<Tree leaves={["mustard", "orange", "mustard"]} x={20} y={334} />
				<Tree
					leaves={["orange", "rust", "mustard"]}
					scale={0.95}
					x={604}
					y={330}
				/>
				<Tree
					leaves={["olive", "mustard", "orange"]}
					scale={0.82}
					x={960}
					y={330}
				/>
				<Tree
					leaves={["rust", "orange", "rust"]}
					scale={0.95}
					x={1212}
					y={332}
				/>
				<Tree
					leaves={["mustard", "rust", "mustard"]}
					scale={1.15}
					x={1516}
					y={338}
				/>

				{/* The hedge, the paths, fallen leaves and the overgrown grass. */}
				<path
					d="M110 340v-12q8-10 18-4 8-10 20-2 10-8 20 0 10-10 22-2 10-8 20 0 12-8 22 0 10-10 20-2 10-8 22 0 10-8 20 0 12-8 22 0v20z"
					fill="var(--pz-hedge)"
				/>
				<path
					d={`M776 ${YARD + 12}h28l4 ${WALK - YARD - 12}h-36z`}
					fill="var(--pz-walk)"
				/>
				<path
					d={`M1400 ${YARD}h72l10 ${WALK - YARD}h-92z`}
					fill="var(--pz-walk)"
				/>
				<Litter leaves={YARD_LEAVES} />
				<path d={grass(90, 3, FENCE, 9)} fill="var(--pz-grass)" />

				{/* The picket fence: broken in front of the mustard house, with the
				    safehouse gate left open. */}
				<g fill="var(--pz-trim)">
					<path
						d={`M372 ${FENCE - 14}h400v3H372zM372 ${FENCE - 6}h400v3H372zM810 ${FENCE - 14}h150v3H810zM810 ${FENCE - 6}h150v3H810zM1236 ${FENCE - 14}h250v3h-250zM1236 ${FENCE - 6}h250v3h-250z`}
						fill="var(--pz-trim-shade)"
					/>
					<path d={pickets(372, 772, [4, 5, 9, 13, 14, 15])} />
					<path d={pickets(810, 962)} />
					<path d={pickets(1236, 1490, [7, 8])} />
					<path
						d={`M806 ${FENCE}l18-6v-18l-18 6z`}
						fill="var(--pz-trim-shade)"
					/>
					<path
						d={`M418 ${FENCE + 1}v-19l3-4 3 4v19z`}
						transform={`rotate(-24 418 ${FENCE})`}
					/>
					<path
						d={`M528 ${FENCE + 1}v-19l3-4 3 4v19z`}
						transform={`rotate(18 534 ${FENCE})`}
					/>
					<path
						d={`M1316 ${FENCE + 1}v-19l3-4 3 4v19z`}
						transform={`rotate(-14 1316 ${FENCE})`}
					/>
				</g>

				{/* The hand-painted sign, leant on the fence. */}
				<g transform={`translate(604 ${FENCE + 2}) rotate(-6)`}>
					<rect fill="var(--pz-board)" height="34" width="96" x="-48" y="-38" />
					<path
						d="M-48-26h96M-48-12h96"
						stroke="var(--pz-board-dark)"
						strokeOpacity="0.5"
						strokeWidth="1"
					/>
					{/* Turned back the right way round where the outro mirrors the land. */}
					<g className="pz-sign">
						<path
							d={SIGN_LETTERS}
							fill="none"
							stroke="var(--pz-paint)"
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth="3.2"
							transform="translate(-40 -27)"
						/>
						<path
							d="M8-14v5M-27-14v3"
							stroke="var(--pz-paint)"
							strokeLinecap="round"
							strokeWidth="2"
						/>
					</g>
				</g>

				{/* The sidewalk, the curb and the road. */}
				<rect
					fill="var(--pz-walk)"
					height={ROAD - WALK - 4}
					width="1600"
					y={WALK}
				/>
				<path
					d={Array.from(
						{ length: 32 },
						(_, index) => `M${index * 50 + 20} ${WALK}v${ROAD - WALK - 4}`
					).join("")}
					stroke="var(--pz-curb)"
					strokeWidth="1.2"
				/>
				<rect fill="var(--pz-curb)" height="4" width="1600" y={ROAD - 4} />
				<rect
					fill="var(--pz-road)"
					height={VERGE - ROAD}
					width="1600"
					y={ROAD}
				/>
				<path
					d={Array.from(
						{ length: 20 },
						(_, index) => `M${index * 84 + 10} 388h40`
					).join("")}
					stroke="var(--pz-road-line)"
					strokeWidth="3"
				/>
				<path
					d="M180 372l20 6 8 10M440 396l-14 8M1180 370l12 10 22 4M1360 400l18-6 10 4M620 380l12 8"
					fill="none"
					stroke="var(--pz-crack)"
					strokeWidth="1.4"
				/>
				<Litter leaves={GUTTER_LEAVES} />

				{/* The mailbox, with its flag still up. */}
				<g transform={`translate(744 ${ROAD - 4})`}>
					<rect fill="var(--pz-post)" height="30" width="4" x="-2" y="-30" />
					<path d="M-13-30v-10a13 9 0 0 1 26 0v10z" fill="var(--pz-mailbox)" />
					<path d="M-13-30h26" stroke="var(--pz-ink)" strokeOpacity="0.3" />
					<path d="M12-34v-14h8v5h-6z" fill="var(--pz-flag)" />
				</g>

				{/* The station wagon, left in the road on a flat tyre. */}
				<g transform="translate(888 402)">
					<ellipse cx="96" cy="1" fill="var(--pz-shadow)" rx="104" ry="5" />
					<path
						d="M6-14L4-36Q6-44 20-46L58-48 74-72H180Q188-72 188-64L190-14z"
						fill="var(--pz-car)"
					/>
					<path
						d="M58-48L74-72H180Q188-72 188-64V-50H58z"
						fill="var(--pz-car-shade)"
					/>
					<path
						d="M64-51L77-68H98V-51zM103-68H138V-51H103zM143-68H182V-51H143z"
						fill="var(--pz-glass)"
					/>
					<rect
						fill="var(--pz-car-wood)"
						height="15"
						width="118"
						x="66"
						y="-42"
					/>
					<path
						d="M66-42h118v15H66zM100-42v15M140-42v15"
						fill="none"
						stroke="var(--pz-car-trim)"
						strokeWidth="1.5"
					/>
					<path
						d="M84-76h96M90-76v4M174-76v4"
						stroke="var(--pz-chrome)"
						strokeWidth="2"
					/>
					<path d="M-2-22h14v6H-2zM180-22h12v6h-12z" fill="var(--pz-chrome)" />
					<rect fill="var(--pz-chrome)" height="6" width="6" x="4" y="-36" />
					<rect fill="var(--pz-flag)" height="8" width="4" x="186" y="-40" />
					<path d="M112-26q8-4 14 2-6 6-14-2z" fill="var(--pz-rust-stain)" />
					<circle cx="40" cy="-14" fill="var(--pz-ink)" r="17" />
					<circle cx="150" cy="-12" fill="var(--pz-ink)" r="17" />
					<circle cx="40" cy="-13" fill="var(--pz-tire)" r="13" />
					<circle cx="40" cy="-13" fill="var(--pz-chrome)" r="6" />
					<ellipse cx="150" cy="-8" fill="var(--pz-tire)" rx="15" ry="8.5" />
					<ellipse cx="150" cy="-9" fill="var(--pz-chrome)" rx="6" ry="5" />
					<Litter
						leaves={[
							{ key: "a", leaf: "mustard", tilt: 30, x: 120, y: -76 },
							{ key: "b", leaf: "rust", tilt: 100, x: 134, y: -77 },
							{ key: "c", leaf: "orange", tilt: 10, x: 160, y: -76 },
							{ key: "d", leaf: "orange", tilt: 70, x: 30, y: -47 },
							{ key: "e", leaf: "mustard", tilt: 150, x: 44, y: -48 },
						]}
					/>
				</g>

				{/* Up front: the verge, long grass and leaves. */}
				<rect
					fill="var(--pz-verge)"
					height={440 - VERGE}
					width="1600"
					y={VERGE}
				/>
				<path d={grass(46, 7, VERGE + 14, 8)} fill="var(--pz-verge-grass)" />
				<Litter leaves={VERGE_LEAVES} />
				<path d={grass(30, 19, 440, 10)} fill="var(--pz-front)" />

				{/* Leaves coming down. */}
				{FALLING.map(({ delay, key, leaf, tilt, x, y }) => (
					<g key={key} transform={`translate(${x} ${y})`}>
						<g className="pz-leaf" style={{ animationDelay: `${delay}s` }}>
							<LeafShape leaf={leaf} tilt={tilt} />
						</g>
					</g>
				))}
			</svg>
		</>
	);
}
