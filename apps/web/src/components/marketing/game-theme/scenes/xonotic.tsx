/**
 * The backdrop of the Xonotic page: an original flat illustration of an arena
 * deck on a station in orbit. A banded gas giant hangs over far spires, sloped
 * hull walls with light strips close in from both sides, a walkway crosses
 * behind, and on the main deck a warp gate shows another place through its
 * frame, between a launch pad and a floating crystal. Colours are CSS
 * variables (`--xonotic-*` in themes/xonotic.css): a pale silver day, and a
 * deep space night with the strips and the gate lit.
 */

import {
	HullWall,
	LaunchPad,
	Pickup,
	Planet,
	spire,
	WarpGate,
} from "./xonotic-parts";

const STARS = Array.from({ length: 52 }, (_, index) => {
	const x = (index * 197 + 61) % 1600;
	const y = 10 + ((index * 83) % 220);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const FAR = [
	spire(200, 70, 40, 292),
	spire(470, 90, 60, 288),
	spire(640, 60, 96, 284),
	spire(930, 80, 120, 284),
	spire(1060, 50, 70, 288),
	spire(1320, 90, 150, 280),
	spire(1480, 60, 90, 286),
].join("");

const FAR_LIGHTS = [
	[664, 210],
	[958, 190],
	[958, 220],
	[1350, 160],
	[1350, 196],
	[1378, 228],
	[500, 246],
]
	.map(([x, y]) => `M${x} ${y}h6v4h-6z`)
	.join("");

/** Posts of the walkway rail. */
const POSTS = Array.from(
	{ length: 18 },
	(_, index) => `M${420 + index * 44} 262v-18h4v18z`
).join("");

export function XonoticScene() {
	return (
		<>
			{/* Stars, the gas giant and its moon, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--xonotic-star)" />
				<Planet cx={1230} cy={128} r={66} />
				<circle cx={1452} cy={62} fill="var(--xonotic-moon)" r="11" />
				<g className="game-hero-only" fill="var(--xonotic-shuttle)">
					<path d="M940 70l26-6 8 4-26 6zM1010 96l18-4 6 3-18 4z" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far spires of the station and the haze over them. */}
				<path d={FAR} fill="var(--xonotic-far)" />
				<path d={FAR_LIGHTS} fill="var(--xonotic-far-light)" />
				<path d="M0 292h1600v40H0z" fill="var(--xonotic-far)" />
				<rect fill="var(--xonotic-haze)" height="30" width="1600" y="270" />

				{/* The shaft under the deck, lit from below. */}
				<path d="M380 300h840v140H380z" fill="var(--xonotic-pit)" />
				<rect
					fill="var(--xonotic-strip-glow)"
					height="44"
					width="840"
					x="380"
					y="396"
				/>

				{/* The walkway crossing behind the deck, on a truss. */}
				<path d="M380 262h840v10H380z" fill="var(--xonotic-deck-top)" />
				<path d="M380 272h840v8H380z" fill="var(--xonotic-deck-dark)" />
				<path d={POSTS} fill="var(--xonotic-rail)" />
				<path d="M400 244h800v4H400z" fill="var(--xonotic-rail)" />
				<path
					d="M420 280l40 40 40-40 40 40 40-40M1060 280l40 40 40-40 40 40"
					fill="none"
					stroke="var(--xonotic-deck-dark)"
					strokeWidth="6"
				/>

				{/* Hull walls closing in from both sides. */}
				<HullWall />
				<HullWall flip />

				{/* The main deck with the gate, the pad and the pickup. */}
				<path d="M520 330h560l34 16H486z" fill="var(--xonotic-deck-top)" />
				<path
					d="M486 346h628v28l-50 30H536l-50-30z"
					fill="var(--xonotic-deck)"
				/>
				<path d="M800 346h314v28l-50 30H800z" fill="var(--xonotic-deck-dark)" />
				<path
					d="M500 356h600"
					stroke="var(--xonotic-strip)"
					strokeDasharray="30 12"
					strokeWidth="5"
				/>
				<WarpGate base={330} x={800} />
				<LaunchPad x={608} y={336} />
				<Pickup x={994} y={334} />

				{/* Up front: the dark edge of the hull and its rail lights. */}
				<g fill="var(--xonotic-front)">
					<path d="M0 440v-36l120-10 90 12 60 34zM1330 440l70-30 90-8 110 6v32z" />
					<path d="M40 398v-50h10v50zM160 396v-44h10v44zM1430 404v-52h10v52zM1540 402v-46h10v46z" />
				</g>
				<path
					d="M45 352q60 14 120 4M1435 356q56 14 110 4"
					fill="none"
					stroke="var(--xonotic-front)"
					strokeWidth="4"
				/>
				<path
					d="M40 346h10v5H40zM160 350h10v5h-10zM1430 350h10v5h-10zM1540 354h10v5h-10z"
					fill="var(--xonotic-front-light)"
				/>
			</svg>
		</>
	);
}
