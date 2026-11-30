/**
 * The backdrop of the Terraria page: an original pixel-art cross-section of a
 * small world, seen from the side. Trees and a wooden cottage with a torch by
 * its door stand on the grass; a ladder drops down a timbered shaft through
 * dirt and stone into a cavern, where a mine track runs past a cluster of
 * glowing crystal to an underground lake. Copper and gold veins thread the
 * rock and vines hang from the cavern roof. Colours are CSS variables
 * (`--tr-*` in themes/terraria.css): a blue day sky, and a starry night with
 * torches and crystals glowing.
 */

/** Size of the picture in art pixels; every shape snaps to this grid. */
const W = 400;
const H = 110;

/** Small repeatable random source, so the server and the browser draw the same scene. */
function randomSource(seed: number): () => number {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

/** One colour of the drawing: a `--tr-*` name and the path of all its pixels. */
type Pixels = { colour: string; d: string }[];

interface Rect {
	colour: string;
	h: number;
	w: number;
	x: number;
	y: number;
}

/**
 * A pixel canvas. Every pixel holds one colour at most, so later strokes
 * replace earlier ones and neighbouring colours never overlap or leave seams.
 */
class Canvas {
	private readonly cells: (string | undefined)[] = Array.from({
		length: W * H,
	});

	fill(colour: string, x: number, y: number, w = 1, h = 1) {
		const left = Math.max(0, Math.round(x));
		const top = Math.max(0, Math.round(y));
		const right = Math.min(W, Math.round(x + w));
		const bottom = Math.min(H, Math.round(y + h));
		for (let row = top; row < bottom; row += 1) {
			for (let col = left; col < right; col += 1) {
				this.cells[row * W + col] = colour;
			}
		}
	}

	at(x: number, y: number): string | undefined {
		if (x < 0 || y < 0 || x >= W || y >= H) {
			return;
		}
		return this.cells[y * W + x];
	}

	/** A pixel-stepped disc, kept to the pixels that pass `keep` when given. */
	disc(
		colour: string,
		cx: number,
		cy: number,
		r: number,
		keep?: (x: number, y: number) => boolean
	) {
		for (let dy = -r; dy <= r; dy += 1) {
			const half = Math.round(Math.sqrt(r * r - dy * dy));
			if (!keep) {
				this.fill(colour, cx - half, cy + dy, half * 2 + 1, 1);
				continue;
			}
			for (let x = cx - half; x <= cx + half; x += 1) {
				if (keep(x, cy + dy)) {
					this.fill(colour, x, cy + dy);
				}
			}
		}
	}

	/** A frozen test of which pixels currently pass `test`. */
	where(test: (colour: string | undefined) => boolean) {
		const marks = this.cells.map(test);
		return (x: number, y: number) =>
			x >= 0 && y >= 0 && x < W && y < H && marks[y * W + x] === true;
	}

	/**
	 * One path per colour. With `layered`, a shade such as "stone-dark" is
	 * also painted as plain "stone" underneath, then drawn again on top: the
	 * plain colours become a few large shapes instead of thousands of pieces
	 * around every fleck. Only for opaque colours, so the doubling never shows.
	 */
	paths(layered = false): Pixels {
		if (!layered) {
			return trace(this.cells);
		}
		const used = new Set(this.cells);
		const base = (colour: string | undefined) => {
			const family = colour?.split("-")[0];
			return family !== undefined && used.has(family) ? family : colour;
		};
		return [
			...trace(this.cells.map(base)),
			...trace(
				this.cells.map((colour) =>
					base(colour) === colour ? undefined : colour
				)
			),
		];
	}
}

/**
 * Paths of a grid of colours: the runs of each row, stacked into taller
 * rectangles wherever the next row repeats them.
 */
function trace(cells: readonly (string | undefined)[]): Pixels {
	const done: Rect[] = [];
	let open = new Map<string, Rect>();
	for (let y = 0; y < H; y += 1) {
		const next = new Map<string, Rect>();
		let x = 0;
		while (x < W) {
			const colour = cells[y * W + x];
			let end = x + 1;
			while (end < W && cells[y * W + end] === colour) {
				end += 1;
			}
			if (colour !== undefined) {
				const key = `${x}|${end}|${colour}`;
				const rect = open.get(key);
				if (rect) {
					rect.h += 1;
					open.delete(key);
					next.set(key, rect);
				} else {
					next.set(key, { colour, h: 1, w: end - x, x, y });
				}
			}
			x = end;
		}
		done.push(...open.values());
		open = next;
	}
	done.push(...open.values());
	// Each rectangle moves relative to the corner of the one before it (a
	// closed path returns there), which keeps the numbers short.
	const byColour = new Map<string, { d: string; x: number; y: number }>();
	for (const { colour, h, w, x, y } of done) {
		const last = byColour.get(colour);
		const move = last ? `m${x - last.x} ${y - last.y}` : `M${x} ${y}`;
		byColour.set(colour, {
			d: `${last?.d ?? ""}${move}h${w}v${h}h${-w}z`,
			x,
			y,
		});
	}
	return [...byColour].map(([colour, { d }]) => ({ colour, d }));
}

/** A bump `width` pixels wide around `centre`, 1 at its peak. */
const bell = (x: number, centre: number, width: number) =>
	Math.exp(-(((x - centre) / width) ** 2));

/** The middle of the `size`-wide tile that holds `x`, so terrain steps in tiles. */
const tile = (x: number, size: number) =>
	Math.floor(x / size) * size + size / 2;

/** The family of a colour: "stone-dark" belongs to "stone". */
const material = (colour: string | undefined) => colour?.split("-")[0] ?? "";
const ROCK = new Set(["deep", "dirt", "stone"]);
const isRock = (colour: string | undefined) => ROCK.has(material(colour));
const isHollow = (colour: string | undefined) =>
	material(colour) === "cave" || material(colour) === "water";

/** The level yard of the cottage, its torch and the shaft. */
const YARD = { from: 160, to: 232, y: 44 } as const;
const HOUSE = { left: 168, right: 200 } as const;
const SHAFT = { left: 213, right: 222 } as const;
const TORCH_POST = 206;

/** Top row of the grass in each column: rolling hills that step tile by tile. */
const SURFACE = Array.from({ length: W }, (_, x) => {
	const at = tile(x, 4);
	if (at >= YARD.from && at < YARD.to) {
		return YARD.y;
	}
	const rise = 3.5 * bell(at, 322, 26) + 2.5 * bell(at, 108, 20);
	const wave = 1.6 * Math.sin(at / 19 + 0.7) + 1.1 * Math.sin(at / 8.3 + 2.1);
	// The left end dips, so the hills stay clear of the copy above them.
	const dip = at < 150 ? (150 - at) / 50 : 0;
	return Math.round(YARD.y + wave - rise + dip);
});

/** First row of stone, and first row of the deep, darker rock. */
const STONE = Array.from({ length: W }, (_, x) => {
	const at = tile(x, 2);
	return Math.round(
		(SURFACE[x] ?? YARD.y) +
			13 +
			1.6 * Math.sin(at / 11) +
			1.3 * Math.sin(at / 5.3 + 1)
	);
});
const DEEP = Array.from({ length: W }, (_, x) => {
	const at = tile(x, 2);
	return Math.round(102 + 1.5 * Math.sin(at / 14 + 0.3) + Math.sin(at / 6.1));
});

/** The main cavern: a wide dome over a flat floor, with a basin for the lake. */
const CAVE = { centre: 202, floor: 99, half: 102, height: 29 } as const;
const WATER = 99;
const CEILING: (number | undefined)[] = [];
const FLOOR: (number | undefined)[] = [];
{
	const random = randomSource(19);
	for (let x = CAVE.centre - CAVE.half; x <= CAVE.centre + CAVE.half; x += 2) {
		const rough = Math.floor(random() * 3);
		// The roof steps in pairs of columns.
		for (const col of [x, x + 1]) {
			const t = (col - CAVE.centre) / CAVE.half;
			const envelope = Math.sqrt(Math.max(0, 1 - t ** 4));
			const edge = Math.max(0, (Math.abs(t) - 0.8) / 0.2);
			const floor =
				CAVE.floor - Math.round(5 * edge) + Math.round(9 * bell(col, 270, 17));
			const ceiling = CAVE.floor - Math.round(CAVE.height * envelope) + rough;
			if (floor - ceiling >= 2) {
				CEILING[col] = ceiling;
				FLOOR[col] = floor;
			}
		}
	}
}

/** Two small side pockets, off to the left and right of the cavern. */
const POCKETS = [
	{ cx: 48, cy: 88, rx: 24, ry: 8 },
	{ cx: 348, cy: 80, rx: 26, ry: 8 },
] as const;

/** A random walk of 2 by 2 nuggets through solid rock. */
function vein(
	paint: Canvas,
	random: () => number,
	kind: "copper" | "gold",
	start: readonly [number, number],
	steps: number
) {
	let [x, y] = start;
	for (let step = 0; step < steps; step += 1) {
		for (const [dx, dy] of [
			[0, 0],
			[1, 0],
			[0, 1],
			[1, 1],
		] as const) {
			if (isRock(paint.at(x + dx, y + dy))) {
				paint.fill(kind, x + dx, y + dy);
			}
		}
		if (random() < 0.5 && paint.at(x, y) === kind) {
			paint.fill(`${kind}-light`, x, y);
		}
		if (random() < 0.55 && paint.at(x + 1, y + 1) === kind) {
			paint.fill(`${kind}-dark`, x + 1, y + 1);
		}
		x += random() < 0.5 ? -2 : 2;
		y += [-1, 0, 1, 2][Math.floor(random() * 4)] ?? 0;
	}
}

/** A shard of crystal, standing up from `bottom` (or hanging down when `down`). */
function shard(
	paint: Canvas,
	x: number,
	bottom: number,
	height: number,
	width: number,
	lean: number,
	down = false
) {
	for (let step = 0; step < height; step += 1) {
		const y = down ? bottom + step : bottom - step;
		const narrow = step >= height * 0.8 ? 2 : Number(step >= height * 0.55);
		const w = Math.max(1, width - narrow);
		const left =
			x + Math.round((lean * step) / height) + Math.floor((width - w) / 2);
		paint.fill("crystal", left, y, w, 1);
		paint.fill("crystal-light", left, y);
		if (w >= 3) {
			paint.fill("crystal-dark", left + w - 1, y);
		}
	}
}

/** Where light may fall: the glow layer it goes on, its colours, and a mask. */
interface Light {
	glow: Canvas;
	halo: string;
	inner: string;
	keep: (x: number, y: number) => boolean;
	/** Radius of the outer ring; the inner ring is about half of it. */
	reach: number;
}

/** A torch on a wall or post, and its light. */
function torch(paint: Canvas, light: Light, x: number, y: number) {
	paint.fill("wood-dark", x, y + 1, 1, 3);
	paint.fill("flame", x - 1, y, 3, 1);
	paint.fill("flame-core", x, y - 1, 1, 2);
	paint.fill("flame", x, y - 2);
	const { glow, halo, inner, keep, reach } = light;
	glow.disc(halo, x, y - 1, reach, keep);
	glow.disc(inner, x, y - 1, Math.ceil(reach / 2), keep);
}

/** A vine that hangs from the roof, swaying from side to side as it falls. */
function vine(paint: Canvas, x: number, from: number, length: number) {
	for (let step = 0; step < length; step += 1) {
		const dx = Math.round(Math.sin(step / 2.6));
		paint.fill("vine", x + dx, from + step);
		if (step % 3 === 2) {
			const side = step % 6 === 2 ? -1 : 1;
			paint.fill("vine-light", x + dx + side, from + step);
		}
	}
	const tip = x + Math.round(Math.sin(length / 2.6));
	paint.fill("vine-light", tip, from + length);
}

/** A lumpy crown of leaves around (x, cy): dark along its lower edge, lit along its top. */
function crown(
	paint: Canvas,
	random: () => number,
	x: number,
	cy: number,
	r: number
) {
	const blobs: [number, number, number][] = [
		[0, 0, r],
		[-r * 0.7, r * 0.35, r * 0.68],
		[r * 0.7, r * 0.3, r * 0.72],
		[r * 0.15, -r * 0.5, r * 0.7],
	];
	const leaves = new Set<string>();
	for (const [bx, by, br] of blobs) {
		const radius = Math.round(br);
		for (let dy = -radius; dy <= radius; dy += 1) {
			const half = Math.round(Math.sqrt(radius * radius - dy * dy));
			for (let dx = -half; dx <= half; dx += 1) {
				leaves.add(`${Math.round(x + bx + dx)},${Math.round(cy + by + dy)}`);
			}
		}
	}
	const inside = (px: number, py: number) => leaves.has(`${px},${py}`);
	for (const key of leaves) {
		const [px = 0, py = 0] = key.split(",").map(Number);
		const roll = random();
		let colour = "leaf";
		if (!(inside(px, py + 1) && inside(px + 1, py + 2))) {
			colour = "leaf-dark";
		} else if (!(inside(px, py - 1) && inside(px - 1, py))) {
			colour = "leaf-light";
		} else if (roll < 0.1) {
			colour = "leaf-dark";
		} else if (roll < 0.16) {
			colour = "leaf-light";
		}
		paint.fill(colour, px, py);
	}
}

/** A leafy tree: a trunk with one branch, and a lumpy crown lit from above. */
function tree(
	paint: Canvas,
	random: () => number,
	x: number,
	height: number,
	r: number
) {
	const ground = SURFACE[x] ?? YARD.y;
	const top = ground - height;
	if (height > 0) {
		paint.fill("trunk", x - 1, top, 3, height);
		paint.fill("trunk-dark", x + 1, top, 1, height);
		paint.fill("trunk-light", x - 1, top + 3, 1, Math.max(0, height - 6));
		paint.fill("trunk-dark", x - 2, ground - 1);
		paint.fill("trunk-dark", x + 2, ground - 1);
		if (height > 8) {
			const side = random() < 0.5 ? -1 : 1;
			const branch = top + Math.floor(height * 0.45);
			paint.fill("trunk", side < 0 ? x - 4 : x + 2, branch, 3, 1);
			paint.fill("trunk", side < 0 ? x - 5 : x + 4, branch - 1, 2, 1);
			paint.disc("leaf", x + side * 6, branch - 3, 2);
			paint.fill("leaf-light", x + side * 6 - 1, branch - 5, 2, 1);
			paint.fill("leaf-dark", x + side * 6 - 1, branch - 1, 3, 1);
		}
	}
	crown(paint, random, x, height > 0 ? top - r + 3 : ground - r, r);
}

/** The cottage: plank walls, two windows, a door, a stepped roof and a chimney. */
function cottage(paint: Canvas, glow: Canvas) {
	const { left, right } = HOUSE;
	const ground = YARD.y;
	const width = right - left + 1;
	// Walls of planks, three rows each, with staggered joints.
	paint.fill("wood", left, ground - 12, width, 11);
	for (let row = 0; row < 4; row += 1) {
		const y = ground - 12 + row * 3 + 2;
		paint.fill("wood-dark", left, y, width, 1);
		for (let x = left + 4 + (row % 2) * 5; x < right; x += 10) {
			paint.fill("wood-dark", x, y - 2, 1, 2);
		}
	}
	paint.fill("trunk-dark", left, ground - 12, 2, 11);
	paint.fill("trunk-dark", right - 1, ground - 12, 2, 11);
	// Stone footing.
	paint.fill("brick", left - 1, ground - 1, width + 2, 1);
	for (let x = left; x < right; x += 4) {
		paint.fill("brick-dark", x, ground - 1);
	}
	// Door, with a frame and a gold handle.
	paint.fill("wood-dark", 181, ground - 10, 8, 9);
	paint.fill("door", 182, ground - 9, 6, 8);
	paint.fill("wood-dark", 184, ground - 9, 1, 8);
	paint.fill("gold", 186, ground - 5);
	// Windows: a frame and four panes, lit at night.
	for (const x of [171, 191]) {
		paint.fill("wood-dark", x, ground - 10, 8, 7);
		paint.fill("window", x + 1, ground - 9, 6, 5);
		paint.fill("wood-dark", x + 4, ground - 9, 1, 5);
		paint.fill("wood-dark", x + 1, ground - 7, 6, 1);
		paint.fill("wood-light", x, ground - 3, 8, 1);
		glow.disc("surface-halo", x + 4, ground - 7, 8);
		glow.disc("surface-glow", x + 4, ground - 7, 4);
	}
	// Chimney behind the roof.
	paint.fill("brick", 191, ground - 25, 4, 7);
	paint.fill("brick-dark", 191, ground - 25, 4, 1);
	paint.fill("brick-dark", 193, ground - 22);
	paint.fill("brick-dark", 191, ground - 20);
	// The roof: six steps, each a lit row over a shaded one.
	const steps = [
		[164, 41],
		[166, 37],
		[169, 31],
		[172, 25],
		[176, 17],
		[180, 9],
	] as const;
	steps.forEach(([from, span], index) => {
		const y = ground - 14 - index * 2;
		paint.fill("roof", from, y, span, 1);
		paint.fill("roof-dark", from, y + 1, span, 1);
		paint.fill("roof-light", from, y, 2, 1);
	});
	// A small window in the gable.
	paint.fill("wood-dark", 182, ground - 21, 5, 4);
	paint.fill("window", 183, ground - 20, 3, 2);
}

/** Grass along the top of every column, hanging over the edge of each step. */
function grass(paint: Canvas, random: () => number) {
	for (let x = 0; x < W; x += 1) {
		const top = SURFACE[x] ?? YARD.y;
		const lowest = Math.max(
			top + 1,
			SURFACE[x - 1] ?? top,
			SURFACE[x + 1] ?? top
		);
		paint.fill("grass", x, top, 1, lowest - top + 1);
		if (random() < 0.35) {
			paint.fill("grass-light", x, top);
		}
		const roll = random();
		if (roll < 0.5) {
			paint.fill("grass", x, lowest + 1);
		}
		if (roll < 0.16) {
			paint.fill("grass-dark", x, lowest + 2);
		}
	}
}

/** Blades of grass and a few flowers, away from the yard. */
function meadow(paint: Canvas, random: () => number) {
	const flowers = ["flower-a", "flower-b", "flower-c"];
	for (let x = 0; x < W; x += 1) {
		const top = SURFACE[x] ?? YARD.y;
		const roll = random();
		if (x >= HOUSE.left - 4 && x <= SHAFT.right + 3) {
			continue;
		}
		if (roll < 0.05) {
			paint.fill("grass", x, top - 1);
			paint.fill(
				flowers[Math.floor(random() * flowers.length)] ?? "flower-a",
				x,
				top - 2
			);
		} else if (roll < 0.3) {
			paint.fill("grass-light", x, top - 1);
		} else if (roll < 0.36) {
			paint.fill("grass-light", x, top - 2, 1, 2);
		}
	}
}

/** Distant mountains and a nearer treeline, lower on the left. */
function distance(paint: Canvas) {
	for (let x = 0; x < W; x += 1) {
		const at = tile(x, 2);
		const ground = SURFACE[x] ?? YARD.y;
		const lift = at < 160 ? (160 - at) / 36 : 0;
		const far = Math.round(
			31 -
				7 * bell(at, 300, 64) -
				4 * bell(at, 386, 24) -
				3 * bell(at, 222, 30) +
				1.4 * Math.sin(at / 11) +
				lift
		);
		const near = Math.round(
			37 -
				3 * bell(at, 330, 46) -
				2 * bell(at, 252, 26) -
				2.2 * Math.abs(Math.sin(at / 4.4)) +
				lift * 0.8
		);
		paint.fill("far", x, far, 1, ground - far);
		paint.fill("far-light", x, far, 1, 1);
		paint.fill("mid", x, near, 1, ground - near);
	}
}

/** Ore veins: where each starts, and how many nuggets long it runs. */
const COPPER: readonly (readonly [number, number, number])[] = [
	[40, 58, 6],
	[126, 60, 6],
	[150, 63, 5],
	[262, 58, 5],
	[302, 54, 6],
	[374, 64, 6],
	[88, 76, 5],
	[250, 108, 5],
];
const GOLD: readonly (readonly [number, number, number])[] = [
	[66, 98, 6],
	[176, 104, 5],
	[332, 94, 7],
	[18, 74, 4],
	[136, 104, 4],
	[288, 64, 4],
];

/** Pockets of dirt left in the stone, and of deep rock pushing up into it. */
const PATCHES: readonly (readonly [string, number, number, number])[] = [
	["dirt", 98, 68, 3],
	["dirt", 278, 64, 2],
	["dirt", 368, 70, 2],
	["deep", 140, 100, 4],
	["deep", 310, 100, 5],
];

/** Dirt over stone over deep rock, with tile texture, pebbles and ore. */
function strata(paint: Canvas, random: () => number) {
	for (let x = 0; x < W; x += 1) {
		const top = SURFACE[x] ?? YARD.y;
		const stone = STONE[x] ?? 60;
		const deep = DEEP[x] ?? 102;
		paint.fill("dirt", x, top, 1, stone - top);
		paint.fill("stone", x, stone, 1, deep - stone);
		paint.fill("deep", x, deep, 1, H - deep);
	}
	// A ragged seam between dirt and stone.
	for (let x = 0; x < W; x += 2) {
		const stone = STONE[x] ?? 60;
		const roll = random();
		if (roll < 0.25) {
			paint.fill("stone", x, stone - 2, 2, 2);
		} else if (roll < 0.5) {
			paint.fill("dirt", x, stone, 2, 2);
		}
	}
	const rock = (x: number, y: number) => isRock(paint.at(x, y));
	for (const [kind, x, y, r] of PATCHES) {
		paint.disc(kind, x, y, r, rock);
		paint.disc(kind, x + r, y + 1, r - 1, rock);
	}
	flecks(paint, random);
	for (const [x, y, steps] of COPPER) {
		vein(paint, random, "copper", [x, y], steps);
	}
	for (const [x, y, steps] of GOLD) {
		vein(paint, random, "gold", [x, y], steps);
	}
}

/** A darker and a lighter fleck on most tiles, in the tile's own family. */
function flecks(paint: Canvas, random: () => number) {
	for (let y = 0; y < H; y += 4) {
		for (let x = 0; x < W; x += 4) {
			const family = material(paint.at(x + 1, y + 1));
			if (!ROCK.has(family)) {
				continue;
			}
			const same = (px: number, py: number) =>
				material(paint.at(px, py)) === family;
			const ox = x + Math.floor(random() * 3);
			const oy = y + Math.floor(random() * 4);
			if (random() < 0.55 && same(ox, oy) && same(ox + 1, oy)) {
				paint.fill(`${family}-dark`, ox, oy, 2, 1);
			}
			const lx = x + Math.floor(random() * 4);
			const ly = y + Math.floor(random() * 4);
			if (random() < 0.35 && same(lx, ly)) {
				paint.fill(`${family}-light`, lx, ly);
			}
			if (family === "dirt" && random() < 0.07 && same(ox, oy + 2)) {
				paint.fill("stone", ox, oy + 1, 2, 2);
				paint.fill("stone-light", ox, oy + 1);
			}
		}
	}
}

/** Hollows: the cavern, the side pockets and the shaft, then their back wall. */
function hollows(paint: Canvas, random: () => number) {
	for (let x = 0; x < W; x += 1) {
		const ceiling = CEILING[x];
		const floor = FLOOR[x];
		if (ceiling !== undefined && floor !== undefined) {
			paint.fill("cave", x, ceiling, 1, floor - ceiling);
		}
	}
	for (const { cx, cy, rx, ry } of POCKETS) {
		for (let x = cx - rx; x <= cx + rx; x += 1) {
			const t = (x - cx) / rx;
			const half = ry * Math.sqrt(Math.max(0, 1 - t * t));
			const rough = Math.floor(random() * 2);
			const top = Math.round(cy - half * 1.25) + rough;
			const bottom = Math.round(cy + half * 0.55);
			if (bottom - top >= 2) {
				paint.fill("cave", x, top, 1, bottom - top);
			}
		}
	}
	const shaftBottom = CEILING[SHAFT.left + 4] ?? 70;
	paint.fill(
		"cave",
		SHAFT.left,
		YARD.y,
		SHAFT.right - SHAFT.left + 1,
		shaftBottom - YARD.y + 1
	);
	backWall(paint, random);
}

/** Texture on the back wall of every hollow. */
function backWall(paint: Canvas, random: () => number) {
	for (let y = 0; y < H; y += 4) {
		for (let x = 0; x < W; x += 4) {
			const ox = x + Math.floor(random() * 3);
			const oy = y + Math.floor(random() * 4);
			if (
				random() < 0.5 &&
				paint.at(ox, oy) === "cave" &&
				paint.at(ox + 1, oy) === "cave"
			) {
				paint.fill("cave-dark", ox, oy, 2, 1);
			}
			const lx = x + Math.floor(random() * 4);
			if (random() < 0.18 && paint.at(lx, oy + 2) === "cave") {
				paint.fill("cave-light", lx, oy + 2);
			}
		}
	}
}

/** The lake in the cavern's basin, with sand along its bed. */
function lake(paint: Canvas, random: () => number) {
	for (let x = 0; x < W; x += 1) {
		const floor = FLOOR[x];
		if (floor === undefined || floor <= WATER) {
			continue;
		}
		paint.fill("water", x, WATER, 1, floor - WATER);
		paint.fill("water-light", x, WATER);
		paint.fill("sand", x, floor, 1, 2);
		if (random() < 0.4) {
			paint.fill("sand-dark", x, floor + 1);
		}
	}
	// Ripples, and the crystal's light caught on the water.
	for (const [x, y, w] of [
		[256, 101, 4],
		[272, 103, 5],
		[284, 101, 3],
	] as const) {
		paint.fill("water-light", x, y, w, 1);
	}
	paint.fill("crystal", 249, 100, 2, 1);
	paint.fill("crystal-light", 251, 102);
}

/** Edges where rock meets a hollow: floors catch the light, roofs and walls fall dark. */
function rims(paint: Canvas) {
	const changes: [string, number, number][] = [];
	for (let y = 1; y < H - 1; y += 1) {
		for (let x = 1; x < W - 1; x += 1) {
			const colour = paint.at(x, y);
			if (!isRock(colour)) {
				continue;
			}
			const family = material(colour);
			if (isHollow(paint.at(x, y - 1))) {
				changes.push([`${family}-light`, x, y]);
			} else if (
				isHollow(paint.at(x, y + 1)) ||
				isHollow(paint.at(x - 1, y)) ||
				isHollow(paint.at(x + 1, y))
			) {
				changes.push([`${family}-dark`, x, y]);
			}
		}
	}
	for (const [colour, x, y] of changes) {
		paint.fill(colour, x, y);
	}
}

/** Drips from the roof and moss on the floor of the cavern. */
function dripsAndMoss(paint: Canvas, random: () => number) {
	for (let x = 104; x < 302; x += 3) {
		const ceiling = CEILING[x];
		const nearShaft = x >= SHAFT.left - 2 && x <= SHAFT.right + 2;
		if (ceiling === undefined || nearShaft || random() > 0.4) {
			continue;
		}
		const length = 1 + Math.floor(random() * 3);
		paint.fill("stone-dark", x, ceiling, 2, 1);
		paint.fill("stone-dark", x, ceiling + 1, 1, length);
	}
	for (let x = 222; x < 302; x += 1) {
		const floor = FLOOR[x];
		if (floor === undefined || floor > WATER) {
			continue;
		}
		if (random() < 0.6) {
			paint.fill("moss", x, floor);
		}
		if (random() < 0.18) {
			paint.fill("moss", x, floor - 1);
		}
	}
}

/** The mine track, its buffers, a timber frame and a loaded cart. */
function mine(paint: Canvas, random: () => number) {
	const rail = CAVE.floor - 2;
	paint.fill("rail", 122, rail, 86, 1);
	for (let x = 122; x < 208; x += 5) {
		paint.fill("wood-dark", x, rail + 1, 2, 1);
	}
	for (const x of [120, 207]) {
		paint.fill("wood", x, rail - 4, 2, 5);
		paint.fill("wood-dark", x, rail - 4, 2, 1);
	}
	// A timber frame holding up the roof.
	let lintel = 0;
	for (let x = 148; x <= 175; x += 1) {
		lintel = Math.max(lintel, CEILING[x] ?? 0);
	}
	for (const x of [150, 172]) {
		paint.fill("wood", x, lintel, 2, rail - lintel + 2);
		paint.fill("wood-dark", x + 1, lintel, 1, rail - lintel + 2);
	}
	paint.fill("wood", 148, lintel, 28, 2);
	paint.fill("wood-dark", 148, lintel + 1, 28, 1);
	paint.fill("wood-light", 148, lintel, 3, 1);
	// The cart, heaped with ore.
	paint.fill("cart-light", 180, 88, 17, 1);
	paint.fill("cart", 181, 89, 15, 5);
	paint.fill("cart-dark", 181, 93, 15, 1);
	paint.fill("cart-light", 182, 89, 1, 4);
	for (const x of [185, 192]) {
		paint.fill("cart-dark", x, 89, 1, 4);
	}
	for (const x of [184, 192]) {
		paint.fill("cart-dark", x - 1, 94, 3, 3);
		paint.fill("cart-light", x, 95);
	}
	const load = ["gold", "gold", "copper", "stone-dark", "gold-light", "copper"];
	for (const [from, to, y] of [
		[182, 195, 87],
		[184, 193, 86],
		[186, 190, 85],
	] as const) {
		for (let x = from; x < to; x += 1) {
			paint.fill(load[Math.floor(random() * load.length)] ?? "gold", x, y);
		}
	}
}

/** Timbers down the shaft and a ladder from the yard to the cavern floor. */
function shaft(paint: Canvas) {
	const bottom = CEILING[SHAFT.left + 4] ?? 70;
	for (const x of [SHAFT.left, SHAFT.right]) {
		paint.fill("wood", x, YARD.y, 1, bottom - YARD.y + 1);
	}
	for (let y = YARD.y + 6; y < bottom; y += 8) {
		paint.fill("wood-dark", SHAFT.left - 1, y, 2, 1);
		paint.fill("wood-dark", SHAFT.right, y, 2, 1);
	}
	const top = YARD.y - 6;
	for (const x of [SHAFT.left + 2, SHAFT.right - 2]) {
		paint.fill("wood-light", x, top, 1, CAVE.floor - top);
	}
	for (let y = top + 1; y < CAVE.floor; y += 3) {
		paint.fill("wood", SHAFT.left + 3, y, SHAFT.right - SHAFT.left - 5, 1);
	}
}

/** Crystals in the cavern and the left pocket, with their light. */
function crystals(
	paint: Canvas,
	glow: Canvas,
	keep: (x: number, y: number) => boolean
) {
	const base = CAVE.floor - 1;
	shard(paint, 226, base, 7, 3, -2);
	shard(paint, 230, base, 15, 4, -1);
	shard(paint, 235, base, 11, 3, 2);
	shard(paint, 239, base, 6, 3, 3);
	paint.fill("crystal-dark", 228, base, 12, 1);
	glow.disc("crystal-halo", 233, 88, 26, keep);
	glow.disc("crystal-glow", 233, 90, 13, keep);
	// Small ones hanging over the lake.
	for (const [x, length] of [
		[262, 5],
		[266, 3],
	] as const) {
		shard(paint, x, CEILING[x] ?? 72, length, 2, 0, true);
	}
	glow.disc("crystal-glow", 264, 74, 7, keep);
	// The left pocket.
	const [pocket] = POCKETS;
	const floor = Math.round(pocket.cy + pocket.ry * 0.55) - 1;
	shard(paint, 34, floor, 5, 3, -1);
	shard(paint, 38, floor, 8, 3, 1);
	shard(paint, 42, floor, 4, 3, 2);
	glow.disc("crystal-halo", 39, floor - 4, 16, keep);
	glow.disc("crystal-glow", 39, floor - 3, 7, keep);
}

const VINES: readonly (readonly [number, number])[] = [
	[132, 7],
	[162, 12],
	[197, 8],
	[252, 14],
	[268, 17],
	[284, 9],
];

/** Trees: foot of the trunk, trunk height (0 for a bush) and crown radius. */
// The ends stay low: the copy sits over the left end, and over the right end
// too where the closing band mirrors the land.
const TREES: readonly (readonly [number, number, number])[] = [
	[82, 0, 3],
	[108, 9, 5],
	[146, 12, 6],
	[238, 14, 7],
	[262, 0, 4],
	[290, 8, 5],
	[326, 5, 4],
	[356, 0, 4],
	[382, 4, 4],
];

/** The land, and three glow layers: torches underground, crystals, the cottage. */
function world() {
	const random = randomSource(37);
	const land = new Canvas();
	const torches = new Canvas();
	const lights = new Canvas();
	const homes = new Canvas();

	distance(land);
	strata(land, random);
	grass(land, random);
	hollows(land, random);
	lake(land, random);
	const hollow = land.where(isHollow);
	const underground: Light = {
		glow: torches,
		halo: "torch-halo",
		inner: "torch-glow",
		keep: hollow,
		reach: 13,
	};
	const outdoors: Light = {
		glow: homes,
		halo: "surface-halo",
		inner: "surface-glow",
		keep: (_x, y) => y < YARD.y,
		reach: 8,
	};
	rims(land);
	dripsAndMoss(land, random);
	mine(land, random);
	shaft(land);
	for (const [x, length] of VINES) {
		vine(land, x, CEILING[x] ?? 72, length);
	}
	vine(land, 356, 76, 6);
	vine(land, 30, 81, 5);
	crystals(land, lights, hollow);
	torch(land, underground, 161, 84);
	torch(land, underground, 128, 88);
	torch(land, underground, 289, 88);
	torch(land, underground, 340, 80);

	meadow(land, random);
	for (const [x, height, r] of TREES) {
		tree(land, random, x, height, r);
	}
	cottage(land, homes);
	land.fill("wood-dark", TORCH_POST, YARD.y - 8, 1, 8);
	torch(land, outdoors, TORCH_POST, YARD.y - 9);

	return {
		homes: homes.paths(),
		land: land.paths(true),
		lights: lights.paths(),
		torches: torches.paths(),
	};
}

const WORLD = world();

/** The sun (the moon at night), blocky clouds, and stars that only show at night. */
const SKY = (() => {
	const random = randomSource(5);
	const sky = new Canvas();
	for (let index = 0; index < 90; index += 1) {
		const x = Math.floor(random() * W);
		const y = Math.floor(random() * 80);
		sky.fill(random() < 0.3 ? "star" : "star-dim", x, y);
	}
	sky.disc("sun-halo", 250, 26, 12);
	sky.disc("sun", 250, 26, 8);
	sky.fill("sun-mark", 246, 22, 3, 2);
	sky.fill("sun-mark", 253, 28, 2, 2);
	sky.fill("sun-mark", 247, 30, 2, 1);
	const clouds: [number, number, number][] = [
		[300, 40, 30],
		[352, 18, 26],
		[214, 56, 22],
		[370, 62, 18],
	];
	for (const [x, y, w] of clouds) {
		sky.fill("cloud", x, y, w, 4);
		sky.disc("cloud", x + Math.round(w * 0.3), y, 4);
		sky.disc("cloud", x + Math.round(w * 0.62), y - 1, 5);
		sky.fill("cloud", x, y + 4, w, 1);
		sky.fill("cloud-shade", x + 1, y + 4, w - 2, 1);
	}
	return sky.paths();
})();

function Fill({ pixels }: { pixels: Pixels }) {
	return pixels.map(({ colour, d }) => (
		<path d={d} fill={`var(--tr-${colour})`} key={colour} />
	));
}

/**
 * The backdrop of the Terraria page's first screen: the sky at the top and
 * the cross-section along the bottom, both at one scale, so a pixel of the
 * art has the same size in the sky as underground.
 */
export function CavernScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-80"
				preserveAspectRatio="xMidYMin slice"
				shapeRendering="crispEdges"
				viewBox={`0 0 ${W} ${H}`}
			>
				<Fill pixels={SKY} />
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				shapeRendering="crispEdges"
				viewBox={`0 0 ${W} ${H}`}
			>
				<Fill pixels={WORLD.land} />
				<g className="game-pulse">
					<Fill pixels={WORLD.torches} />
					<Fill pixels={WORLD.homes} />
				</g>
				<g className="game-pulse" style={{ animationDelay: "-1.2s" }}>
					<Fill pixels={WORLD.lights} />
				</g>
			</svg>
		</>
	);
}
