import { Disc, Pad, Platform } from "./ricochet-parts";

/**
 * The backdrop of the Ricochet page: an original flat illustration of square
 * platforms floating in a void over a faint grid far below. Their edges are
 * lit blue or orange, a large platform in the middle sends a beam up from its
 * jump pad, dotted arcs join the pads and two discs fly along them. Colours
 * are CSS variables (`--ricochet-*` in themes/ricochet.css): a pale haze by
 * day, and a black void with neon edges at night.
 */

const STARS = Array.from({ length: 48 }, (_, index) => ({
	r: index % 6 === 0 ? 1.6 : 1,
	x: (index * 373 + 53) % 1600,
	y: 6 + ((index * 139) % 230),
}));

/** Each cloud of gas is three stacked ellipses, so its edge fades out. */
const NEBULAE = [
	{ fill: "var(--ricochet-nebula)", rx: 260, ry: 70, x: 1180, y: 110 },
	{ fill: "var(--ricochet-nebula-alt)", rx: 200, ry: 44, x: 760, y: 60 },
].flatMap((cloud) =>
	[1, 0.7, 0.42].map((scale) => ({
		...cloud,
		key: `${cloud.x}-${scale}`,
		rx: cloud.rx * scale,
		ry: cloud.ry * scale,
	})),
);

/** The haze over the far grid, thickest just under the horizon. */
const HAZE = [
	{ height: 64, y: 258 },
	{ height: 40, y: 270 },
	{ height: 20, y: 280 },
];

const GRID_RAYS = Array.from({ length: 17 }, (_, index) => -800 + index * 200)
	.map((x) => `M800 286L${x} 440`)
	.join("");
const GRID_ROWS = [292, 302, 318, 340, 370, 410]
	.map((y) => `M0 ${y}H1600`)
	.join("");

export function RicochetScene() {
	return (
		<>
			{/* Stars and two faint clouds of gas, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				{NEBULAE.map(({ fill, key, rx, ry, x, y }) => (
					<ellipse cx={x} cy={y} fill={fill} key={key} rx={rx} ry={ry} />
				))}
				<g fill="var(--ricochet-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The grid far below, and the haze over it. */}
				<path
					d={GRID_RAYS + GRID_ROWS}
					stroke="var(--ricochet-grid)"
					strokeWidth="2"
				/>
				<g fill="var(--ricochet-haze)">
					{HAZE.map(({ height, y }) => (
						<rect height={height} key={y} width="1600" y={y} />
					))}
				</g>

				{/* Small platforms far off. */}
				<Platform thick={6} tone="blue" width={70} x={320} y={206} />
				<Platform thick={8} tone="blue" width={90} x={1020} y={168} />
				<Platform thick={8} tone="orange" width={80} x={1460} y={140} />

				{/* The arcs between the pads. */}
				<path
					d="M300 270Q520 120 760 322M840 322Q1060 60 1300 248"
					fill="none"
					stroke="var(--ricochet-arc)"
					strokeDasharray="2 12"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* Two platforms at mid distance, each with a pad. */}
				<Platform thick={16} tone="orange" width={240} x={180} y={262} />
				<Pad size={34} x={300} y={276} />
				<Platform thick={18} tone="orange" width={280} x={1160} y={236} />
				<Pad size={38} x={1300} y={253} />

				{/* The big platform, its pad and the beam rising from it. */}
				<Platform thick={22} tone="blue" width={480} x={560} y={300} />
				<path
					className="game-pulse"
					d="M752 329l24-220h48l24 220z"
					fill="var(--ricochet-beam)"
				/>
				<Pad size={70} x={800} y={329} />

				{/* The discs and their trails. */}
				<g className="game-drift">
					<path
						d="M479 206Q526 206 571 217M974 205Q1020 178 1065 172"
						fill="none"
						stroke="var(--ricochet-trail)"
						strokeLinecap="round"
						strokeWidth="6"
					/>
					<Disc x={571} y={217} />
					<Disc x={1065} y={172} />
				</g>

				{/* Up front: the corners of two near platforms. */}
				<Platform thick={60} tone="blue" width={420} x={-60} y={392} />
				<Platform thick={60} tone="orange" width={420} x={1250} y={388} />
			</svg>
		</>
	);
}
