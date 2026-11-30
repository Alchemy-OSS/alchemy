/**
 * The backdrop of the Palworld page: an original flat illustration of a
 * tropical island base. A turquoise lagoon runs to a far volcano, grassy hills
 * with palms frame a sandy beach, and on the beach stands a small camp: a
 * thatched hut on stilts strung with paper lanterns, a workbench, a campfire
 * and a jetty. Round blob creatures of our own design live there, and two
 * small islands float in the sky. Colours are CSS variables (`--pw-*` in
 * themes/palworld.css) for a sunny day and a warm, lantern-lit night.
 */

import type { ReactNode } from "react";

const HORIZON = 250;

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
function scatter(count: number, seed: number, top: number, bottom: number) {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	const next = () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (bottom - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

const HIGH_STARS = scatter(60, 11, 8, 420);
const LOW_STARS = scatter(30, 5, 10, 200);

type Point = [number, number];

/** A point on a quadratic curve, rounded to a tenth. */
function onCurve(
	[ax, ay]: Point,
	[cx, cy]: Point,
	[bx, by]: Point,
	t: number
): Point {
	const u = 1 - t;
	const x = u * u * ax + 2 * u * t * cx + t * t * bx;
	const y = u * u * ay + 2 * u * t * cy + t * t * by;
	return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

/** The thatched roof: a steep cone whose lower edge hangs in tufts. */
const ROOF_LEFT = 684;
const ROOF_RIGHT = 844;
const ROOF_EAVE = 270;
const ROOF_APEX: Point = [764, 194];
const ROOF_TUFTS = 12;
const ROOF_STEP = (ROOF_RIGHT - ROOF_LEFT) / ROOF_TUFTS;
const ROOF_FRINGE = Array.from({ length: ROOF_TUFTS }, (_, index) => {
	const x = Math.round((ROOF_RIGHT - (index + 1) * ROOF_STEP) * 10) / 10;
	const mid = Math.round((x + ROOF_STEP / 2) * 10) / 10;
	return `Q${mid} ${ROOF_EAVE + 10} ${x} ${ROOF_EAVE}`;
}).join("");
const ROOF = `M${ROOF_LEFT} ${ROOF_EAVE}L${ROOF_APEX[0]} ${ROOF_APEX[1]}L${ROOF_RIGHT} ${ROOF_EAVE}${ROOF_FRINGE}z`;
const ROOF_STRAW = [-58, -34, -12, 12, 34, 58]
	.map(
		(reach) =>
			`M${ROOF_APEX[0]} ${ROOF_APEX[1] + 8}L${ROOF_APEX[0] + reach} ${ROOF_EAVE - 2}`
	)
	.join("");

/** The string of paper lanterns from the eave of the hut to a post. */
const STRING_FROM: Point = [838, 266];
const STRING_SAG: Point = [902, 312];
const STRING_TO: Point = [968, 288];
const STRING = `M${STRING_FROM[0]} ${STRING_FROM[1]}Q${STRING_SAG[0]} ${STRING_SAG[1]} ${STRING_TO[0]} ${STRING_TO[1]}`;
const LANTERNS = [0.18, 0.4, 0.62, 0.84].map((t, index) => ({
	at: onCurve(STRING_FROM, STRING_SAG, STRING_TO, t),
	coat: index % 2 === 0 ? ("a" as const) : ("b" as const),
}));

/** Planks across the jetty, which narrows as it runs out to sea. */
const JETTY_NEAR = 354;
const JETTY_FAR = 286;
const JETTY_PLANKS = Array.from({ length: 9 }, (_, index) => {
	const t = (index + 1) / 10;
	const y = Math.round(JETTY_NEAR + (JETTY_FAR - JETTY_NEAR) * t);
	const left = Math.round(992 + 58 * t);
	const right = Math.round(1040 + 34 * t);
	return `M${left} ${y}H${right}`;
}).join("");

const WALL_PLANKS = Array.from({ length: 9 }, (_, index) => 724 + index * 10);

/** Blades of grass along the front edge of the meadow. */
const TUFTS = [
	36, 180, 262, 348, 432, 588, 676, 758, 842, 936, 1018, 1148, 1226, 1318, 1402,
	1490, 1570,
];

type Coat = "coral" | "leaf" | "sun" | "water";

/**
 * A round blob creature, drawn around its feet. The kind decides what grows on
 * top: two leaves, two round ears, a curl of fur, or a drop of water for a body.
 */
function Blob({
	children,
	coat,
	flip,
	kind,
	scale = 1,
	sleepy,
	x,
	y,
}: {
	children?: ReactNode;
	coat: Coat;
	flip?: boolean;
	kind: "curl" | "drop" | "ears" | "sprout";
	scale?: number;
	sleepy?: boolean;
	x: number;
	y: number;
}) {
	const fill = `var(--pw-blob-${coat})`;
	const dark = `var(--pw-blob-${coat}-dark)`;
	const belly = `var(--pw-blob-${coat}-belly)`;
	return (
		<g
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		>
			{kind === "drop" ? null : (
				<>
					<ellipse cy="0.5" fill="var(--pw-shadow)" rx="18" ry="3.5" />
					<ellipse cx="-8" cy="-2" fill={dark} rx="5.5" ry="3.5" />
					<ellipse cx="8" cy="-2" fill={dark} rx="5.5" ry="3.5" />
				</>
			)}
			{kind === "ears" ? (
				<g>
					<circle cx="-12" cy="-32" fill={fill} r="7" />
					<circle cx="12" cy="-32" fill={fill} r="7" />
					<circle cx="-12" cy="-32" fill={belly} r="3.5" />
					<circle cx="12" cy="-32" fill={belly} r="3.5" />
				</g>
			) : null}
			{kind === "sprout" ? (
				<g fill="var(--pw-frond)">
					<path d="M0-34v-6" stroke="var(--pw-frond-dark)" strokeWidth="2" />
					<path d="M0-40q-4-10-15-10q2 10 15 10z" />
					<path d="M0-40q5-12 17-11q-3 11-17 11z" />
				</g>
			) : null}
			{kind === "curl" ? (
				<path
					d="M-4-34q-4-10 4-14q8-3 9 4q0 5-5 5q-3 0-3-3"
					fill="none"
					stroke={dark}
					strokeLinecap="round"
					strokeWidth="3.5"
				/>
			) : null}
			{kind === "drop" ? (
				<path
					d="M0-46C8-34 20-26 20-15a20 17 0 0 1-40 0C-20-26-8-34 0-46z"
					fill={fill}
				/>
			) : (
				<ellipse cy="-18" fill={fill} rx="19.5" ry="18" />
			)}
			<ellipse cy="-9.5" fill={belly} rx="11" ry="7.5" />
			{sleepy ? (
				<path
					d="M-9-20q3 3 6 0M3-20q3 3 6 0"
					fill="none"
					stroke="var(--pw-ink)"
					strokeLinecap="round"
					strokeWidth="1.8"
				/>
			) : (
				<g>
					<circle cx="-6" cy="-20" fill="var(--pw-ink)" r="2.7" />
					<circle cx="6" cy="-20" fill="var(--pw-ink)" r="2.7" />
					<circle cx="-5.2" cy="-21" fill="var(--pw-eye-shine)" r="0.9" />
					<circle cx="6.8" cy="-21" fill="var(--pw-eye-shine)" r="0.9" />
				</g>
			)}
			<ellipse cx="-11.5" cy="-14.5" fill="var(--pw-blush)" rx="3.4" ry="2" />
			<ellipse cx="11.5" cy="-14.5" fill="var(--pw-blush)" rx="3.4" ry="2" />
			<path
				d="M-2.6-15.5q2.6 2.6 5.2 0"
				fill="none"
				stroke="var(--pw-ink)"
				strokeLinecap="round"
				strokeWidth="1.5"
			/>
			{children}
		</g>
	);
}

/** One frond of a palm, pointing right from the crown and drooping at the tip. */
function frond(length: number) {
	const l = length;
	return `M0 0Q${l * 0.5} ${-l * 0.32} ${l} ${l * 0.16}Q${l * 0.48} ${-l * 0.02} 0 0z`;
}

const FRONDS = [
	{ angle: 2, dark: true, length: 64, side: 1 },
	{ angle: 8, dark: true, length: 60, side: -1 },
	{ angle: -32, dark: false, length: 62, side: 1 },
	{ angle: 36, dark: false, length: 48, side: 1 },
	{ angle: -26, dark: false, length: 58, side: -1 },
	{ angle: 40, dark: false, length: 44, side: -1 },
	{ angle: -70, dark: false, length: 40, side: 1 },
	{ angle: -66, dark: false, length: 36, side: -1 },
];

/** A palm on a curved, ringed trunk, drawn around its foot. */
function Palm({
	lean = 0,
	scale = 1,
	x,
	y,
}: {
	lean?: number;
	scale?: number;
	x: number;
	y: number;
}) {
	const top: Point = [lean, -128];
	const bend: Point = [lean * 0.12, -66];
	const rings = [0.16, 0.3, 0.44, 0.58, 0.72, 0.86].map((t) => {
		const [rx, ry] = onCurve([0, 0], bend, top, t);
		const half = Math.round((7 - t * 3) * 10) / 10;
		return `M${rx - half} ${ry + 1}l${half * 2} -2`;
	});
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d={`M-7 0Q${bend[0] - 6} ${bend[1]} ${top[0] - 4} ${top[1]}h8Q${bend[0] + 6} ${bend[1]} 7 0z`}
				fill="var(--pw-trunk)"
			/>
			<path
				d={rings.join("")}
				stroke="var(--pw-trunk-dark)"
				strokeLinecap="round"
				strokeWidth="2.5"
			/>
			<g transform={`translate(${top[0]} ${top[1]})`}>
				{FRONDS.map(({ angle, dark, length, side }) => (
					<path
						d={frond(length)}
						fill={dark ? "var(--pw-frond-dark)" : "var(--pw-frond)"}
						key={`${angle}-${side}`}
						transform={`scale(${side} 1) rotate(${angle})`}
					/>
				))}
				<g fill="var(--pw-coconut)">
					<circle cx="-4" cy="5" r="4.5" />
					<circle cx="4.5" cy="6" r="4.5" />
					<circle cx="0" cy="10" r="4.5" />
				</g>
			</g>
		</g>
	);
}

/** A round-topped cloud with a flat base and a shaded rim, 160 units wide. */
function Cloud({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	const d =
		"M14 52a18 18 0 0 1 6-35a26 26 0 0 1 48-8a30 30 0 0 1 54 10a20 20 0 0 1 22 33z";
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d={d} fill="var(--pw-cloud-shade)" transform="translate(0 6)" />
			<path d={d} fill="var(--pw-cloud)" />
		</g>
	);
}

/** A lump of rock floating in the sky, grassed on top, with a thin waterfall. */
function SkyIsland({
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
			<g fill="var(--pw-falls)">
				<rect height="46" width="7" x="38" y="6" />
				<rect height="16" opacity="0.6" width="7" x="38" y="54" />
				<rect height="10" opacity="0.3" width="7" x="38" y="72" />
			</g>
			<path
				d="M-62 0h124l-12 20-18 8-8 22-16 12-10 32-10-30-16-10-12-24-16-8z"
				fill="var(--pw-isle-rock)"
			/>
			<path
				d="M14 0h48l-12 20-18 8-8 22-16 12-10 32 4-40 10-30z"
				fill="var(--pw-isle-rock-dark)"
			/>
			<path
				d="M-66 2q0-12 14-12h104q14 0 14 12q-8 7-16 3q-8 6-16 1q-9 6-18 1q-9 6-18 0q-9 6-18 1q-9 5-17 0q-8 5-15-2q-8 2-14-4z"
				fill="var(--pw-isle-grass)"
			/>
			<Palm lean={8} scale={0.38} x={-26} y={-6} />
			<Palm lean={-6} scale={0.28} x={-8} y={-6} />
		</g>
	);
}

/** A paper lantern hanging from a point on its string. */
function Lantern({ at: [x, y], coat }: { at: Point; coat: "a" | "b" }) {
	return (
		<g>
			<circle
				className="game-pulse"
				cx={x}
				cy={y + 14}
				fill="var(--pw-lantern-halo)"
				r="17"
			/>
			<path d={`M${x} ${y}v5`} stroke="var(--pw-string)" strokeWidth="1.5" />
			<ellipse
				cx={x}
				cy={y + 14}
				fill={`var(--pw-lantern-${coat})`}
				rx="7"
				ry="9"
			/>
			<path
				d={`M${x - 3.5} ${y + 6}h7M${x - 3.5} ${y + 22}h7`}
				stroke="var(--pw-wood-dark)"
				strokeLinecap="round"
				strokeWidth="2.5"
			/>
		</g>
	);
}

/** A campfire in a ring of stones, drawn around the middle of its base. */
function Campfire({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle
				className="game-pulse"
				cy="-12"
				fill="var(--pw-fire-glow)"
				r="54"
			/>
			<path
				d="M-22 2l44-12M-22-10l44 12"
				stroke="var(--pw-wood-dark)"
				strokeLinecap="round"
				strokeWidth="6"
			/>
			<path
				d="M-11-2c-7-11 2-17 2-29 9 7 8 13 11 18 2-5 2-9 1-14 9 9 11 17 6 25z"
				fill="var(--pw-fire)"
			/>
			<path
				d="M-5-2c-2-7 2-10 3-16 5 5 7 10 4 16z"
				fill="var(--pw-fire-core)"
			/>
			<g fill="var(--pw-rock)">
				<ellipse cx="-24" cy="1" rx="7" ry="5" />
				<ellipse cx="-11" cy="4" rx="7" ry="5" />
				<ellipse cx="4" cy="4.5" rx="7" ry="5" />
				<ellipse cx="18" cy="2" rx="7" ry="5" />
			</g>
		</g>
	);
}

/** A hibiscus-like flower on a short stem. */
function Flower({
	coat,
	scale = 1,
	x,
	y,
}: {
	coat: "a" | "b";
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M0 0q-1-7 0-13M0-5q-6-1-9-6q6-1 9 6"
				fill="var(--pw-grass-front)"
				stroke="var(--pw-grass-front)"
				strokeWidth="2"
			/>
			<g fill={`var(--pw-flower-${coat})`}>
				<circle cx="0" cy="-20.5" r="4.4" />
				<circle cx="5" cy="-16.8" r="4.4" />
				<circle cx="3.1" cy="-11" r="4.4" />
				<circle cx="-3.1" cy="-11" r="4.4" />
				<circle cx="-5" cy="-16.8" r="4.4" />
			</g>
			<circle cx="0" cy="-15.5" fill="var(--pw-flower-centre)" r="2.6" />
		</g>
	);
}

/** A broad tropical leaf rising from the ground, drawn around its stalk. */
function BigLeaf({
	scale = 1,
	tilt,
	x,
	y,
}: {
	scale?: number;
	tilt: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) rotate(${tilt}) scale(${scale})`}>
			<path
				d="M0 0C-30-36-30-112 0-150C30-112 30-36 0 0z"
				fill="var(--pw-leaf)"
			/>
			<path d="M0 0C30-36 30-112 0-150Q4-75 0 0z" fill="var(--pw-leaf-dark)" />
			<path
				d="M1-30l-16-12M2-58l-18-14M2-86l-17-14M1-112l-12-12M2-30l16-12M2-58l18-14M2-86l17-14M1-112l12-12"
				stroke="var(--pw-leaf-vein)"
				strokeLinecap="round"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A smooth boulder with a lit top. */
function Rock({ scale = 1, x, y }: { scale?: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M-24 0q-2-16 10-22q14-8 26-2q14 6 12 24z"
				fill="var(--pw-rock)"
			/>
			<path d="M-12-20q12-8 24-3q-8 4-24 3z" fill="var(--pw-rock-light)" />
		</g>
	);
}

/** A few blades of grass. */
function Tuft({ x, y }: { x: number; y: number }) {
	return (
		<path
			d="M-9 0q1-8-3-14q7 4 7 12q0-10 5-16q2 9-1 16q3-8 9-10q-2 7-5 12z"
			fill="var(--pw-grass-front)"
			transform={`translate(${x} ${y})`}
		/>
	);
}

export function IslandScene() {
	return (
		<>
			{/* High sky: the sun (the moon at night), clouds, birds, stars and two floating islands. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-80"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--pw-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<circle cx="1010" cy="100" fill="var(--pw-sun-halo)" r="76" />
				<circle cx="1010" cy="100" fill="var(--pw-sun-halo)" r="58" />
				<circle cx="1010" cy="100" fill="var(--pw-sun)" r="40" />
				<g fill="var(--pw-sun-mark)">
					<circle cx="996" cy="90" r="8" />
					<circle cx="1024" cy="110" r="5.5" />
					<circle cx="1000" cy="117" r="3.5" />
				</g>
				<Cloud x={1130} y={176} />
				<Cloud scale={0.7} x={1420} y={36} />
				<Cloud scale={0.5} x={1200} y={270} />
				<path
					d="M1180 128q6-6 12 0q6-6 12 0M1214 146q5-5 10 0q5-5 10 0M1160 156q4-4 8 0q4-4 8 0"
					fill="none"
					stroke="var(--pw-bird)"
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeWidth="2.5"
				/>
				<g className="game-drift">
					<SkyIsland x={1390} y={236} />
					<SkyIsland scale={0.5} x={1530} y={128} />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--pw-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<Cloud scale={0.8} x={1440} y={150} />

				{/* The far volcano, glowing at night, and its plume. */}
				<g>
					<path
						d="M690 250C800 236 900 164 968 100h64C1100 164 1200 236 1330 250z"
						fill="var(--pw-volcano)"
					/>
					<path
						d="M1000 100h32C1100 164 1200 236 1330 250H1090C1060 196 1024 140 1000 100z"
						fill="var(--pw-volcano-shade)"
					/>
					<path
						d="M760 250C850 234 900 222 934 212q34 9 62-2 44 15 88 6 70 24 166 34z"
						fill="var(--pw-volcano-green)"
					/>
					<ellipse
						className="game-pulse"
						cx="1000"
						cy="102"
						fill="var(--pw-crater-glow)"
						rx="44"
						ry="16"
					/>
					<ellipse cx="1000" cy="101" fill="var(--pw-crater)" rx="28" ry="4" />
					<path
						d="M984 103q-4 20-16 38q-7 11-5 24q9-13 14-26q6-16 13-36zM1014 103q3 18 14 30q9 10 9 22q-9-9-15-19q-8-13-14-33z"
						fill="var(--pw-lava)"
					/>
					<g className="game-drift" fill="var(--pw-smoke)">
						<circle cx="1004" cy="84" r="11" />
						<circle cx="1018" cy="62" r="15" />
						<circle cx="1040" cy="38" r="19" />
						<circle cx="1070" cy="14" r="23" />
					</g>
				</g>

				{/* Low islands on the horizon. */}
				<path
					d="M0 250v-20q40-16 90-12t90 8q40-14 90-8t60 32zM1250 250q40-24 90-22t70 12q40-12 90-8t100 2v16z"
					fill="var(--pw-far)"
				/>

				{/* The lagoon: deep water far out, bright shallows by the beach. */}
				<rect fill="var(--pw-sea-deep)" height="190" width="1600" y={HORIZON} />
				<rect fill="var(--pw-sea-light)" height="3" width="1600" y={HORIZON} />
				<path
					d="M0 440V272q100-6 200 0t200 0 200 0 200 0 200 0 200 0 200 0 200 0V440z"
					fill="var(--pw-sea)"
				/>
				<path
					d="M0 440V296q80-7 160 0t160 0 160 0 160 0 160 0 160 0 160 0 160 0 160 0 160 0V440z"
					fill="var(--pw-sea-shallow)"
				/>
				<path
					d="M610 262h40M700 284h30M840 266h52M1130 280h44M1210 264h30M960 260h80M974 270h52M948 280h104M980 290h40"
					stroke="var(--pw-glint)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* A small outrigger canoe under sail. */}
				<g transform="translate(640 268)">
					<path d="M-22 0h44l-6 6h-32z" fill="var(--pw-wood-dark)" />
					<path
						d="M-10 4l-6 6h-12"
						fill="none"
						stroke="var(--pw-wood-dark)"
						strokeWidth="2"
					/>
					<path d="M0 0v-34" stroke="var(--pw-wood-dark)" strokeWidth="2" />
					<path d="M2-32q14 14 14 30H2z" fill="var(--pw-sail)" />
					<path d="M-2-28q-10 12-12 26h12z" fill="var(--pw-sail-shade)" />
				</g>

				{/* The beach: wet sand at the waterline, then dry sand. */}
				<path
					d="M300 440V334C420 324 520 310 640 308S880 310 1000 316 1220 328 1320 338V440z"
					fill="var(--pw-foam)"
				/>
				<path
					d="M300 440V339C420 329 520 315 640 313S880 315 1000 321 1220 333 1320 343V440z"
					fill="var(--pw-sand-wet)"
				/>
				<path
					d="M300 440V345C420 335 520 322 640 320S880 322 1000 328 1220 340 1320 350V440z"
					fill="var(--pw-sand)"
				/>
				<path
					d="M380 380q40-6 80 0M560 352q30-4 60 0M1180 372q30-5 60 0"
					fill="none"
					stroke="var(--pw-sand-shade)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* The hill on the left, with palms and a sleeping blob. */}
				<path
					d="M0 440V232C80 218 180 214 260 222S430 258 520 284 640 320 700 340V440z"
					fill="var(--pw-hill-far)"
				/>
				<path
					d="M0 440V268C90 254 200 258 300 274S470 310 570 344V440z"
					fill="var(--pw-hill)"
				/>
				<path
					d="M0 440V318C120 310 260 316 380 340S520 384 560 440z"
					fill="var(--pw-hill-shade)"
				/>
				<Palm lean={12} scale={0.66} x={20} y={240} />
				<Palm lean={16} scale={0.7} x={336} y={268} />
				<Blob coat="sun" kind="curl" scale={0.85} sleepy x={392} y={292} />
				<Palm lean={30} scale={1.2} x={470} y={312} />

				{/* The hill on the right, with palms and a waving blob. */}
				<path
					d="M1600 440V236C1540 230 1480 238 1420 256S1300 300 1220 336V440z"
					fill="var(--pw-hill-far)"
				/>
				<path
					d="M1600 440V268C1530 264 1460 278 1400 300S1300 340 1260 360V440z"
					fill="var(--pw-hill)"
				/>
				<Palm lean={-14} scale={1} x={1548} y={252} />
				<Palm lean={6} scale={0.8} x={1596} y={248} />
				<Palm lean={-24} scale={0.85} x={1352} y={286} />
				<Blob coat="water" kind="ears" scale={0.85} x={1444} y={292} />

				{/* The jetty, a blob fishing off its end and one swimming by. */}
				<g>
					<path
						d="M1048 286v14M1072 286v12M1030 318v12M1060 318v10"
						stroke="var(--pw-wood-dark)"
						strokeWidth="4"
					/>
					<path
						d={`M992 ${JETTY_NEAR}H1040L1074 ${JETTY_FAR}H1050z`}
						fill="var(--pw-wood)"
					/>
					<path
						d={JETTY_PLANKS}
						stroke="var(--pw-wood-dark)"
						strokeWidth="1.5"
					/>
					<path
						d={`M992 ${JETTY_NEAR}H1040v4H992z`}
						fill="var(--pw-wood-dark)"
					/>
					<Blob coat="sun" kind="curl" scale={0.8} x={1062} y={292} />
					<path
						d="M1074 280l34-32"
						stroke="var(--pw-wood-dark)"
						strokeLinecap="round"
						strokeWidth="2.5"
					/>
					<path
						d="M1108 248q8 24 8 52"
						fill="none"
						stroke="var(--pw-string)"
						strokeWidth="1"
					/>
					<circle cx="1116" cy="300" fill="var(--pw-lantern-a)" r="2.8" />
					<path
						d="M1106 304q10 4 20 0"
						fill="none"
						stroke="var(--pw-foam)"
						strokeLinecap="round"
						strokeWidth="2"
					/>
					<Blob coat="water" kind="drop" scale={0.85} x={1004} y={308} />
					<path
						d="M980 303q8-3 16 0t16 0t16 0v9h-48z"
						fill="var(--pw-sea-shallow)"
					/>
					<path
						d="M976 303q10 5 20 0M1010 304q10 5 20 0"
						fill="none"
						stroke="var(--pw-foam)"
						strokeLinecap="round"
						strokeWidth="2"
					/>
				</g>

				{/* Palms framing the camp. */}
				<Palm lean={22} scale={1.3} x={560} y={352} />
				<Palm lean={-30} scale={1.4} x={1108} y={360} />

				{/* The lantern string and its post. */}
				<path d="M966 360V286h5v74z" fill="var(--pw-wood-dark)" />
				<path
					d={STRING}
					fill="none"
					stroke="var(--pw-string)"
					strokeWidth="1.5"
				/>
				{LANTERNS.map(({ at, coat }) => (
					<Lantern at={at} coat={coat} key={at.join("-")} />
				))}

				{/* The hut on stilts: plank walls, two windows, a thatched roof. */}
				<g>
					<ellipse cx="764" cy="358" fill="var(--pw-shadow)" rx="80" ry="6" />
					<path
						d="M712 320v38M764 320v38M816 320v38"
						stroke="var(--pw-wood-dark)"
						strokeWidth="6"
					/>
					<path
						d="M712 326l52 26M764 326l-52 26M764 326l52 26M816 326l-52 26"
						stroke="var(--pw-wood-dark)"
						strokeWidth="2"
					/>
					{/* A chest stowed under the floor. */}
					<rect fill="var(--pw-wood)" height="18" width="30" x="726" y="340" />
					<rect
						fill="var(--pw-wood-dark)"
						height="4"
						width="30"
						x="726"
						y="346"
					/>
					<rect fill="var(--pw-metal)" height="7" width="6" x="738" y="345" />
					<ellipse
						className="game-pulse"
						cx="764"
						cy="296"
						fill="var(--pw-glow-halo)"
						rx="62"
						ry="36"
					/>
					<rect fill="var(--pw-wood)" height="52" width="100" x="714" y="264" />
					<rect
						fill="var(--pw-wood-shade)"
						height="52"
						width="22"
						x="792"
						y="264"
					/>
					<path
						d={WALL_PLANKS.map((x) => `M${x} 264v52`).join("")}
						opacity="0.45"
						stroke="var(--pw-wood-dark)"
						strokeWidth="1.5"
					/>
					<path d="M752 316v-26a12 12 0 0 1 24 0v26z" fill="var(--pw-door)" />
					<circle cx="733" cy="288" fill="var(--pw-window)" r="8" />
					<circle
						cx="733"
						cy="288"
						fill="none"
						r="8"
						stroke="var(--pw-wood-dark)"
						strokeWidth="3"
					/>
					<path
						d="M733 280v16M725 288h16"
						stroke="var(--pw-wood-dark)"
						strokeWidth="2"
					/>
					<rect
						fill="var(--pw-window)"
						height="14"
						width="12"
						x="794"
						y="282"
					/>
					<path
						d="M794 282h12v14h-12zM800 282v14"
						fill="none"
						stroke="var(--pw-wood-dark)"
						strokeWidth="2.5"
					/>
					<rect fill="var(--pw-wood)" height="8" width="132" x="698" y="314" />
					<rect
						fill="var(--pw-wood-dark)"
						height="3"
						width="132"
						x="698"
						y="320"
					/>
					{/* The ladder down to the sand. */}
					<path
						d="M824 316l10 42M838 316l10 42M827 328h14M830 340h14M833 352h14"
						stroke="var(--pw-wood-dark)"
						strokeLinecap="round"
						strokeWidth="2.5"
					/>
					<path d={ROOF} fill="var(--pw-thatch)" />
					<path
						d={`M${ROOF_LEFT} ${ROOF_EAVE}L${ROOF_APEX[0]} ${ROOF_APEX[1]}L${ROOF_APEX[0] - 14} ${ROOF_EAVE + 4}z`}
						fill="var(--pw-thatch-dark)"
						opacity="0.55"
					/>
					<path
						d={ROOF_STRAW}
						opacity="0.6"
						stroke="var(--pw-thatch-dark)"
						strokeLinecap="round"
						strokeWidth="2"
					/>
					<path
						d={`M${ROOF_LEFT + 18} 252h124`}
						stroke="var(--pw-thatch-dark)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
					<path d="M754 206l10-14 10 14z" fill="var(--pw-wood-dark)" />
					<path
						d="M764 194v-26"
						stroke="var(--pw-wood-dark)"
						strokeWidth="2.5"
					/>
					<path d="M766 168l24 7-24 7z" fill="var(--pw-flag)" />
				</g>

				{/* The workbench, and a sprouting blob hammering at it. */}
				<g>
					<path
						d="M882 336v22M950 336v22"
						stroke="var(--pw-wood-dark)"
						strokeWidth="6"
					/>
					<path d="M882 350h68" stroke="var(--pw-wood-dark)" strokeWidth="4" />
					<rect
						fill="var(--pw-wood-light)"
						height="9"
						rx="2"
						width="90"
						x="872"
						y="328"
					/>
					<rect fill="var(--pw-wood)" height="3" width="90" x="872" y="334" />
					<path d="M876 328v-9h12v9z" fill="var(--pw-metal-dark)" />
					<path d="M930 328v-6l20-4v10z" fill="var(--pw-metal)" />
					<rect
						fill="var(--pw-flag)"
						height="8"
						rx="2"
						width="8"
						x="950"
						y="318"
					/>
					<rect
						fill="var(--pw-wood)"
						height="6"
						transform="rotate(-8 906 322)"
						width="26"
						x="893"
						y="320"
					/>
					<Blob coat="leaf" kind="sprout" scale={1.05} x={902} y={372}>
						<g transform="translate(17 -18) rotate(-30)">
							<path
								d="M0 0v-20"
								stroke="var(--pw-wood-dark)"
								strokeLinecap="round"
								strokeWidth="3"
							/>
							<rect
								fill="var(--pw-metal)"
								height="8"
								rx="1.5"
								width="16"
								x="-8"
								y="-26"
							/>
						</g>
					</Blob>
				</g>

				{/* The campfire, with an eared blob toasting fruit over it. */}
				<Campfire x={650} y={362} />
				<Blob coat="coral" kind="ears" scale={1.15} x={604} y={366}>
					<path
						d="M15-14l26-14"
						stroke="var(--pw-wood-dark)"
						strokeLinecap="round"
						strokeWidth="2.5"
					/>
					<circle cx="42" cy="-29" fill="var(--pw-fruit)" r="4.5" />
				</Blob>
				<path
					d="M676 368h28"
					stroke="var(--pw-wood)"
					strokeLinecap="round"
					strokeWidth="9"
				/>

				{/* Two blobs carrying a log home along the beach. */}
				<g>
					<Blob coat="leaf" kind="sprout" scale={0.95} x={1190} y={380} />
					<Blob coat="coral" flip kind="ears" scale={0.95} x={1258} y={382} />
					<path
						d="M1176 346l94 3"
						stroke="var(--pw-wood)"
						strokeLinecap="round"
						strokeWidth="9"
					/>
					<circle cx="1270" cy="349" fill="var(--pw-wood-light)" r="4" />
				</g>

				{/* The meadow in front. */}
				<path
					d="M0 440V376C200 364 400 386 600 382S1000 388 1200 380 1500 372 1600 378V440z"
					fill="var(--pw-grass)"
				/>
				<path
					d="M0 440V414C240 406 480 418 720 414S1200 420 1600 410V440z"
					fill="var(--pw-grass-front)"
				/>
				{TUFTS.map((x) => (
					<Tuft key={x} x={x} y={384} />
				))}
				<Rock scale={0.9} x={528} y={400} />
				<Rock scale={1.2} x={1140} y={404} />
				<Flower coat="a" x={300} y={404} />
				<Flower coat="b" scale={0.8} x={476} y={420} />
				<Flower coat="a" scale={0.9} x={600} y={402} />
				<Flower coat="b" x={1050} y={406} />
				<Flower coat="a" scale={0.8} x={1260} y={412} />
				<Flower coat="b" scale={0.9} x={1376} y={402} />

				{/* Up front: big leaves at the corners. */}
				<BigLeaf scale={0.9} tilt={-38} x={30} y={450} />
				<BigLeaf scale={1.1} tilt={-8} x={110} y={456} />
				<BigLeaf scale={0.8} tilt={24} x={190} y={450} />
				<BigLeaf scale={0.85} tilt={-22} x={1420} y={452} />
				<BigLeaf scale={1.1} tilt={12} x={1500} y={456} />
				<BigLeaf scale={0.95} tilt={40} x={1580} y={450} />
			</svg>
		</>
	);
}
