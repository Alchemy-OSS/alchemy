/**
 * The backdrop of the Satisfactory page: an original flat illustration of an
 * automated works spreading over an alien grassland. Two drills on ore nodes
 * feed raised belts on steel stilts; the belts carry their loads into a
 * smelter, along a long hall and up to a tall silo, while a tower crane swings
 * a girder over the roofs. Giant parasol plants grow between the foundations,
 * a rock arch and cliffs close off the plain, and a ringed planet hangs low in
 * the sky. Colours are CSS variables (`--sf-*` in themes/satisfactory.css) for
 * alien daylight and for night, when the windows and warning lights come on.
 */

const HORIZON = 296;
/** Top of the concrete foundations the works stand on. */
const DECK = 326;
/** The open grass in front of the cliffs, a step below the foundations. */
const GROUND = 336;

/** Distance between two loads on a belt. */
const SPACING = 22;
/**
 * How far the loads travel in one loop: three spacings, the length of every
 * belt's pattern, so the loop has no visible seam. Matches `sf-belt` in
 * themes/satisfactory.css. Each belt end hides at least this much in a building.
 */
const LOOP = SPACING * 3;
const LOAD_SIZE = 10;

/** Park and Miller's generator: exact in doubles, the same in every engine. */
function seeded(seed: number) {
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
function stars(count: number, seed: number, top: number, bottom: number) {
	const next = seeded(seed);
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (bottom - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

const HIGH_STARS = stars(60, 13, 8, 420);
const LOW_STARS = stars(34, 41, 12, 220);

/** Tufts of alien grass across the near field. */
const TUFTS = (() => {
	const next = seeded(5);
	return Array.from({ length: 26 }, (_, index) => {
		const x = Math.round(index * 62 + next() * 40);
		const y = Math.round(384 + next() * 22);
		return { key: `${x}-${y}`, scale: 0.7 + next() * 0.6, x, y };
	});
})();

/* ------------------------------------------------------------ the planet */

const PLANET_R = 56;

/** One band across the planet: the part of its disc between two heights. */
function band(top: number, bottom: number) {
	const half = (y: number) =>
		Math.round(Math.sqrt(PLANET_R * PLANET_R - y * y) * 10) / 10;
	const a = half(top);
	const b = half(bottom);
	return `M${-a} ${top}H${a}A${PLANET_R} ${PLANET_R} 0 0 1 ${b} ${bottom}H${-b}A${PLANET_R} ${PLANET_R} 0 0 1 ${-a} ${top}z`;
}

const PLANET_BANDS = [band(-44, -33), band(-16, -2), band(20, 30)].join("");
const PLANET_STRIPES = [band(-26, -22), band(8, 12), band(38, 41)].join("");

/* ------------------------------------------------------------- the crane */

/**
 * The crane's head is drawn with its apex at 74, then lowered by this much,
 * so it stays clear of the closing band's title once mirrored there.
 */
const CRANE_DROP = 36;
const MAST_LEFT = 1052;
const MAST_RIGHT = 1068;
const MAST_TOP = 112 + CRANE_DROP;
const MAST_STEP = 16;
const MAST_BRACES = Array.from(
	{ length: Math.floor((DECK - MAST_TOP) / MAST_STEP) },
	(_, index) => {
		const low = DECK - index * MAST_STEP;
		return index % 2 === 0
			? `M${MAST_LEFT} ${low}L${MAST_RIGHT} ${low - MAST_STEP}`
			: `M${MAST_RIGHT} ${low}L${MAST_LEFT} ${low - MAST_STEP}`;
	}
).join("");

const JIB_END = 1340;
const JIB_LOW = 110;
/** The jib's upper chord falls gently from the mast to the tip. */
const jibTop = (x: number) =>
	Math.round((96 + ((x - MAST_RIGHT) / (JIB_END - MAST_RIGHT)) * 8) * 10) / 10;
const JIB_ZIGZAG = Array.from({ length: 17 }, (_, index) => {
	const x = MAST_RIGHT + index * 17;
	return `${index === 0 ? "M" : "L"}${x} ${index % 2 === 0 ? JIB_LOW : jibTop(x)}`;
}).join("");

const SILO_RIBS = Array.from({ length: 7 }, (_, index) => 208 + index * 17);
const SLAB_SEAMS = Array.from({ length: 17 }, (_, index) => 536 + index * 48);

/* ------------------------------------------------------------ the belts */

type Load = "copper" | "ingot" | "iron" | "lime" | "plate";
const LOADS: Load[] = ["copper", "ingot", "iron", "lime", "plate"];

/** Steel legs under a raised belt, braced crosswise where they are tall. */
function Stilts({
	foot,
	x1,
	x2,
	y,
}: {
	foot: number;
	x1: number;
	x2: number;
	y: number;
}) {
	const legs: number[] = [];
	for (let x = x1 + 28; x < x2 - 12; x += 64) {
		legs.push(x);
	}
	const top = y + 11;
	const braces =
		foot - top > 30
			? legs
					.slice(1)
					.map((x, index) => {
						const prev = legs[index] ?? x;
						return `M${prev} ${top + 4}L${x} ${foot - 4}M${x} ${top + 4}L${prev} ${foot - 4}`;
					})
					.join("")
			: "";
	return (
		<g>
			{braces ? (
				<path d={braces} stroke="var(--sf-steel)" strokeWidth="1.2" />
			) : null}
			<path
				d={legs.map((x) => `M${x - 2} ${top}h4v${foot - top}h-4z`).join("")}
				fill="var(--sf-steel-dark)"
			/>
			<path
				d={legs.map((x) => `M${x - 6} ${foot - 3}h12v3h-12z`).join("")}
				fill="var(--sf-steel-dark)"
			/>
		</g>
	);
}

/**
 * A raised belt from x1 to x2 with its top at y, and the loads riding on it.
 * The loads start a loop's length before the belt and run a loop's length past
 * it, so whatever stands at each end must be drawn after the belt to hide them.
 */
function Belt({
	back,
	foot,
	loads,
	x1,
	x2,
	y,
}: {
	back?: boolean;
	foot: number;
	loads: readonly [Load | null, Load | null, Load | null];
	x1: number;
	x2: number;
	y: number;
}) {
	const slots = Array.from(
		{ length: Math.floor((x2 - LOAD_SIZE - (x1 - LOOP)) / SPACING) + 1 },
		(_, index) => ({ load: loads[index % 3], x: x1 - LOOP + index * SPACING })
	);
	const top = y - LOAD_SIZE;
	return (
		<g>
			<Stilts foot={foot} x1={x1} x2={x2} y={y} />
			<rect
				fill="var(--sf-steel)"
				height="4"
				width={x2 - x1}
				x={x1}
				y={y + 7}
			/>
			<rect fill="var(--sf-belt)" height="5" width={x2 - x1} x={x1} y={y + 2} />
			<rect fill="var(--sf-belt-top)" height="2" width={x2 - x1} x={x1} y={y} />
			<g className={back ? "sf-belt sf-belt-back" : "sf-belt"}>
				{LOADS.map((load) => {
					const d = slots
						.filter((slot) => slot.load === load)
						.map(
							({ x }) => `M${x} ${top}h${LOAD_SIZE}v${LOAD_SIZE}h${-LOAD_SIZE}z`
						)
						.join("");
					return d ? (
						<path d={d} fill={`var(--sf-${load})`} key={load} />
					) : null;
				})}
				<path
					d={slots
						.filter((slot) => slot.load)
						.map(({ x }) => `M${x} ${top}h${LOAD_SIZE}v3h${-LOAD_SIZE}z`)
						.join("")}
					fill="var(--sf-load-shine)"
				/>
			</g>
		</g>
	);
}

/* ------------------------------------------------------------ the props */

/** A warning light: a lamp in a soft halo that pulses. */
function Beacon({
	tone,
	x,
	y,
}: {
	tone: "amber" | "red";
	x: number;
	y: number;
}) {
	return (
		<g className="game-pulse">
			<circle cx={x} cy={y} fill={`var(--sf-${tone}-halo)`} r="10" />
			<circle cx={x} cy={y} fill={`var(--sf-${tone})`} r="3.5" />
		</g>
	);
}

/** A row of windows, each with a glow behind it that only shows at night. */
function Windows({
	h,
	w,
	xs,
	y,
}: {
	h: number;
	w: number;
	xs: number[];
	y: number;
}) {
	return (
		<g>
			<path
				d={xs
					.map((x) => `M${x - 5} ${y - 5}h${w + 10}v${h + 10}h${-w - 10}z`)
					.join("")}
				fill="var(--sf-window-glow)"
			/>
			<path
				d={xs.map((x) => `M${x} ${y}h${w}v${h}h${-w}z`).join("")}
				fill="var(--sf-window)"
			/>
			<path
				d={xs.map((x) => `M${x} ${y + h * 0.55}h${w}`).join("")}
				stroke="var(--sf-window-bar)"
				strokeWidth="1.5"
			/>
		</g>
	);
}

/**
 * A mining drill on an ore node, drawn around the middle of its housing at
 * ground level. The housing hides the end of the belt that leaves it.
 */
function Drill({ flip, x }: { flip?: boolean; x: number }) {
	return (
		<g>
			<g transform={`translate(${x} ${GROUND}) scale(${flip ? -1 : 1} 1)`}>
				<path
					d="M-62 2l8-17 22-11 26-5 28 5 20 11 10 17z"
					fill="var(--sf-rock)"
				/>
				<path d="M-30-26l24-5 12 10-22 9z" fill="var(--sf-rock-light)" />
				<path
					d="M-44-6l5-6 5 6-5 6zM20-12l4-5 4 5-4 5zM36-4l4-4 4 4-4 4zM-14-16l3-4 3 4-3 4z"
					fill="var(--sf-ore)"
				/>
				<path
					d="M-36-6l12-46M36-6l-12-46"
					stroke="var(--sf-steel-dark)"
					strokeWidth="6"
				/>
				<path d="M-5-52h10v34H-5z" fill="var(--sf-steel-dark)" />
				<path d="M-9-24h18l-9 10z" fill="var(--sf-steel)" />
				<rect fill="var(--sf-orange)" height="46" width="80" x="-40" y="-96" />
				<rect
					fill="var(--sf-orange-dark)"
					height="46"
					width="24"
					x="16"
					y="-96"
				/>
				<path
					d="M-30-84h36M-30-76h36M-30-68h36"
					stroke="var(--sf-orange-dark)"
					strokeWidth="2.5"
				/>
				<rect fill="var(--sf-steel)" height="6" width="88" x="-44" y="-102" />
				<path
					d="M-24-102l16-68M24-102L8-170M-21-118h42M-17-136h34M-13-154h26M-21-118l34-18M17-136l-30-18"
					fill="none"
					stroke="var(--sf-steel)"
					strokeWidth="3"
				/>
				<rect
					fill="var(--sf-steel-dark)"
					height="7"
					width="24"
					x="-12"
					y="-176"
				/>
			</g>
			<Beacon tone="amber" x={x} y={GROUND - 182} />
		</g>
	);
}

/**
 * A giant parasol plant: a bent stalk under a broad cap hung with pods,
 * drawn around the foot of its stalk. Far ones are hazy and carry no pods.
 */
function Parasol({
	far,
	flip,
	scale = 1,
	x,
	y,
}: {
	far?: boolean;
	flip?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	const stalk = far ? "var(--sf-flora-far)" : "var(--sf-stalk)";
	return (
		<g
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		>
			<path d="M-7 0C-8-60 6-104-2-150h8C14-104 0-60 7 0z" fill={stalk} />
			{far ? null : (
				<g>
					<path
						d="M-40-138v12M-12-136v18M24-138v10M50-142v14"
						stroke="var(--sf-stalk)"
						strokeWidth="1.5"
					/>
					<g fill="var(--sf-pod-glow)">
						<circle cx="-40" cy="-122" r="9" />
						<circle cx="-12" cy="-114" r="10" />
						<circle cx="24" cy="-124" r="8" />
						<circle cx="50" cy="-124" r="9" />
					</g>
					<g fill="var(--sf-pod)">
						<circle cx="-40" cy="-122" r="4.5" />
						<circle cx="-12" cy="-114" r="5" />
						<circle cx="24" cy="-124" r="4" />
						<circle cx="50" cy="-124" r="4.5" />
					</g>
				</g>
			)}
			<path
				d="M-66-146C-30-136 40-138 74-150C64-130-54-128-66-146z"
				fill={far ? "var(--sf-flora-far)" : "var(--sf-cap-under)"}
			/>
			<path
				d="M-66-146C-54-186 62-190 74-150C40-138-30-136-66-146z"
				fill={far ? "var(--sf-flora-far-cap)" : "var(--sf-cap)"}
			/>
			{far ? null : (
				<path
					d="M-44-166C-20-180 30-182 52-170"
					fill="none"
					stroke="var(--sf-cap-light)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
			)}
		</g>
	);
}

/** The heads of a clump of bulbs: the middle of each and its half width. */
const BULB_HEADS = [
	{ r: 8, x: -14, y: -76 },
	{ r: 11, x: 6, y: -104 },
	{ r: 6, x: 20, y: -62 },
];
/** Each head is a pod that draws up to a point, like a closed bud. */
const BULB_PODS = BULB_HEADS.map(
	({ r, x, y }) =>
		`M${x} ${y - r * 1.6}C${x + r * 1.2} ${y - r * 0.7} ${x + r} ${y + r * 0.8} ${x} ${y + r}C${x - r} ${y + r * 0.8} ${x - r * 1.2} ${y - r * 0.7} ${x} ${y - r * 1.6}z`
).join("");
const BULB_MARKS = BULB_HEADS.map(
	({ r, x, y }) => `M${x - r * 0.8} ${y}h${r * 1.6}`
).join("");

/** A clump of tall stems, each ending in a striped bulb. */
function Bulbs({
	far,
	scale = 1,
	x,
	y,
}: {
	far?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	const stem = far ? "var(--sf-flora-far)" : "var(--sf-stalk)";
	const bulb = far ? "var(--sf-flora-far-cap)" : "var(--sf-bulb)";
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M-2 0q-10-34-12-68M2 0q2-50 4-94M6 0q10-28 14-56"
				fill="none"
				stroke={stem}
				strokeLinecap="round"
				strokeWidth="3.5"
			/>
			{far ? null : (
				<g fill="var(--sf-pod-glow)">
					{BULB_HEADS.map(({ r, x: cx, y: cy }) => (
						<circle cx={cx} cy={cy - r * 0.2} key={cx} r={r * 1.5} />
					))}
				</g>
			)}
			<path d={BULB_PODS} fill={bulb} />
			<path
				d={BULB_MARKS}
				stroke={far ? "var(--sf-flora-far)" : "var(--sf-bulb-mark)"}
				strokeWidth="2.5"
			/>
			<path
				d="M-10 0q-6-10-16-12 10-2 18 6M10 0q4-12 16-16-6 8-8 16z"
				fill={stem}
			/>
		</g>
	);
}

/** A rounded boulder with a facet of light on it. */
function Boulder({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M-30 0l4-16 16-12 22 0 14 12 6 16z" fill="var(--sf-rock)" />
			<path d="M-10-28h22l-6 12-20 0z" fill="var(--sf-rock-light)" />
		</g>
	);
}

/** A tuft of curling alien grass. */
function Tuft({
	fill,
	scale = 1,
	x,
	y,
}: {
	fill: string;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<path
			d="M-7 0q-2-10-9-15 9 2 11 10 0-12 6-19 1 10-1 19 4-9 11-11-5 6-6 16z"
			fill={fill}
			transform={`translate(${x} ${y}) scale(${scale})`}
		/>
	);
}

/** A power pole with a crossbar and two insulators. */
function Pole({ top, x }: { top: number; x: number }) {
	return (
		<g fill="var(--sf-steel-dark)">
			<rect height={GROUND - top} width="3" x={x - 1.5} y={top} />
			<rect height="3" width="26" x={x - 13} y={top + 5} />
			<rect height="6" width="3" x={x - 12} y={top} />
			<rect height="6" width="3" x={x + 9} y={top} />
		</g>
	);
}

export function FactoryScene() {
	return (
		<>
			{/* High sky: stars, a small moon and thin streaks of cloud. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--sf-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--sf-cloud)">
					<ellipse cx="1130" cy="168" rx="120" ry="5" />
					<ellipse cx="1180" cy="182" rx="64" ry="3.5" />
					<ellipse cx="1420" cy="250" rx="96" ry="4.5" />
					<ellipse cx="960" cy="300" rx="80" ry="4" />
				</g>
				<circle cx="1350" cy="116" fill="var(--sf-moon-halo)" r="34" />
				<circle cx="1350" cy="116" fill="var(--sf-moon)" r="20" />
				<path
					d="M1350 96a20 20 0 0 1 0 40a11 20 0 0 0 0-40z"
					fill="var(--sf-moon-shade)"
				/>
				<circle cx="1222" cy="72" fill="var(--sf-moon)" r="6" />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Low stars and the ringed planet, low over the works. */}
				<g fill="var(--sf-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<circle cx="800" cy="156" fill="var(--sf-planet-halo)" r="76" />
				<g transform="translate(800 156) rotate(-14)">
					<g fill="none">
						<path
							d="M-108 0A108 21 0 0 1 108 0"
							stroke="var(--sf-ring)"
							strokeWidth="8"
						/>
						<path
							d="M-92 0A92 17 0 0 1 92 0"
							stroke="var(--sf-ring-shade)"
							strokeWidth="3"
						/>
					</g>
					<circle fill="var(--sf-planet)" r={PLANET_R} />
					<path d={PLANET_BANDS} fill="var(--sf-planet-band)" />
					<path d={PLANET_STRIPES} fill="var(--sf-planet-stripe)" />
					<path
						d="M0-56A56 56 0 0 1 0 56A28 56 0 0 0 0-56z"
						fill="var(--sf-planet-shade)"
						transform="rotate(40)"
					/>
					<g fill="none">
						<path
							d="M-108 0A108 21 0 0 0 108 0"
							stroke="var(--sf-ring)"
							strokeWidth="8"
						/>
						<path
							d="M-92 0A92 17 0 0 0 92 0"
							stroke="var(--sf-ring-shade)"
							strokeWidth="3"
						/>
					</g>
				</g>

				{/* Far cliffs in the haze. */}
				<path
					d="M0 300V246l38-6 24-18h66l22 14 76 4 28-10 82 2 36 14h98l30-10 60 4 40-12 80-2 26 16 84 4 46-8 74 6 38-14 62-4 36 14 64 2 30-20 36-8 44 2 32 20 78 6 42-8 68 4 30-20 60-4 26 16 44 4v66z"
					fill="var(--sf-far)"
				/>

				{/* A butte on the left and the rock arch on the right. */}
				<g>
					<path
						d="M0 300V212l20-14h72l14 12 12 26 44 12 74 14 94 8 90 6 100 6 80 8v10zM1000 300l60-10 70-8 60-6v24zM1416 300l14-46 40-8 30-18 60-4 40 8v68z"
						fill="var(--sf-cliff)"
					/>
					<path
						d="M92 198l14 12 12 26 44 12 74 14H132l-16-28zM1530 224l30 0 40 8v68h-50z"
						fill="var(--sf-cliff-shade)"
					/>
					<path
						d="M1186 300l8-64q10-60 102-66 96-2 114 56l14 74h-46l-6-46q-12-42-70-42-54 2-64 42l-6 46z"
						fill="var(--sf-cliff)"
					/>
					<path
						d="M1410 226l14 74h-26l-6-60q-8-42-62-62 64 4 80 48z"
						fill="var(--sf-cliff-shade)"
					/>
					<path
						d="M1196 226h50M1270 186h70M1366 196h34M1394 250h20M1190 262h40M8 230h60M30 258h80M130 262h40"
						stroke="var(--sf-rock-line)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
				</g>

				{/* The plain, and hazy plants far off. */}
				<path
					d={`M0 440V${HORIZON + 2}q100-6 200-2t200 2 200-4 200 2 200 0 200-2 200 2 200-2V440z`}
					fill="var(--sf-land-far)"
				/>
				<Parasol far scale={0.8} x={452} y={316} />
				<Parasol far flip scale={0.9} x={1372} y={318} />
				<Bulbs far scale={0.75} x={676} y={318} />
				<Bulbs far scale={0.7} x={1118} y={314} />
				<rect fill="var(--sf-land)" height="110" width="1600" y="330" />

				{/* Power lines. */}
				<path
					d="M-10 228Q240 262 470 214M470 214Q524 238 566 226M1410 218Q1350 244 1296 262M1410 218Q1510 246 1610 230"
					fill="none"
					stroke="var(--sf-cable)"
					strokeWidth="1.2"
				/>
				<Pole top={208} x={470} />
				<Pole top={212} x={1410} />

				{/* The foundations, with marker plates along their face. */}
				<path
					d="M496 346l16-20v20zM1340 326l16 20h-16z"
					fill="var(--sf-concrete-dark)"
				/>
				<rect
					fill="var(--sf-concrete)"
					height="14"
					width="828"
					x="512"
					y={DECK + 6}
				/>
				<rect
					fill="var(--sf-concrete-light)"
					height="6"
					width="828"
					x="512"
					y={DECK}
				/>
				<path
					d={SLAB_SEAMS.map((x) => `M${x} ${DECK + 6}v14`).join("")}
					stroke="var(--sf-concrete-dark)"
					strokeWidth="1.5"
				/>
				<path
					d="M556 336h16v4h-16zM748 336h16v4h-16zM940 336h16v4h-16zM1132 336h16v4h-16zM1324 336h8v4h-8z"
					fill="var(--sf-orange)"
				/>

				{/* The long hall, under a sawtooth roof. */}
				<g>
					<path
						d="M690 214V196l52 18V196l52 18V196l52 18V196l52 18z"
						fill="var(--sf-roof)"
					/>
					<path
						d="M690 197l5 2v15h-5zM742 197l5 2v15h-5zM794 197l5 2v15h-5zM846 197l5 2v15h-5z"
						fill="var(--sf-window)"
					/>
					<rect
						fill="var(--sf-steel-dark)"
						height="30"
						width="9"
						x="882"
						y="186"
					/>
					<rect
						fill="var(--sf-panel)"
						height="112"
						width="210"
						x="690"
						y="214"
					/>
					<rect
						fill="var(--sf-panel-shade)"
						height="112"
						width="24"
						x="876"
						y="214"
					/>
					<rect
						fill="var(--sf-orange)"
						height="16"
						width="186"
						x="690"
						y="214"
					/>
					<rect
						fill="var(--sf-orange-dark)"
						height="16"
						width="24"
						x="876"
						y="214"
					/>
					<path
						d="M720 230v96M750 230v96M840 230v96M870 230v96"
						stroke="var(--sf-panel-shade)"
						strokeWidth="1.5"
					/>
					<Windows h={14} w={18} xs={[702, 732, 762, 792, 822, 852]} y={240} />
					<rect
						fill="var(--sf-steel-dark)"
						height="54"
						width="58"
						x="764"
						y="272"
					/>
					<path
						d="M764 282h58M764 292h58M764 302h58M764 312h58"
						stroke="var(--sf-steel)"
						strokeWidth="2"
					/>
					<rect fill="var(--sf-orange)" height="5" width="66" x="760" y="268" />
				</g>

				{/* The crane, behind the belt that crosses its mast. Its head is drawn
				    as if level with the top of the frame, then lowered into place. */}
				<g>
					<path d="M1040 326v-12h40v12z" fill="var(--sf-concrete-dark)" />
					<g fill="none" stroke="var(--sf-orange)">
						<path
							d={`M${MAST_LEFT} ${DECK - 12}V${MAST_TOP}M${MAST_RIGHT} ${DECK - 12}V${MAST_TOP}`}
							strokeWidth="3"
						/>
						<path d={MAST_BRACES} strokeWidth="1.5" />
					</g>
					<path
						d="M1300 152v70M1300 230l-38 6M1300 230l38 6"
						stroke="var(--sf-cable)"
						strokeWidth="1.2"
					/>
					<rect
						fill="var(--sf-steel-dark)"
						height="8"
						width="12"
						x="1294"
						y="222"
					/>
					<rect
						fill="var(--sf-orange)"
						height="10"
						width="84"
						x="1258"
						y="236"
					/>
					<path
						d="M1258 238h84M1258 244h84M1274 236v10M1300 236v10M1326 236v10"
						stroke="var(--sf-orange-dark)"
						strokeWidth="1.5"
					/>
					<g transform={`translate(0 ${CRANE_DROP})`}>
						<g fill="none" stroke="var(--sf-orange)">
							<path
								d={`M${MAST_RIGHT} ${JIB_LOW}H${JIB_END}M${MAST_RIGHT} 96L${JIB_END} 104V${JIB_LOW}`}
								strokeWidth="2.5"
							/>
							<path d={JIB_ZIGZAG} strokeWidth="1.5" />
							<path
								d="M1052 100H1004v10h48M1028 100v10M1016 100l12 10"
								strokeWidth="2.5"
							/>
							<path d="M1052 100l8-26 8 26" strokeWidth="3" />
						</g>
						<path
							d="M1060 74L1338 104M1060 74L1006 100"
							stroke="var(--sf-cable)"
							strokeWidth="1"
						/>
						<rect
							fill="var(--sf-concrete-dark)"
							height="18"
							width="24"
							x="1006"
							y="110"
						/>
						<rect
							fill="var(--sf-orange)"
							height="14"
							width="30"
							x="1066"
							y="102"
						/>
						<rect
							fill="var(--sf-window)"
							height="7"
							width="12"
							x="1080"
							y="105"
						/>
						<rect
							fill="var(--sf-steel-dark)"
							height="6"
							width="40"
							x="1040"
							y="96"
						/>
						<rect
							fill="var(--sf-steel-dark)"
							height="6"
							width="16"
							x="1292"
							y="110"
						/>
						<Beacon tone="red" x={JIB_END - 2} y={100} />
					</g>
				</g>

				{/* The belts, and what they carry. */}
				<Belt
					foot={GROUND}
					loads={["copper", "iron", null]}
					x1={352}
					x2={560}
					y={262}
				/>
				<Belt
					foot={DECK}
					loads={["ingot", "ingot", "ingot"]}
					x1={660}
					x2={926}
					y={298}
				/>
				<Belt
					back
					foot={DECK}
					loads={["plate", "plate", null]}
					x1={1002}
					x2={1150}
					y={236}
				/>
				<Belt
					back
					foot={GROUND}
					loads={["lime", "copper", "lime"]}
					x1={1300}
					x2={1456}
					y={284}
				/>

				{/* The smelter, its chimney and the glow of its furnace. */}
				<g>
					<g className="game-drift" fill="var(--sf-smoke)">
						<circle cx="594" cy="100" r="5" />
						<circle cx="606" cy="92" r="7" />
						<circle cx="624" cy="86" r="8" />
						<circle cx="646" cy="84" r="9" />
					</g>
					<rect
						fill="var(--sf-steel)"
						height="122"
						width="22"
						x="574"
						y="118"
					/>
					<rect
						fill="var(--sf-steel-dark)"
						height="122"
						width="9"
						x="587"
						y="118"
					/>
					<path
						d="M574 128h22v7h-22zM574 146h22v7h-22z"
						fill="var(--sf-orange)"
					/>
					<path d="M574 137h22v7h-22z" fill="var(--sf-panel)" />
					<rect
						fill="var(--sf-steel-dark)"
						height="6"
						width="30"
						x="570"
						y="114"
					/>
					<Beacon tone="red" x={585} y={108} />
					<path d="M554 240l14-16h84l14 16z" fill="var(--sf-roof)" />
					<rect
						fill="var(--sf-orange)"
						height="86"
						width="100"
						x="560"
						y="240"
					/>
					<rect
						fill="var(--sf-orange-dark)"
						height="86"
						width="26"
						x="634"
						y="240"
					/>
					<path
						d="M560 274h74"
						stroke="var(--sf-orange-dark)"
						strokeWidth="2"
					/>
					<Windows h={11} w={14} xs={[572, 604]} y={252} />
					<ellipse
						cx="610"
						cy="314"
						fill="var(--sf-furnace-glow)"
						rx="44"
						ry="26"
					/>
					<path d="M588 326v-24a22 22 0 0 1 44 0v24z" fill="var(--sf-mouth)" />
					<path
						d="M595 326v-21a15 15 0 0 1 30 0v21z"
						fill="var(--sf-furnace)"
					/>
					<path
						d="M602 326v-14a8 8 0 0 1 16 0v14z"
						fill="var(--sf-furnace-core)"
					/>
					<path
						d="M552 248h10v18h-10zM656 284h10v18h-10z"
						fill="var(--sf-steel-dark)"
					/>
				</g>

				{/* The silo, ribbed and banded, with its ladder. */}
				<g>
					<path d="M926 152q0-24 38-26 38 2 38 26z" fill="var(--sf-silo)" />
					<path d="M978 130q24 6 24 22h-24z" fill="var(--sf-silo-shade)" />
					<rect fill="var(--sf-silo)" height="174" width="76" x="926" y="152" />
					<rect
						fill="var(--sf-silo-shade)"
						height="174"
						width="24"
						x="978"
						y="152"
					/>
					<rect
						fill="var(--sf-silo-light)"
						height="174"
						width="6"
						x="944"
						y="152"
					/>
					<path
						d={SILO_RIBS.map((y) => `M926 ${y}h76`).join("")}
						stroke="var(--sf-silo-shade)"
						strokeWidth="1.5"
					/>
					<rect
						fill="var(--sf-orange)"
						height="16"
						width="76"
						x="926"
						y="174"
					/>
					<rect
						fill="var(--sf-orange-dark)"
						height="16"
						width="24"
						x="978"
						y="174"
					/>
					<path
						d="M930 160v166M940 160v166M930 168h10M930 180h10M930 192h10M930 204h10M930 216h10M930 228h10M930 240h10M930 252h10M930 264h10"
						stroke="var(--sf-steel-dark)"
						strokeWidth="1.5"
					/>
					<rect
						fill="var(--sf-steel-dark)"
						height="6"
						width="18"
						x="955"
						y="122"
					/>
					<Beacon tone="amber" x={964} y={116} />
					<path
						d="M922 286h10v18h-10zM996 224h10v18h-10z"
						fill="var(--sf-steel-dark)"
					/>
				</g>

				{/* The constructor: a tall bay and a low orange shop. */}
				<g>
					<rect
						fill="var(--sf-panel)"
						height="104"
						width="72"
						x="1150"
						y="222"
					/>
					<rect
						fill="var(--sf-orange)"
						height="14"
						width="72"
						x="1150"
						y="222"
					/>
					<rect
						fill="var(--sf-steel-dark)"
						height="5"
						width="80"
						x="1146"
						y="218"
					/>
					<path
						d="M1174 236v90M1198 236v90"
						stroke="var(--sf-panel-shade)"
						strokeWidth="1.5"
					/>
					<Windows h={12} w={14} xs={[1158, 1180, 1202]} y={256} />
					<path d="M1262 262v-18q0-8 15-8t15 8v18z" fill="var(--sf-silo)" />
					<rect
						fill="var(--sf-silo-shade)"
						height="22"
						width="8"
						x="1284"
						y="240"
					/>
					<rect
						fill="var(--sf-orange)"
						height="64"
						width="78"
						x="1222"
						y="262"
					/>
					<rect
						fill="var(--sf-orange-dark)"
						height="64"
						width="16"
						x="1284"
						y="262"
					/>
					<rect
						fill="var(--sf-steel-dark)"
						height="5"
						width="82"
						x="1220"
						y="258"
					/>
					<Windows h={11} w={14} xs={[1232, 1256]} y={274} />
					<rect
						fill="var(--sf-steel-dark)"
						height="28"
						width="36"
						x="1236"
						y="298"
					/>
					<path
						d="M1236 306h36M1236 314h36"
						stroke="var(--sf-steel)"
						strokeWidth="2"
					/>
					<path
						d="M1146 224h10v18h-10zM1296 272h10v18h-10z"
						fill="var(--sf-steel-dark)"
					/>
				</g>

				<Drill x={312} />
				<Drill flip x={1496} />

				{/* The near field: grass, boulders, bulbs and two giant parasols. */}
				<path
					d="M0 440V378q160-10 320-2t320 0 320-4 320 2 320 0V440z"
					fill="var(--sf-land-near)"
				/>
				{TUFTS.map(({ key, scale, x, y }) => (
					<Tuft fill="var(--sf-tuft)" key={key} scale={scale} x={x} y={y} />
				))}
				<Boulder x={480} y={398} />
				<Boulder scale={0.7} x={724} y={402} />
				<Boulder scale={0.85} x={986} y={400} />
				<Boulder scale={1.2} x={1236} y={404} />
				<Bulbs scale={1.15} x={420} y={406} />
				<Bulbs scale={0.85} x={612} y={408} />
				<Bulbs scale={0.95} x={1064} y={404} />
				<Bulbs scale={1.1} x={1392} y={408} />
				<Parasol flip scale={1.35} x={108} y={424} />
				<Parasol scale={1.75} x={1566} y={430} />

				{/* Up front: dark fronds along the bottom edge. */}
				<g fill="var(--sf-front)">
					<path d="M0 440V414q120-8 240 0t240-2 240 4 240-4 240 2 240-2 160 2V440z" />
					<path d="M18 416c-6-30 12-54 40-62-16 18-20 38-14 62zM70 416c4-20 20-34 40-36-12 10-18 22-18 36zM1500 414c-4-26 10-46 36-54-14 16-16 34-12 54zM1548 414c6-18 22-28 40-28-12 8-18 18-20 28zM820 418c2-14 12-22 26-24-8 8-12 14-12 24z" />
				</g>
				{[130, 260, 420, 560, 700, 940, 1080, 1210, 1350, 1440].map((x) => (
					<Tuft fill="var(--sf-front)" key={x} x={x} y={416} />
				))}
			</svg>
		</>
	);
}
