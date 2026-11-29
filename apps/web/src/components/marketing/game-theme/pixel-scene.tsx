import { cn } from "@alchemy/ui/lib/utils";

/**
 * The block landscapes of the Minecraft pages, drawn from code: an original
 * scene made of square blocks, not artwork from the game. Colours are CSS
 * variables (`--px-*` in game-theme.css), so one drawing serves day and night.
 */

/** Blocks across and down, and texels (the small squares of a texture) per block side. */
const COLS = 96;
const ROWS = 22;
const T = 4;
const WIDTH = COLS * T;
const HEIGHT = ROWS * T;

export type Biome = "forest" | "ocean";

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

/** Collects squares by depth and colour; each pair becomes one SVG path. */
class Painter {
	private readonly paths = new Map<string, string>();

	/** A rectangle in texels. */
	texels(z: number, colour: string, x: number, y: number, w = 1, h = 1) {
		const key = `${z}|${colour}`;
		this.paths.set(
			key,
			`${this.paths.get(key) ?? ""}M${x} ${y}h${w}v${h}h${-w}z`
		);
	}

	/** A rectangle in whole blocks. */
	blocks(z: number, colour: string, col: number, row: number, w = 1, h = 1) {
		this.texels(z, colour, col * T, row * T, w * T, h * T);
	}

	layers(): { colour: string; d: string; key: string }[] {
		return [...this.paths.entries()]
			.map(([key, d]) => {
				const [z = "0", colour = ""] = key.split("|");
				return { colour, d, key, z: Number(z) };
			})
			.sort((a, b) => a.z - b.z)
			.map(({ colour, d, key }) => ({ colour, d, key }));
	}
}

const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

/** Depths, back to front. */
const Z = {
	built: 5,
	detail: 7,
	far: 0,
	ground: 1,
	leaves: 6,
	texture: 2,
	underwater: 3,
	water: 4,
} as const;

/** A few darker and lighter texels on a block, so flat colour reads as a texture. */
function speckle(
	paint: Painter,
	random: () => number,
	col: number,
	row: number,
	colours: readonly string[],
	count: number
) {
	for (let index = 0; index < count; index += 1) {
		const colour = colours[Math.floor(random() * colours.length)] ?? "";
		paint.texels(
			Z.texture,
			colour,
			col * T + Math.floor(random() * T),
			row * T + Math.floor(random() * T),
			random() < 0.35 ? 2 : 1,
			1
		);
	}
}

/** Grass on top of a block: a full strip, then an uneven edge hanging over the earth. */
function grassTop(
	paint: Painter,
	random: () => number,
	col: number,
	row: number
) {
	paint.texels(Z.texture, "grass", col * T, row * T, T, 1);
	for (let x = 0; x < T; x += 1) {
		const roll = random();
		if (roll < 0.6) {
			paint.texels(Z.texture, "grass", col * T + x, row * T + 1, 1, 1);
		}
		if (roll < 0.18) {
			paint.texels(Z.texture, "grass", col * T + x, row * T + 2, 1, 1);
		}
		if (random() < 0.3) {
			paint.texels(Z.texture, "grass-light", col * T + x, row * T, 1, 1);
		}
	}
}

/** Earth and stone under one column, from the row below the surface to the bottom. */
function underground(
	paint: Painter,
	random: () => number,
	col: number,
	top: number,
	soil: string
) {
	const soilRows = 2 + Math.floor(random() * 2);
	const stoneTop = Math.min(ROWS, top + 1 + soilRows);
	paint.blocks(Z.ground, soil, col, top, 1, stoneTop - top);
	paint.blocks(Z.ground, "stone", col, stoneTop, 1, ROWS - stoneTop);
	for (let row = top + 1; row < stoneTop; row += 1) {
		speckle(paint, random, col, row, [`${soil}-dark`, `${soil}-light`], 3);
	}
	for (let row = stoneTop; row < ROWS; row += 1) {
		speckle(paint, random, col, row, ["stone-dark", "stone-light"], 3);
		const roll = random();
		if (roll < 0.09) {
			const ore = ["ore-coal", "ore-gold", "ore-gem"][Math.floor(roll * 33)];
			speckle(paint, random, col, row, [ore ?? "ore-coal"], 3);
		}
	}
}

/** A leafy tree: a trunk and a canopy two layers wide. */
function oak(paint: Painter, random: () => number, col: number, top: number) {
	const trunk = 3 + Math.floor(random() * 3);
	paint.blocks(Z.built, "log", col, top - trunk, 1, trunk);
	for (let row = top - trunk; row < top; row += 1) {
		paint.texels(Z.detail, "log-dark", col * T + 1, row * T, 1, T);
		paint.texels(Z.detail, "log-dark", col * T + 3, row * T + 1, 1, 2);
	}
	const crown = top - trunk;
	const rows = [
		{ half: 1, row: crown - 3 },
		{ half: 1, row: crown - 2 },
		{ half: 2, row: crown - 1 },
		{ half: 2, row: crown },
	];
	for (const { half, row } of rows) {
		for (let c = col - half; c <= col + half; c += 1) {
			const corner = Math.abs(c - col) === half;
			// Knock a few corners off, so no two trees are the same.
			if (corner && random() < 0.3) {
				continue;
			}
			if (c === col && row === crown) {
				continue;
			}
			paint.blocks(Z.leaves, "leaf", c, row);
			speckle(paint, random, c, row, ["leaf-dark", "leaf-light"], 4);
		}
	}
}

/** A palm: a tall thin trunk and a crown that droops at both ends. */
function palm(paint: Painter, random: () => number, col: number, top: number) {
	const trunk = 4 + Math.floor(random() * 2);
	const crown = top - trunk;
	for (let row = crown; row < top; row += 1) {
		paint.texels(Z.built, "log", col * T + 1, row * T, 2, T);
		paint.texels(Z.detail, "log-dark", col * T + 1, row * T + 3, 2, 1);
	}
	const leaves: [number, number][] = [
		[-2, 0],
		[-1, -1],
		[0, -1],
		[1, -1],
		[2, 0],
		[-1, 0],
		[1, 0],
		[-2, 1],
		[2, 1],
		[0, -2],
	];
	for (const [dx, dy] of leaves) {
		paint.blocks(Z.leaves, "leaf", col + dx, crown + dy);
		speckle(
			paint,
			random,
			col + dx,
			crown + dy,
			["leaf-dark", "leaf-light"],
			3
		);
	}
}

/** A small cabin with a lit window, a door and a smoking chimney. */
function cabin(paint: Painter, start: number, top: number) {
	// Walls: five blocks wide, three high, with a darker line under each plank.
	paint.blocks(Z.built, "plank", start + 1, top - 3, 5, 3);
	for (let row = top - 3; row < top; row += 1) {
		paint.texels(
			Z.detail,
			"plank-dark",
			(start + 1) * T,
			row * T + 3,
			5 * T,
			1
		);
	}
	paint.blocks(Z.built, "log", start + 1, top - 3, 1, 3);
	paint.blocks(Z.built, "log", start + 5, top - 3, 1, 3);
	// Door and its handle.
	paint.blocks(Z.detail, "door", start + 3, top - 2, 1, 2);
	paint.texels(Z.detail + 1, "plank", (start + 3) * T + 3, (top - 1) * T, 1, 1);
	// Windows.
	for (const col of [start + 2, start + 4]) {
		paint.texels(Z.detail, "window", col * T + 1, (top - 2) * T, 2, 3);
		paint.texels(
			Z.detail + 1,
			"plank-dark",
			col * T + 1,
			(top - 2) * T + 1,
			2,
			1
		);
	}
	// Roof: three steps.
	const steps = [
		{ from: start, row: top - 4, width: 7 },
		{ from: start + 1, row: top - 5, width: 5 },
		{ from: start + 2, row: top - 6, width: 3 },
	];
	for (const { from, row, width } of steps) {
		paint.blocks(Z.built, "roof", from, row, width, 1);
		paint.texels(Z.detail, "roof-dark", from * T, row * T + 3, width * T, 1);
	}
	// Chimney and smoke.
	paint.blocks(Z.built, "stone", start + 5, top - 7, 1, 2);
	paint.texels(Z.detail, "stone-dark", (start + 5) * T, (top - 7) * T, T, 1);
	paint.texels(Z.detail, "smoke", (start + 5) * T + 1, (top - 8) * T, 2, 2);
	paint.texels(Z.detail, "smoke", (start + 5) * T + 3, (top - 9) * T + 1, 2, 2);
	paint.texels(Z.detail, "smoke", (start + 6) * T + 2, (top - 10) * T, 3, 2);
	// A torch by the door.
	paint.texels(Z.detail, "log", (start + 6) * T + 1, (top - 1) * T + 1, 1, 3);
	paint.texels(Z.detail, "torch", (start + 6) * T + 1, (top - 1) * T, 1, 1);
}

/** One column of the forest: grass and flowers, or sand and water at the pond. */
function forestColumn(
	paint: Painter,
	random: () => number,
	heights: number[],
	col: number,
	water: number
) {
	const height = heights[col] ?? 7;
	const top = ROWS - height;
	const flooded = height < water;
	const shore =
		!flooded &&
		height === water &&
		((heights[col - 1] ?? water) < water ||
			(heights[col + 1] ?? water) < water);
	if (flooded || shore) {
		paint.blocks(Z.ground, "sand", col, top);
		speckle(paint, random, col, top, ["sand-dark", "sand-light"], 3);
	} else {
		paint.blocks(Z.ground, "dirt", col, top);
		speckle(paint, random, col, top, ["dirt-dark", "dirt-light"], 2);
		grassTop(paint, random, col, top);
		if (random() < 0.16) {
			const flower = random() < 0.5 ? "flower-a" : "flower-b";
			paint.texels(
				Z.detail,
				flower,
				col * T + 1 + Math.floor(random() * 2),
				top * T - 1
			);
		}
	}
	underground(paint, random, col, top, "dirt");
	if (flooded) {
		const surface = ROWS - water;
		paint.blocks(Z.water, "water", col, surface, 1, top - surface);
		paint.texels(Z.water, "water-light", col * T, surface * T, T, 1);
	}
}

/** Rolling green hills with trees, a pond and a cabin. */
function forest(paint: Painter) {
	const random = randomSource(41);
	const water = 5;
	const cabinStart = 50;
	const heights = Array.from({ length: COLS }, (_, col) => {
		const ramp = 0.5 + 0.5 * (col / COLS);
		const wave =
			2.7 * Math.sin(col / 8.5 + 1.1) +
			1.4 * Math.sin(col / 3.7 + 0.4) +
			1.3 * Math.sin(col / 21 + 2);
		return clamp(Math.round(7 + ramp * wave), 3, 12);
	});
	// Level ground under the cabin.
	const cabinHeight = Math.max(heights[cabinStart + 3] ?? 7, water + 2);
	for (let col = cabinStart; col <= cabinStart + 6; col += 1) {
		heights[col] = cabinHeight;
	}

	// Hills in the distance.
	for (let col = 0; col < COLS; col += 1) {
		const far = Math.round(
			11.5 + 3 * Math.sin(col / 11 + 2.2) + 1.6 * Math.sin(col / 4.6)
		);
		paint.blocks(Z.far, "far", col, ROWS - far, 1, far);
		paint.texels(Z.far, "far-light", col * T, (ROWS - far) * T, T, 1);
	}

	for (let col = 0; col < COLS; col += 1) {
		forestColumn(paint, random, heights, col, water);
	}

	cabin(paint, cabinStart, ROWS - cabinHeight);

	const trees = [4, 11, 30, 36, 43, 61, 68, 75, 82, 90];
	for (const col of trees) {
		const height = heights[col] ?? 0;
		if (height > water) {
			oak(paint, random, col, ROWS - height);
		}
	}
}

/** A bump of land `width` blocks wide around `centre`. */
const island = (col: number, centre: number, rise: number, width: number) =>
	rise * Math.exp(-(((col - centre) / width) ** 2));

/** A warm sea with sand islands, palms, a boat, and coral under the surface. */
function ocean(paint: Painter) {
	const random = randomSource(7);
	const water = 9;
	const surface = ROWS - water;
	const heights = Array.from({ length: COLS }, (_, col) => {
		const floor =
			4.4 + 1.2 * Math.sin(col / 5.3 + 1) + 0.8 * Math.sin(col / 2.9 + 0.3);
		const land =
			island(col, 12, 6, 4) +
			island(col, 40, 8.6, 6.5) +
			island(col, 77, 7.6, 5);
		return clamp(Math.round(floor + land), 3, 13);
	});

	// Islands on the horizon.
	for (let col = 0; col < COLS; col += 1) {
		const far = Math.round(
			water +
				island(col, 24, 3.4, 6) +
				island(col, 60, 4.6, 8) +
				island(col, 92, 3.8, 5) -
				0.4
		);
		if (far > water) {
			paint.blocks(Z.far, "far", col, ROWS - far, 1, far - water);
			paint.texels(Z.far, "far-light", col * T, (ROWS - far) * T, T, 1);
		}
	}

	for (let col = 0; col < COLS; col += 1) {
		const height = heights[col] ?? 4;
		const top = ROWS - height;
		const flooded = height <= water;
		if (height > water + 1) {
			paint.blocks(Z.ground, "sand", col, top);
			grassTop(paint, random, col, top);
		} else {
			paint.blocks(Z.ground, "sand", col, top);
			speckle(paint, random, col, top, ["sand-dark", "sand-light"], 3);
		}
		underground(paint, random, col, top, "sand");
		if (flooded) {
			seabed(paint, random, col, top, surface);
		}
	}

	for (const col of [11, 38, 43, 77]) {
		const height = heights[col] ?? 0;
		if (height > water + 1) {
			palm(paint, random, col, ROWS - height);
		}
	}

	// A small boat between the islands.
	const boat = 56;
	paint.texels(Z.built, "plank", boat * T, surface * T - 2, 5 * T, 3);
	paint.texels(Z.built, "plank-dark", boat * T + 1, surface * T, 5 * T - 2, 1);
	paint.texels(Z.built, "plank", boat * T - 1, surface * T - 3, 2, 1);
	paint.texels(Z.built, "plank", (boat + 5) * T - 1, surface * T - 3, 2, 1);
	paint.texels(
		Z.built,
		"log",
		(boat + 2) * T + 1,
		(surface - 5) * T,
		1,
		5 * T - 2
	);
	paint.texels(
		Z.built,
		"sail",
		(boat + 2) * T + 2,
		(surface - 5) * T + 1,
		7,
		11
	);
	paint.texels(
		Z.detail,
		"sail-shade",
		(boat + 2) * T + 2,
		(surface - 5) * T + 9,
		7,
		3
	);
}

/** Under the surface of one sea column: kelp or coral, now and then a fish. */
function seabed(
	paint: Painter,
	random: () => number,
	col: number,
	top: number,
	surface: number
) {
	const depth = top - surface;
	if (depth > 1 && random() < 0.3) {
		const tall = 1 + Math.floor(random() * Math.min(4, depth - 1));
		paint.texels(
			Z.underwater,
			"kelp",
			col * T + 1,
			(top - tall) * T,
			1,
			tall * T
		);
		paint.texels(Z.underwater, "kelp", col * T + 2, (top - tall) * T + 2, 1, 2);
	} else if (depth > 0 && random() < 0.2) {
		const coral = ["coral-a", "coral-b", "coral-c"][Math.floor(random() * 3)];
		paint.blocks(Z.underwater, coral ?? "coral-a", col, top - 1);
		paint.texels(
			Z.underwater,
			"sand-light",
			col * T + 1,
			(top - 1) * T + 1,
			1,
			1
		);
		paint.texels(
			Z.underwater,
			"sand-light",
			col * T + 2,
			(top - 1) * T + 3,
			1,
			1
		);
	}
	if (depth > 2 && random() < 0.12) {
		const y = (surface + 1) * T + Math.floor(random() * (depth - 2) * T);
		paint.texels(Z.underwater, "fish", col * T, y, 3, 2);
		paint.texels(Z.underwater, "fish", col * T + 3, y, 1, 1);
	}
	if (depth > 0) {
		paint.blocks(Z.water, "water", col, surface, 1, depth);
		paint.texels(Z.water, "water-light", col * T, surface * T, T, 1);
	}
}

const SCENES: Record<Biome, (paint: Painter) => void> = { forest, ocean };

function paths(draw: (paint: Painter) => void) {
	const paint = new Painter();
	draw(paint);
	return paint.layers();
}

const LANDS: Record<Biome, ReturnType<typeof paths>> = {
	forest: paths(SCENES.forest),
	ocean: paths(SCENES.ocean),
};

/** Sun (the moon at night), clouds, and stars that only show at night. */
const SKY = paths((paint) => {
	const random = randomSource(3);
	for (let index = 0; index < 70; index += 1) {
		paint.texels(
			0,
			"star",
			Math.floor(random() * WIDTH),
			Math.floor(random() * 46)
		);
	}
	paint.blocks(1, "sun-halo", 60, 2, 5, 5);
	paint.blocks(2, "sun", 61, 3, 3, 3);
	paint.texels(3, "sun-mark", 62 * T + 1, 3 * T + 2, 3, 2);
	paint.texels(3, "sun-mark", 61 * T + 2, 5 * T, 2, 2);
	const clouds = [
		{ col: 16, row: 5, width: 9 },
		{ col: 40, row: 9, width: 7 },
		{ col: 74, row: 7, width: 10 },
		{ col: 90, row: 3, width: 6 },
	];
	for (const { col, row, width } of clouds) {
		paint.blocks(4, "cloud", col, row, width, 1);
		paint.blocks(4, "cloud", col + 2, row - 1, width - 4, 1);
		paint.texels(4, "cloud-shade", col * T, row * T + 3, width * T, 1);
	}
});

function Layer({
	align,
	className,
	layers,
}: {
	align: "xMidYMax" | "xMidYMin";
	className?: string;
	layers: ReturnType<typeof paths>;
}) {
	return (
		<svg
			aria-hidden
			className={cn("pointer-events-none absolute inset-x-0 w-full", className)}
			preserveAspectRatio={`${align} slice`}
			shapeRendering="crispEdges"
			viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
		>
			{layers.map(({ colour, d, key }) => (
				<path d={d} fill={`var(--px-${colour})`} key={key} />
			))}
		</svg>
	);
}

/**
 * The backdrop of a Minecraft page's first screen: sky objects at the top and
 * the land along the bottom. Both layers share one scale, so a texel has the
 * same size in the sky as on the ground.
 */
export function PixelScene({ biome }: { biome: Biome }) {
	return (
		<>
			<Layer
				align="xMidYMin"
				className="game-scene-size game-sky-layer top-0 max-sm:opacity-70"
				layers={SKY}
			/>
			<Layer
				align="xMidYMax"
				className="game-scene-size bottom-0"
				layers={LANDS[biome]}
			/>
		</>
	);
}
