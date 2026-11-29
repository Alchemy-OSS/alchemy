/**
 * The backdrop of the Left 4 Dead 2 page: an original flat illustration of a
 * flooded bayou at the end of the day. Bald cypresses hung with moss stand in
 * still water, a shack on stilts keeps a red steel door with a scrawl beside
 * it, a road flare burns at the end of a rickety dock, and a pickup sits
 * stalled on the levee while smoke rises from somewhere far off. Colours are
 * CSS variables (`--l4-*` in themes/l4d2.css) for a hazy dusk and for a
 * swamp night lit by the flare.
 */

const HORIZON = 286;

/** Park and Miller's generator: exact in doubles, the same in every engine. */
function random(seed: number) {
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

const round = (value: number) => Math.round(value * 10) / 10;

/** An ellipse as a path, so a whole treeline can be one element. */
const oval = (cx: number, cy: number, rx: number, ry: number) =>
	`M${round(cx - rx)} ${round(cy)}a${round(rx)} ${round(ry)} 0 1 0 ${round(rx * 2)} 0a${round(rx)} ${round(ry)} 0 1 0 ${round(-rx * 2)} 0z`;

/** A strand of hanging moss: a narrow teardrop that points down. */
const drape = (x: number, y: number, length: number, width = 6) =>
	`M${round(x - width / 2)} ${round(y)}q${round(width / 4)} ${round(length * 0.6)} ${round(width / 2)} ${round(length)}q${round(width / 4)} ${round(-length * 0.6)} ${round(width / 2)} ${round(-length)}z`;

/** Repeatable scatter of points, so the server and the browser agree. */
function scatter(
	count: number,
	seed: number,
	[left, right]: [number, number],
	[top, bottom]: [number, number]
) {
	const next = random(seed);
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(left + next() * (right - left));
		const y = Math.round(top + next() * (bottom - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

const HIGH_STARS = scatter(60, 5, [0, 1600], [8, 430]);
const LOW_STARS = scatter(30, 19, [0, 1600], [12, 220]);
const FIREFLIES = scatter(30, 31, [180, 1520], [214, 382]);

/** A clump of foliage: three lumps over a flattish base. */
const clump = (cx: number, cy: number, rx: number, ry: number) =>
	oval(cx - rx * 0.42, cy + ry * 0.2, rx * 0.62, ry * 0.9) +
	oval(cx, cy - ry * 0.1, rx * 0.68, ry * 1.1) +
	oval(cx + rx * 0.45, cy + ry * 0.25, rx * 0.58, ry * 0.85);

/**
 * A stretch of distant shore: a band of low growth, and cypresses rising out
 * of it with their crowns in uneven tiers. One path for the trees, one for
 * the moss that hangs under the crowns.
 */
function treeline(
	seed: number,
	[from, to]: [number, number],
	base: number,
	[low, high]: [number, number],
	[narrow, wide]: [number, number]
) {
	const next = random(seed);
	let trees = "";
	let moss = "";
	for (let x = from; x < to; x += narrow * 0.9) {
		trees += oval(
			x,
			base - 2,
			narrow * (0.9 + next() * 0.7),
			low * (0.42 + next() * 0.3)
		);
	}
	for (
		let x = from + next() * narrow;
		x < to;
		x += narrow * (1.8 + next() * 2.4)
	) {
		const h = low + next() * (high - low);
		const w = narrow + next() * (wide - narrow);
		const lean = (next() - 0.5) * w * 0.3;
		trees += `M${round(x - w * 0.1)} ${base}L${round(x + lean - w * 0.03)} ${round(base - h)}h${round(w * 0.06)}L${round(x + w * 0.1)} ${base}z`;
		// Tiers of foliage from the top down to the undergrowth, with gaps
		// between them where the trunk shows through.
		for (let cy = base - h; cy < base - low * 0.5; ) {
			const rx = w * (0.48 + next() * 0.3);
			const ry = rx * 0.36;
			const cx = x + (lean * (base - cy)) / h + (next() - 0.5) * w * 0.35;
			trees += clump(cx, cy, rx, ry);
			moss += drape(
				cx - rx * 0.35,
				cy + ry * 0.4,
				h * (0.1 + next() * 0.12),
				w * 0.09
			);
			moss += drape(
				cx + rx * 0.3,
				cy + ry * 0.4,
				h * (0.06 + next() * 0.1),
				w * 0.09
			);
			cy += Math.max(ry * 1.7, 5);
		}
	}
	return { moss, trees };
}

const FAR_LINE = treeline(11, [-10, 1620], HORIZON, [22, 52], [14, 26]);
const MID_LEFT = treeline(17, [-20, 500], HORIZON + 4, [60, 108], [30, 46]);
const MID_RIGHT = treeline(29, [1100, 1640], HORIZON + 4, [66, 120], [30, 48]);

/** The crowns of a near cypress, around the foot of its trunk. */
const CROWNS: { cx: number; cy: number; rx: number; ry: number }[] = [
	{ cx: -58, cy: -186, rx: 38, ry: 13 },
	{ cx: 60, cy: -156, rx: 40, ry: 13 },
	{ cx: -48, cy: -122, rx: 30, ry: 11 },
	{ cx: 30, cy: -212, rx: 34, ry: 13 },
	{ cx: -22, cy: -224, rx: 30, ry: 12 },
	{ cx: 6, cy: -238, rx: 20, ry: 10 },
];
const CROWN_SHAPES = CROWNS.map(({ cx, cy, rx, ry }) =>
	clump(cx, cy, rx, ry)
).join("");
const CROWN_LIGHT = CROWNS.map(
	({ cx, cy, rx, ry }) =>
		oval(cx + rx * 0.12, cy - ry * 0.5, rx * 0.42, ry * 0.6) +
		oval(cx + rx * 0.56, cy, rx * 0.3, ry * 0.5)
).join("");
/** The trunk: narrow and tall, flaring wide where it meets the water. */
const TRUNK = "M-26 0c12-6 15-22 17-48l3-150h12l3 150c2 26 5 42 17 48z";
const BRANCHES = CROWNS.filter(({ cx }) => Math.abs(cx) > 12)
	.map(
		({ cx, cy }) =>
			`M${cx > 0 ? 4 : -4} ${cy + 20}L${round(cx * 0.7)} ${cy + 3}`
	)
	.join("");
const MOSS = CROWNS.flatMap(({ cx, cy, rx, ry }, index) =>
	[0, 1, 2, 3].map((step) =>
		drape(
			cx + rx * (-0.65 + step * 0.43),
			cy + ry * 0.4,
			14 + ((index * 7 + step * 13) % 5) * 7
		)
	)
).join("");

/** A bald cypress standing in the water. The lit side faces the sun. */
function Cypress({
	flip,
	scale = 1,
	x,
	y,
}: {
	flip?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		>
			<path d={TRUNK} fill="var(--l4-reflect)" transform="scale(1 -0.4)" />
			<path
				d={BRANCHES}
				fill="none"
				stroke="var(--l4-tree)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<path d={TRUNK} fill="var(--l4-tree)" />
			<path
				d="M4-198l2 150c2 26 5 42 17 48h-8c-8-6-11-22-12-48z"
				fill="var(--l4-tree-light)"
			/>
			<path
				d="M-44 4l5-14 5 14zM36 3l4-11 4 11zM-60 5l3-8 3 8zM52 4l3-7 3 7z"
				fill="var(--l4-tree)"
			/>
			<path d={CROWN_SHAPES} fill="var(--l4-tree)" />
			<path d={CROWN_LIGHT} fill="var(--l4-tree-light)" />
			<path d={MOSS} fill="var(--l4-moss)" />
		</g>
	);
}

/** A clump of reeds with two cattails. */
function Reeds({
	front,
	scale = 1,
	x,
	y,
}: {
	front?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M-10 0q-2-30-12-52M-4 0q-1-40-3-72M2 0q2-34 10-62M8 0q6-22 18-38M-14 0q-8-14-20-22M12 0q2-46-2-82"
				fill="none"
				stroke={front ? "var(--l4-near)" : "var(--l4-reed)"}
				strokeLinecap="round"
				strokeWidth="2.5"
			/>
			<rect
				fill="var(--l4-reed-top)"
				height="16"
				rx="2.5"
				width="5"
				x="-9.5"
				y="-70"
			/>
			<rect
				fill="var(--l4-reed-top)"
				height="14"
				rx="2.5"
				width="5"
				x="7.5"
				y="-78"
			/>
		</g>
	);
}

/** A lily pad with its notch, and sometimes a flower. */
function Pad({
	flower,
	r,
	x,
	y,
}: {
	flower?: boolean;
	r: number;
	x: number;
	y: number;
}) {
	const ry = round(r * 0.32);
	return (
		<g>
			<path
				d={`M${x} ${y}L${x + r} ${y - 1}A${r} ${ry} 0 1 0 ${x + r} ${y + 1}z`}
				fill="var(--l4-pad)"
			/>
			<path
				d={`M${x - r * 0.7} ${y - ry * 0.3}q${r * 0.5} ${-ry * 0.7} ${r * 1.1} ${-ry * 0.5}`}
				fill="none"
				stroke="var(--l4-pad-light)"
				strokeWidth="1.5"
			/>
			{flower ? (
				<circle
					cx={x - r * 0.3}
					cy={y - ry * 0.6}
					fill="var(--l4-flower)"
					r="2.6"
				/>
			) : null}
		</g>
	);
}

/** An oil drum with two hoops. */
function Barrel({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill={fill} height="24" rx="2" width="17" x="-8.5" y="-24" />
			<rect
				fill="var(--l4-ink)"
				height="24"
				opacity="0.22"
				width="5"
				x="3.5"
				y="-24"
			/>
			<path
				d="M-8.5-17h17M-8.5-7h17"
				opacity="0.5"
				stroke="var(--l4-ink)"
				strokeWidth="1.6"
			/>
		</g>
	);
}

const FAR_RIPPLES =
	"M60 300h44M180 296h30M300 306h56M420 298h36M760 300h40M880 296h28M980 306h50M1120 298h40M1260 304h60M1400 296h34M1500 308h46";
const NEAR_RIPPLES =
	"M40 352h70M210 366h52M380 344h46M470 392h60M760 360h56M900 350h40M1000 382h64M1150 372h50M1320 350h40M300 420h64M720 426h80";
const SUN_GLINTS =
	"M606 293h88M620 301h60M600 309h100M626 317h48M612 325h76M634 333h32M620 341h54";
const STILTS = [730, 766, 806, 850, 894, 934, 962];
const WALL_SEAMS = Array.from({ length: 13 }, (_, index) => 770 + index * 10);
const ROOF_RIBS = Array.from({ length: 17 }, (_, index) => 772 + index * 8);
const PADS: [number, number, number, boolean?][] = [
	[300, 398, 12, true],
	[480, 372, 11],
	[512, 386, 8],
	[560, 410, 12, true],
	[648, 402, 15],
	[694, 396, 8],
	[766, 372, 10],
	[798, 384, 14, true],
	[842, 394, 9],
	[880, 414, 13],
	[938, 378, 12],
	[1004, 400, 10, true],
	[1100, 406, 12],
	[1176, 392, 9],
];

export function BayouScene() {
	const half = Math.ceil(FIREFLIES.length / 2);
	return (
		<>
			{/* Stars, high haze and a few birds, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--l4-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--l4-cloud)">
					<rect height="7" rx="3.5" width="260" x="980" y="110" />
					<rect height="5" rx="2.5" width="130" x="1060" y="124" />
					<rect height="7" rx="3.5" width="200" x="1330" y="200" />
					<rect height="5" rx="2.5" width="100" x="1300" y="214" />
					<rect height="6" rx="3" width="160" x="840" y="262" />
				</g>
				<path
					d="M1180 150q6-6 12 0q6-6 12 0M1216 132q5-5 10 0q5-5 10 0M1150 172q4-4 8 0q4-4 8 0"
					fill="none"
					stroke="var(--l4-bird)"
					strokeLinecap="round"
					strokeWidth="2"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, bars of haze, and the sun or the moon. */}
				<g fill="var(--l4-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--l4-cloud)">
					<rect height="8" rx="4" width="200" x="230" y="196" />
					<rect height="6" rx="3" width="100" x="300" y="210" />
					<rect height="8" rx="4" width="220" x="1020" y="176" />
					<rect height="6" rx="3" width="120" x="1110" y="190" />
					<rect height="6" rx="3" width="150" x="430" y="234" />
				</g>
				<circle cx="650" cy="244" fill="var(--l4-sun-halo-far)" r="128" />
				<circle cx="650" cy="244" fill="var(--l4-sun-halo)" r="88" />
				<circle cx="650" cy="244" fill="var(--l4-sun)" r="56" />
				<g fill="var(--l4-sun-mark)">
					<circle cx="630" cy="220" r="8" />
					<circle cx="664" cy="210" r="5" />
					<circle cx="672" cy="236" r="10" />
					<circle cx="640" cy="248" r="4.5" />
				</g>

				{/* Smoke from somewhere far off, beyond the trees. */}
				<ellipse
					cx="1210"
					cy="282"
					fill="var(--l4-fire-glow)"
					rx="90"
					ry="34"
				/>
				<g className="game-drift" fill="var(--l4-smoke)">
					<circle cx="1192" cy="272" r="10" />
					<circle cx="1198" cy="254" r="13" />
					<circle cx="1188" cy="238" r="12" />
					<circle cx="1206" cy="226" r="16" />
					<circle cx="1198" cy="204" r="17" />
					<circle cx="1222" cy="196" r="19" />
					<circle cx="1216" cy="170" r="21" />
					<circle cx="1244" cy="160" r="22" />
					<circle cx="1246" cy="132" r="24" />
					<circle cx="1280" cy="124" r="24" />
					<circle cx="1290" cy="98" r="22" />
					<circle cx="1322" cy="100" r="18" />
				</g>

				{/* The far shore, half lost in the haze. */}
				<path d={FAR_LINE.trees} fill="var(--l4-tree-far)" />
				<path d={FAR_LINE.moss} fill="var(--l4-moss-far)" />
				<rect
					fill="var(--l4-tree-far)"
					height="6"
					width="1600"
					y={HORIZON - 4}
				/>
				<rect fill="var(--l4-fog)" height="24" width="1600" y={HORIZON - 22} />

				{/* Nearer stands of cypress on either side of the open water. */}
				<path d={MID_LEFT.trees} fill="var(--l4-tree-mid)" />
				<path d={MID_LEFT.moss} fill="var(--l4-moss-mid)" />
				<path d={MID_RIGHT.trees} fill="var(--l4-tree-mid)" />
				<path d={MID_RIGHT.moss} fill="var(--l4-moss-mid)" />

				{/* The water, with the low light lying on it. */}
				<rect
					fill="var(--l4-water)"
					height={440 - HORIZON}
					width="1600"
					y={HORIZON}
				/>
				<path
					d="M0 440V376q200-10 400-4t400 6 400-8 400 2V440z"
					fill="var(--l4-water-deep)"
				/>
				<rect fill="var(--l4-water-line)" height="3" width="1600" y={HORIZON} />
				<path
					d={FAR_RIPPLES}
					stroke="var(--l4-water-line)"
					strokeLinecap="round"
					strokeWidth="2"
				/>
				<path
					d={SUN_GLINTS}
					stroke="var(--l4-glint)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<rect fill="var(--l4-fog-near)" height="12" width="1600" y="300" />

				{/* Cypresses further back on the left. */}
				<Cypress scale={0.46} x={430} y={334} />
				<Cypress scale={0.6} x={276} y={356} />

				{/* The dock, its piles, and a flat boat tied up beneath it. */}
				<g>
					<path
						d="M592 350h5v14h-5zM634 350h5v12h-5zM670 350h5v14h-5zM702 350h5v12h-5z"
						fill="var(--l4-reflect)"
					/>
					<path
						d="M592 310h5v40h-5zM634 318h5v32h-5zM670 312h5v38h-5zM702 318h5v32h-5z"
						fill="var(--l4-wood-dark)"
					/>
					<path
						d="M597 334l37-10M639 324l31 12M675 336l27-10"
						stroke="var(--l4-wood-dark)"
						strokeWidth="2"
					/>
					<path
						d="M584 318h36v6h-36zM624 318h30v6h-30zM664 318h48v6h-48z"
						fill="var(--l4-plank)"
					/>
					<path
						d="M584 318h36M624 318h30M664 318h48"
						stroke="var(--l4-wood-light)"
						strokeWidth="1.5"
					/>
					<path d="M655 323l-3 16 4 1 5-16z" fill="var(--l4-plank)" />
					<ellipse cx="648" cy="352" fill="var(--l4-reflect)" rx="46" ry="4" />
					<path d="M606 336h82l-6 13h-70z" fill="var(--l4-boat)" />
					<path
						d="M608 340h78"
						stroke="var(--l4-boat-dark)"
						strokeWidth="2.5"
					/>
					<path d="M688 326h11v12h-4v12h-3v-12h-4z" fill="var(--l4-motor)" />
					<path
						d="M636 320q-4 10-18 16"
						fill="none"
						stroke="var(--l4-rope)"
						strokeWidth="1.5"
					/>
				</g>

				{/* A road flare stuck in the end of the dock, lighting the water. */}
				<g>
					<path
						d="M584 356h36M588 368h28M582 380h40M590 392h24M586 404h32"
						stroke="var(--l4-flare-water)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
					<g fill="var(--l4-flare-halo)">
						<circle cx="603" cy="302" r="132" />
						<circle cx="603" cy="302" r="96" />
						<circle cx="603" cy="302" r="66" />
					</g>
					<g className="game-pulse" fill="var(--l4-flare-glow)">
						<circle cx="603" cy="302" r="40" />
						<circle cx="603" cy="302" r="22" />
					</g>
					<circle cx="603" cy="302" fill="var(--l4-flare-glow)" r="11" />
					<g className="game-drift" fill="var(--l4-flare-smoke)">
						<circle cx="600" cy="288" r="3.5" />
						<circle cx="592" cy="277" r="4.5" />
						<circle cx="582" cy="263" r="5.5" />
						<circle cx="568" cy="246" r="6.5" />
						<circle cx="550" cy="226" r="7.5" />
					</g>
					<path
						d="M597 319l5-15"
						stroke="var(--l4-flare)"
						strokeLinecap="round"
						strokeWidth="4"
					/>
					<circle cx="603" cy="302" fill="var(--l4-flare-core)" r="4.5" />
				</g>

				{/* The shack on stilts. */}
				<g>
					<path
						d={STILTS.map((x) => `M${x} 344h5v14h-5z`).join("")}
						fill="var(--l4-reflect)"
					/>
					<path
						d={STILTS.map((x) => `M${x} 304h5v40h-5z`).join("")}
						fill="var(--l4-wood-dark)"
					/>
					<path
						d="M735 310l31 28M766 310l-31 28M855 310l39 28M894 310l-39 28M939 310l23 28"
						stroke="var(--l4-wood-dark)"
						strokeWidth="2"
					/>

					{/* Steps down to the dock, and the porch rail. */}
					<path
						d="M726 302L708 320"
						stroke="var(--l4-wood-dark)"
						strokeWidth="3"
					/>
					<path
						d="M712 314h10M718 308h10"
						stroke="var(--l4-plank)"
						strokeWidth="3"
					/>
					<path
						d="M727 279h3v20h-3zM742 279h3v20h-3zM757 279h3v20h-3z"
						fill="var(--l4-wood-dark)"
					/>
					<rect fill="var(--l4-plank)" height="3" width="38" x="724" y="280" />

					{/* The main room. */}
					<rect fill="var(--l4-wood)" height="66" width="150" x="760" y="232" />
					<rect
						fill="var(--l4-wood-light)"
						height="66"
						width="10"
						x="760"
						y="232"
					/>
					<rect
						fill="var(--l4-wood-light)"
						height="66"
						width="10"
						x="850"
						y="232"
					/>
					<path
						d={WALL_SEAMS.map((x) => `M${x} 232v66`).join("")}
						opacity="0.45"
						stroke="var(--l4-wood-dark)"
						strokeWidth="1.5"
					/>

					{/* The red steel door, its lamp, and what someone wrote beside it. */}
					<path d="M772 246L756 298H832L816 246z" fill="var(--l4-glow-halo)" />
					<rect
						fill="var(--l4-door-frame)"
						height="52"
						width="40"
						x="774"
						y="246"
					/>
					<rect fill="var(--l4-door)" height="48" width="32" x="778" y="250" />
					<path
						d="M782 254h24v17h-24zM782 276h24v18h-24z"
						fill="none"
						stroke="var(--l4-door-dark)"
						strokeWidth="2"
					/>
					<rect
						fill="var(--l4-door-light)"
						height="48"
						width="5"
						x="778"
						y="250"
					/>
					<path
						d="M777 256h4v6h-4zM777 286h4v6h-4z"
						fill="var(--l4-door-frame)"
					/>
					<rect
						fill="var(--l4-door-frame)"
						height="4"
						rx="1"
						width="10"
						x="796"
						y="272"
					/>
					<circle cx="794" cy="240" fill="var(--l4-glow-halo)" r="34" />
					<circle cx="794" cy="240" fill="var(--l4-glow)" r="12" />
					<path
						d="M794 232v-4h-8"
						fill="none"
						stroke="var(--l4-door-frame)"
						strokeWidth="2"
					/>
					<circle cx="794" cy="236" fill="var(--l4-lamp)" r="3.6" />
					<path
						d="M847 258c-9-3-18-2-27 2M826 255l-6 5 7 4M824 277v13M830 276v13M836 277v13M842 276v13M820 288l26-9"
						fill="none"
						stroke="var(--l4-scrawl)"
						strokeLinecap="round"
						strokeLinejoin="round"
						strokeWidth="2.4"
					/>

					{/* A boarded window with a light still on inside. */}
					<ellipse
						cx="881"
						cy="262"
						fill="var(--l4-glow-halo)"
						rx="36"
						ry="24"
					/>
					<rect
						fill="var(--l4-wood-dark)"
						height="32"
						width="38"
						x="862"
						y="246"
					/>
					<rect
						fill="var(--l4-window)"
						height="26"
						width="32"
						x="865"
						y="249"
					/>
					<path
						d="M860 254l42 16M860 270l42-14"
						stroke="var(--l4-plank)"
						strokeWidth="5"
					/>

					{/* The lean-to, patched with odd boards. */}
					<rect
						fill="var(--l4-wood-light)"
						height="44"
						width="50"
						x="910"
						y="254"
					/>
					<path
						d="M920 254v44M932 254v44M944 254v44"
						opacity="0.45"
						stroke="var(--l4-wood-dark)"
						strokeWidth="1.5"
					/>
					<rect fill="var(--l4-ink)" height="12" width="14" x="926" y="266" />
					<path d="M904 258l62 8v-6l-62-12z" fill="var(--l4-rust)" />

					{/* The tin roof, rusting, with an aerial and a stovepipe. */}
					<path
						d="M780 194v-30M770 172h20M773 180h14M776 166l4-6 4 6"
						fill="none"
						stroke="var(--l4-roof-dark)"
						strokeWidth="2"
					/>
					<rect
						fill="var(--l4-roof-dark)"
						height="26"
						width="7"
						x="884"
						y="172"
					/>
					<rect
						fill="var(--l4-roof-dark)"
						height="4"
						width="13"
						x="881"
						y="168"
					/>
					<g className="game-drift" fill="var(--l4-smoke)">
						<circle cx="890" cy="158" r="5" />
						<circle cx="897" cy="142" r="7" />
						<circle cx="908" cy="122" r="9" />
					</g>
					<path d="M748 232l18-36h138l18 36z" fill="var(--l4-roof)" />
					<path
						d={ROOF_RIBS.map((x) => `M${x} 198v33`).join("")}
						opacity="0.5"
						stroke="var(--l4-roof-dark)"
						strokeWidth="1.5"
					/>
					<path
						d="M792 196h28l-5 18-11 5-12-6zM868 212h24l8 20h-34z"
						fill="var(--l4-rust)"
					/>
					<rect
						fill="var(--l4-roof-dark)"
						height="4"
						width="146"
						x="762"
						y="194"
					/>
					<rect
						fill="var(--l4-roof-dark)"
						height="5"
						width="178"
						x="746"
						y="230"
					/>

					{/* The porch boards, with a drum and a crate on them. */}
					<rect
						fill="var(--l4-wood-dark)"
						height="7"
						width="248"
						x="722"
						y="298"
					/>
					<rect fill="var(--l4-plank)" height="2" width="248" x="722" y="298" />
					<Barrel fill="var(--l4-barrel-alt)" x={954} y={298} />
					<rect fill="var(--l4-plank)" height="14" width="16" x="734" y="284" />
					<path
						d="M734 284h16v14h-16zM734 284l16 14"
						fill="none"
						stroke="var(--l4-wood-dark)"
						strokeWidth="1.5"
					/>
				</g>

				{/* A cypress on the levee, behind where the pickup stopped. */}
				<Cypress flip scale={0.66} x={1090} y={334} />

				{/* A leaning pole, its wire run to the shack. */}
				<path
					d="M988 197q-40 30-78 40M1012 193q90 22 200 4"
					fill="none"
					stroke="var(--l4-wire)"
					strokeWidth="1.2"
				/>
				<path d="M1010 342L998 186" stroke="var(--l4-pole)" strokeWidth="5" />
				<path d="M984 197l30-4" stroke="var(--l4-pole)" strokeWidth="4" />

				{/* The levee, and the pickup that stalled on it. */}
				<path
					d="M958 358c26-16 52-24 92-26l250-6 300-6v44H976z"
					fill="var(--l4-bank)"
				/>
				<path
					d="M958 358c26-16 52-24 92-26l250-6 300-6v6l-300 6-250 6c-40 2-66 10-92 22z"
					fill="var(--l4-bank-top)"
				/>
				<path d="M976 364h624v-6H984z" fill="var(--l4-bank-dark)" />
				<path d="M1032 333l-110 18v-40z" fill="var(--l4-beam)" />
				<g transform="translate(1032 338) rotate(-1.5)">
					<path
						d="M2-8V-26q0-4 6-4h32l8-16h28v16h64v22z"
						fill="var(--l4-truck)"
					/>
					<path d="M50-43h22v11H44z" fill="var(--l4-glass)" />
					<path d="M2-23h138" stroke="var(--l4-truck-light)" strokeWidth="3" />
					<path
						d="M44-30v20M76-30v20M78-29h62"
						stroke="var(--l4-truck-dark)"
						strokeWidth="2"
					/>
					<path d="M56-22h14l-3 8h-9z" fill="var(--l4-rust)" />
					<rect
						fill="var(--l4-truck-dark)"
						height="20"
						width="4"
						x="136"
						y="-30"
					/>
					<Barrel fill="var(--l4-barrel)" x={104} y={-28} />
					<rect fill="var(--l4-chrome)" height="6" width="6" x="-2" y="-16" />
					<rect fill="var(--l4-headlight)" height="5" width="4" x="1" y="-26" />
					<rect
						fill="var(--l4-truck-dark)"
						height="4"
						width="5"
						x="40"
						y="-38"
					/>
					<circle cx="24" cy="-8" fill="var(--l4-tire)" r="11" />
					<circle cx="24" cy="-8" fill="var(--l4-chrome)" r="4.5" />
					<circle cx="112" cy="-8" fill="var(--l4-tire)" r="11" />
					<circle cx="112" cy="-8" fill="var(--l4-chrome)" r="4.5" />
				</g>
				<Barrel fill="var(--l4-barrel)" x={1204} y={332} />
				<Barrel fill="var(--l4-barrel-alt)" x={1224} y={330} />
				<path
					d="M1250 328l-4-10 6 6 1-10 4 9 3-12 2 13 5-8-2 12zM1340 326l-4-10 6 6 1-10 4 9 3-12 2 13 5-8-2 12zM1060 336l-3-8 5 5 1-8 3 7 2-9 2 10 4-6-2 9z"
					fill="var(--l4-bank-top)"
				/>

				{/* The big cypresses that frame the picture. */}
				<Cypress flip scale={0.92} x={1576} y={372} />
				<Cypress flip scale={0.98} x={1262} y={394} />
				<Cypress scale={0.86} x={112} y={396} />
				<Cypress flip scale={1.3} x={1442} y={420} />

				{/* Lily pads, and fireflies over the water. */}
				{PADS.map(([x, y, r, flower]) => (
					<Pad flower={flower} key={`${x}-${y}`} r={r} x={x} y={y} />
				))}
				<path
					d={NEAR_RIPPLES}
					stroke="var(--l4-water-line)"
					strokeLinecap="round"
					strokeWidth="2"
				/>
				<g className="game-pulse">
					{FIREFLIES.slice(0, half).map(({ key, x, y }) => (
						<g key={key}>
							<circle cx={x} cy={y} fill="var(--l4-firefly-glow)" r="7" />
							<circle cx={x} cy={y} fill="var(--l4-firefly)" r="1.8" />
						</g>
					))}
				</g>
				<g className="game-pulse" style={{ animationDelay: "-1.2s" }}>
					{FIREFLIES.slice(half).map(({ key, x, y }) => (
						<g key={key}>
							<circle cx={x} cy={y} fill="var(--l4-firefly-glow)" r="7" />
							<circle cx={x} cy={y} fill="var(--l4-firefly)" r="1.8" />
						</g>
					))}
				</g>

				{/* Up front: reeds, cypress knees and the dark near bank. */}
				<Reeds x={470} y={400} />
				<Reeds scale={0.8} x={1066} y={396} />
				<Reeds scale={0.9} x={1190} y={404} />
				<g fill="var(--l4-near)">
					<path d="M0 440V404q70-10 150-2t130 10q40 8 70 28z" />
					<path d="M1600 440V398q-80-8-160 6t-150 20q-30 6-50 16z" />
				</g>
				<Reeds front scale={1.3} x={60} y={410} />
				<Reeds front scale={1.1} x={200} y={414} />
				<Reeds front scale={0.7} x={622} y={444} />
				<Reeds front scale={0.6} x={1000} y={446} />
				<Reeds front scale={1.2} x={1380} y={414} />
				<Reeds front scale={1.4} x={1530} y={406} />
			</svg>
		</>
	);
}
