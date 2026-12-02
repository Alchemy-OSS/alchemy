import {
	COLS,
	clamp,
	grassTop,
	type Painter,
	ROWS,
	randomSource,
	speckle,
	T,
	underground,
	Z,
} from "./pixel-painter";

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
export function forest(paint: Painter) {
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
