import { Box, burst, Cone, Crate, Duck, Melon } from "./jabroni-brawl-parts";

/**
 * The backdrop of the Jabroni Brawl: Episode 3 page: an original flat
 * illustration of an arena built in a giant toy box. A rubber duck the size
 * of a bus sits in the middle in front of a comic burst, with a traffic cone,
 * a melon and a wooden crate blown up to the same scale, a cardboard box
 * peeking at it all and confetti in the air, over a padded wall of toy
 * blocks. Colours are CSS variables (`--jb-*` in themes/jabroni-brawl.css): a
 * loud bright playroom by day, and a party under coloured lights at night.
 */

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = (index * 197) % 1600;
	const y = 10 + ((index * 53) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

type Tone = "a" | "b" | "c";
type Block = [x: number, top: number, tone: Tone];

/** Stacks of toy blocks around the box; low on the left, behind the copy. */
const BLOCKS: Block[] = [
	[0, 236, "a"],
	[70, 256, "b"],
	[140, 220, "c"],
	[210, 250, "a"],
	[280, 230, "b"],
	[350, 256, "c"],
	[420, 222, "a"],
	[490, 244, "b"],
	[1010, 214, "c"],
	[1080, 180, "a"],
	[1150, 230, "b"],
	[1220, 160, "c"],
	[1290, 206, "a"],
	[1360, 176, "b"],
	[1430, 220, "c"],
	[1500, 190, "a"],
	[1570, 226, "b"],
];

const TONES: Tone[] = ["a", "b", "c"];

/** Confetti flakes over the arena: x, y, turn and tone. */
const CONFETTI = Array.from({ length: 26 }, (_, index) => ({
	tone: TONES[index % 3] ?? "a",
	turn: (index * 47) % 180,
	x: 640 + ((index * index * 53 + index * 211) % 920),
	y: 140 + ((index * index * 31 + index * 97) % 160),
}));

const PADS = Array.from({ length: 16 }, (_, index) => index * 100);

/** The checkered floor: two rows of tiles, the second offset by half. */
const TILES = Array.from({ length: 32 }, (_, index) => {
	const back = index < 16;
	const x = (index % 16) * 100 + (back ? 0 : 50);
	return back ? `M${x} 352h50v34h-50z` : `M${x} 386h50v36h-50z`;
}).join("");

const MARBLES: [x: number, tone: Tone][] = [
	[420, "a"],
	[452, "b"],
	[1100, "c"],
	[1560, "a"],
];

/** Stars at night, puffy clouds by day, and a comic burst. */
function Sky() {
	return (
		<svg
			aria-hidden
			className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
			preserveAspectRatio="xMidYMin slice"
			viewBox="0 0 1600 440"
		>
			<path d={STARS} fill="var(--jb-star)" />
			<g fill="var(--jb-cloud)">
				<circle cx="1180" cy="90" r="30" />
				<circle cx="1220" cy="76" r="38" />
				<circle cx="1264" cy="92" r="28" />
				<rect height="30" rx="15" width="120" x="1160" y="92" />
			</g>
			<path d={burst(1440, 80, 58, 36)} fill="var(--jb-burst-b)" />
			<path d={burst(1440, 80, 36, 22)} fill="var(--jb-burst-c)" />
		</svg>
	);
}

/** Stacks of toy blocks, each with a blank shape printed on its face. */
function Blocks() {
	return (
		<g>
			{BLOCKS.map(([x, top, tone]) => (
				<g key={x}>
					<rect
						fill={`var(--jb-block-${tone})`}
						height={320 - top}
						width="66"
						x={x}
						y={top}
					/>
					<rect
						fill="var(--jb-block-shade)"
						height={320 - top}
						width="12"
						x={x + 54}
						y={top}
					/>
					<circle
						cx={x + 27}
						cy={top + 30}
						fill="var(--jb-block-mark)"
						r="14"
					/>
				</g>
			))}
		</g>
	);
}

/** The padded arena wall, party lights along its top. */
function Wall() {
	return (
		<g>
			<rect fill="var(--jb-wall-top)" height="10" width="1600" y="296" />
			{PADS.map((x, index) => (
				<rect
					fill={index % 2 ? "var(--jb-wall-a)" : "var(--jb-wall-b)"}
					height="46"
					key={x}
					rx="10"
					width="96"
					x={x + 2}
					y="306"
				/>
			))}
			<g fill="var(--jb-light-halo)">
				{PADS.map((x) => (
					<circle cx={x + 50} cy="300" key={x} r="12" />
				))}
			</g>
			<g fill="var(--jb-light)">
				{PADS.map((x) => (
					<circle cx={x + 50} cy="300" key={x} r="5" />
				))}
			</g>
		</g>
	);
}

export function JabroniBrawlScene() {
	return (
		<>
			<Sky />
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<Blocks />

				{/* A comic burst behind the duck. */}
				<path
					className="game-pulse"
					d={burst(800, 250, 200, 130)}
					fill="var(--jb-burst-a)"
				/>
				<path d={burst(800, 250, 130, 86)} fill="var(--jb-burst-b)" />

				<Wall />

				{/* The checkered floor of the arena. */}
				<rect fill="var(--jb-floor-a)" height="88" width="1600" y="352" />
				<path d={TILES} fill="var(--jb-floor-b)" />

				<Crate />
				<Cone />
				<Melon />
				<Duck />
				<Box />

				{/* Confetti thrown over everything. */}
				<g className="game-drift">
					{CONFETTI.map(({ tone, turn, x, y }) => (
						<rect
							fill={`var(--jb-confetti-${tone})`}
							height="6"
							key={`${x}-${y}`}
							transform={`rotate(${turn} ${x} ${y})`}
							width="14"
							x={x - 7}
							y={y - 3}
						/>
					))}
				</g>

				{/* Up front: the rim of the toy box and a few marbles. */}
				<rect fill="var(--jb-rim)" height="18" width="1600" y="422" />
				<rect fill="var(--jb-rim-light)" height="5" width="1600" y="422" />
				{MARBLES.map(([x, tone]) => (
					<g key={x}>
						<circle
							cx={x}
							cy="414"
							fill={`var(--jb-confetti-${tone})`}
							r="10"
						/>
						<circle cx={x - 3} cy="410" fill="var(--jb-duck-shine)" r="3" />
					</g>
				))}
			</svg>
		</>
	);
}
