import {
	Box,
	Bush,
	Cloud,
	Dandelion,
	Lamp,
	Oak,
	Papyrus,
	Pine,
	Rose,
	stars,
	Torch,
} from "./luanti-parts";

/**
 * The backdrop of the Luanti page: an original flat illustration of a voxel
 * world seen from a little above. Rows of grass, dirt and stone blocks step
 * up into a hill with an apple tree on top; a pond with a sandy shore and
 * papyrus lies in front of it, pines stand on the right, flat block clouds
 * drift past a small cube sun. Colours are CSS variables (`--lua-*` in
 * themes/luanti.css): clear daylight, and a night lit by torches and a lamp.
 */

/** Front width and height of one block, and how far a row behind is shifted. */
const W = 40;
const H = 40;
const DX = 20;
const DY = 18;
/** Every block column runs down past the bottom edge. */
const BOTTOM = 470;
/** Ground line of the front row. */
const FRONT = 452;

/**
 * The world, back row first: a digit is a column of grass blocks that many
 * high, `w` is water, `a` a sand bank two high and `b` a sand shore.
 */
const ROWS = [
	"223322223323334445555444333344554433443322",
	"122221222222233444444333322233433332332221",
	"112211122221222333333332222223322222232111",
	"111221112211222aawwwwwa2222122322112221111",
	"1111111111122211aawwwwwa211112211111121111",
	"111111111111111111bbbbb1111111111111111111",
];

const LEVELS: Record<string, number> = { a: 2, b: 1, w: 1 };
const TOPS: Record<string, string> = {
	a: "var(--lua-sand-top)",
	b: "var(--lua-sand-top)",
	w: "var(--lua-water)",
};

const PIECES = {
	bush: Bush,
	dandelion: Dandelion,
	lamp: Lamp,
	oak: Oak,
	papyrus: Papyrus,
	pine: Pine,
	rose: Rose,
	torch: Torch,
};

/** What stands on the blocks: row, column, piece and size. */
const PROPS: [number, number, keyof typeof PIECES, number][] = [
	[0, 9, "bush", 1],
	[0, 19, "oak", 1.05],
	[0, 23, "lamp", 1],
	[0, 30, "pine", 1.1],
	[0, 36, "pine", 0.9],
	[1, 16, "oak", 0.8],
	[1, 27, "torch", 1],
	[1, 32, "pine", 0.85],
	[1, 38, "pine", 1],
	[2, 5, "oak", 0.7],
	[2, 17, "torch", 1],
	[2, 25, "oak", 0.85],
	[2, 37, "pine", 0.95],
	[3, 9, "pine", 0.7],
	[3, 22, "papyrus", 1],
	[3, 23, "torch", 1],
	[3, 30, "bush", 1],
	[4, 12, "bush", 0.9],
	[4, 14, "torch", 1],
	[4, 17, "papyrus", 1],
	[4, 26, "rose", 1],
	[5, 6, "rose", 1],
	[5, 12, "dandelion", 1],
	[5, 28, "dandelion", 1],
	[5, 33, "rose", 1],
];

interface Cell {
	id: string;
	kind: string;
	level: number;
	side: boolean;
	x: number;
	y: number;
}

const WORLD = ROWS.map((text, r) => {
	const back = ROWS.length - 1 - r;
	const ground = FRONT - back * DY;
	const kinds = [...text];
	const levels = kinds.map((kind) => LEVELS[kind] ?? Number(kind));
	const cells: Cell[] = kinds.map((kind, c) => {
		const level = levels[c] ?? 1;
		return {
			id: `${r}-${c}`,
			kind,
			level,
			side: (levels[c + 1] ?? 0) < level,
			x: -100 + back * DX + c * W,
			y: ground - level * H,
		};
	});
	const props = PROPS.filter(([row]) => row === r).flatMap(
		([, c, piece, scale]) => {
			const cell = cells[c];
			return cell
				? [
						{
							key: `${piece}-${c}`,
							piece,
							scale,
							x: cell.x + W / 2 + DX / 2,
							y: cell.y - DY / 2,
						},
					]
				: [];
		}
	);
	return { cells, id: `row-${r}`, props };
});

/** A column of blocks: grass on top, dirt below, stone deep in a hill. */
function Column({ kind, level, side, x, y }: Cell) {
	const sandy = kind in LEVELS;
	const grass = !sandy;
	const rock = grass && level >= 4;
	const front = sandy ? "var(--lua-sand)" : "var(--lua-dirt)";
	const shade = sandy ? "var(--lua-sand-side)" : "var(--lua-dirt-side)";
	const seams = Array.from(
		{ length: Math.ceil((BOTTOM - y) / H) },
		(_, k) => `M${x} ${y + H * (k + 1)}h${W}`
	).join("");
	return (
		<g stroke="var(--lua-edge)">
			{side ? (
				<path
					d={`M${x + W} ${y}l${DX} ${-DY}V${BOTTOM}H${x + W}z`}
					fill={shade}
				/>
			) : null}
			{side && rock ? (
				<path
					d={`M${x + W} ${y + 2 * H}l${DX} ${-DY}V${BOTTOM}H${x + W}z`}
					fill="var(--lua-stone-side)"
				/>
			) : null}
			<rect fill={front} height={BOTTOM - y} width={W} x={x} y={y} />
			{rock ? (
				<rect
					fill="var(--lua-stone)"
					height={BOTTOM - y - 2 * H}
					width={W}
					x={x}
					y={y + 2 * H}
				/>
			) : null}
			<path d={seams} fill="none" />
			{grass ? (
				<path
					d={`M${x} ${y}h${W}v8l-6 4-6-4-7 5-6-5-6 4-5-4-4 4z`}
					fill="var(--lua-grass)"
					stroke="none"
				/>
			) : null}
			{grass && side ? (
				<path
					d={`M${x + W} ${y}l${DX} ${-DY}v9l${-DX} ${DY}z`}
					fill="var(--lua-grass-side)"
					stroke="none"
				/>
			) : null}
			<path
				d={`M${x} ${y}h${W}l${DX} ${-DY}h${-W}z`}
				fill={TOPS[kind] ?? "var(--lua-grass-top)"}
			/>
			{kind === "w" && (
				<path
					d={`M${x + 14} ${y - 8}h16`}
					stroke="var(--lua-glint)"
					strokeLinecap="round"
					strokeWidth="2.5"
				/>
			)}
		</g>
	);
}

/** A far range of blocky hills: a stepped skyline with a lit top on each step. */
function range(step: number, tops: number[], dx: number, dy: number) {
	return {
		caps: tops
			.map((t, i) => `M${i * step} ${t}h${step}l${dx} ${-dy}h${-step}z`)
			.join(""),
		front: `M0 ${BOTTOM}${tops.map((t, i) => `V${t}H${(i + 1) * step}`).join("")}V${BOTTOM}z`,
	};
}

const FAR = range(
	60,
	[
		230, 222, 214, 214, 222, 230, 222, 214, 206, 206, 194, 186, 178, 186, 194,
		186, 178, 170, 178, 186, 194, 186, 178, 186, 194, 202, 210,
	],
	10,
	8
);
const MID = range(
	80,
	[
		258, 250, 250, 242, 250, 258, 250, 242, 234, 226, 226, 234, 226, 218, 210,
		218, 226, 218, 226, 234,
	],
	14,
	12
);

const HIGH_STARS = stars(60, 11, 8, 430);
const LOW_STARS = stars(32, 29, 16, 200);

/** A big block close to the viewer, half out of the picture. */
function NearBlock({ w, x, y }: { w: number; x: number; y: number }) {
	return (
		<g>
			<Box
				dx={30}
				dy={26}
				front="var(--lua-near)"
				h={BOTTOM - y}
				side="var(--lua-near-side)"
				top="var(--lua-near-top)"
				w={w}
				x={x}
				y={y}
			/>
			<path
				d={`M${x} ${y}h${w}v12l-10 6-12-6-14 8-12-8-14 6-12-6-16 8-12-8-${w - 102} 6z`}
				fill="var(--lua-near-grass)"
			/>
		</g>
	);
}

export function LuantiScene() {
	return (
		<>
			{/* Stars and high slabs of cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--lua-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<rect height={r * 2} key={key} width={r * 2} x={x} y={y} />
					))}
				</g>
				<Cloud w={180} x={1010} y={90} />
				<Cloud w={130} x={1360} y={170} />
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: square stars, the cube sun or moon, block clouds. */}
				<g fill="var(--lua-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<rect height={r * 2} key={key} width={r * 2} x={x} y={y} />
					))}
				</g>
				<circle cx="1018" cy="74" fill="var(--lua-halo)" r="62" />
				<Box
					dx={12}
					dy={10}
					front="var(--lua-sun)"
					h={36}
					side="var(--lua-sun-side)"
					stroke="none"
					top="var(--lua-sun-top)"
					w={36}
					x={994}
					y={62}
				/>
				<Cloud w={150} x={1120} y={128} />
				<g className="game-drift">
					<Cloud w={140} x={1330} y={92} />
				</g>
				<Cloud w={110} x={640} y={196} />

				{/* Far blocky ranges in the haze. */}
				<path d={FAR.caps} fill="var(--lua-far-top)" />
				<path d={FAR.front} fill="var(--lua-far)" />
				<path d={MID.caps} fill="var(--lua-mid-top)" />
				<path d={MID.front} fill="var(--lua-mid)" />

				{/* The world, row by row from the back, with what stands on it. */}
				{WORLD.map(({ cells, id, props }) => (
					<g key={id}>
						{cells.map((cell) => (
							<Column {...cell} key={cell.id} />
						))}
						{props.map(({ key, piece, scale, x, y }) => {
							const Piece = PIECES[piece];
							return <Piece key={key} scale={scale} x={x} y={y} />;
						})}
					</g>
				))}

				{/* Up front: two big blocks at the corners. */}
				<NearBlock w={150} x={-60} y={398} />
				<NearBlock w={160} x={1480} y={392} />
			</svg>
		</>
	);
}
