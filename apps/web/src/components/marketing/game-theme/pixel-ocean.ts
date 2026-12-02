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

/** A bump of land `width` blocks wide around `centre`. */
const island = (col: number, centre: number, rise: number, width: number) =>
	rise * Math.exp(-(((col - centre) / width) ** 2));

/** A warm sea with sand islands, palms, a boat, and coral under the surface. */
export function ocean(paint: Painter) {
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
