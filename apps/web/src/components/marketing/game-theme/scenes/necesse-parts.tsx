import { type Painter, randomSource } from "../pixel-painter";

/**
 * The drawing behind the Necesse scene (scenes/necesse.tsx), on a grid of
 * 400 by 110 texels, seen from above at a tilt: the sea with a ship and a
 * dock on the left, and a settlement inside a log palisade, with houses
 * under coloured roofs, a flag and a campfire, farm plots, an orchard and a
 * mine in the hill behind. Colour names become `--necesse-*` variables.
 */

/** Depths, back to front. */
const Z = {
	built: 4,
	detail: 5,
	far: 0,
	front: 6,
	ground: 3,
	hill: 1,
	sea: 2,
} as const;

/** The horizon: the land and the sea are seen from above below this row. */
const HORIZON = 60;

/** The first column of sand on row `y`: the shore runs down to the right. */
function shore(y: number) {
	return 100 + Math.floor((y - HORIZON) * 0.35);
}

/** Sun or moon, pixel clouds and the stars that only show at night. */
export function sky(paint: Painter) {
	const random = randomSource(17);
	for (let index = 0; index < 64; index += 1) {
		const x = Math.floor(random() * 400);
		const y = Math.floor(random() * 64);
		paint.texels(0, "star", x, y);
	}
	paint.texels(1, "sun-halo", 292, 8, 16, 16);
	paint.texels(2, "sun", 296, 11, 8, 10);
	paint.texels(2, "sun", 295, 12, 10, 8);
	paint.texels(3, "sun-mark", 298, 13, 3, 2);
	const clouds = [
		{ width: 18, x: 176, y: 22 },
		{ width: 12, x: 240, y: 12 },
		{ width: 16, x: 346, y: 30 },
	];
	for (const { width, x, y } of clouds) {
		paint.texels(4, "cloud", x, y, width, 3);
		paint.texels(4, "cloud", x + 3, y - 2, width - 7, 2);
		paint.texels(4, "cloud-shade", x, y + 3, width, 1);
	}
}

/** The sea on the left, a far island on its horizon and the sandy shore. */
function sea(paint: Painter, random: () => number) {
	paint.texels(Z.far, "hill-far", 14, 56, 22, 4);
	paint.texels(Z.far, "hill-far", 19, 54, 12, 2);
	for (let y = HORIZON; y < 110; y += 1) {
		const edge = shore(y);
		paint.texels(Z.sea, y < 84 ? "sea" : "sea-dark", 0, y, edge, 1);
		paint.texels(Z.ground, "foam", edge - 1, y, 1, 1);
		paint.texels(Z.ground, "sand", edge, y, 7, 1);
	}
	for (let index = 0; index < 40; index += 1) {
		const y = HORIZON + 2 + Math.floor(random() * 48);
		const x = Math.floor(random() * (shore(y) - 8));
		const width = 2 + Math.floor(random() * 4);
		paint.texels(Z.sea, "sea-light", x, y, width, 1);
	}
	paint.texels(Z.ground, "sand-dark", 108, 80, 3, 1);
	paint.texels(Z.ground, "sand-dark", 114, 100, 3, 1);
}

/** A trading ship at anchor seen from above, and the dock reaching out. */
function harbour(paint: Painter) {
	for (let row = 0; row < 8; row += 1) {
		const inset = Math.abs(row - 4) * 2;
		paint.texels(Z.built, "hull", 20 + inset, 74 + row, 36 - inset, 1);
		paint.texels(Z.detail, "hull-dark", 20 + inset, 74 + row, 1, 1);
	}
	paint.texels(Z.built, "plank", 26, 76, 26, 4);
	paint.texels(Z.detail, "plank-dark", 26, 78, 26, 1);
	paint.texels(Z.built, "hull-dark", 22, 82, 32, 2);
	paint.texels(Z.detail, "foam", 16, 82, 4, 1);
	paint.texels(Z.detail, "foam", 54, 83, 6, 1);
	paint.texels(Z.front, "mast", 38, 58, 1, 20);
	for (let y = 60; y < 74; y += 1) {
		const half = 4 + Math.floor((y - 60) / 3);
		paint.texels(Z.detail, "sail", 38 - half, y, half * 2 + 1, 1);
		paint.texels(Z.detail, "sail-shade", 38 + half, y, 1, 1);
	}
	paint.texels(Z.detail, "flag", 39, 57, 4, 2);
	paint.texels(Z.built, "plank", 72, 88, 40, 6);
	for (let x = 74; x < 112; x += 4) {
		paint.texels(Z.detail, "plank-dark", x, 88, 1, 6);
	}
	for (const x of [73, 86, 99]) {
		paint.texels(Z.detail, "plank-dark", x, 94, 2, 2);
	}
	paint.texels(Z.detail, "crate", 96, 84, 5, 5);
	paint.texels(Z.detail, "crate-dark", 96, 84, 5, 1);
	paint.texels(Z.detail, "crate", 102, 86, 4, 4);
	paint.texels(Z.detail, "crate-dark", 102, 86, 4, 1);
	paint.texels(Z.detail, "pole", 76, 80, 1, 8);
	paint.texels(Z.detail, "fire", 75, 79, 3, 2);
}

/** Low hills along the horizon, and the hill with the mine on the right. */
function hills(paint: Painter, random: () => number) {
	for (let x = 104; x < 400; x += 1) {
		const top = Math.round(53 + 2 * Math.sin(x / 17) + Math.sin(x / 6));
		paint.texels(Z.far, "hill-far", x, top, 1, HORIZON + 2 - top);
	}
	for (let x = 334; x < 400; x += 1) {
		const top = Math.max(38, Math.round(HORIZON - (x - 334) * 0.7));
		paint.texels(Z.hill, "rock", x, top + 2, 1, HORIZON + 2 - top);
		paint.texels(Z.hill, "grass", x, top, 1, 2 + Math.floor(random() * 2));
		if (random() < 0.3) {
			const y = top + 4 + Math.floor(random() * (HORIZON - top));
			paint.texels(Z.hill, "rock-dark", x, y, 2, 1);
		}
	}
	paint.texels(Z.built, "mine", 362, 48, 11, 12);
	paint.texels(Z.built, "mine", 364, 46, 7, 2);
	paint.texels(Z.detail, "plank-dark", 360, 47, 2, 13);
	paint.texels(Z.detail, "plank-dark", 373, 47, 2, 13);
	paint.texels(Z.detail, "plank", 359, 45, 17, 2);
	for (const x of [355, 380]) {
		paint.texels(Z.detail, "plank-dark", x, 52, 1, 7);
		paint.texels(Z.detail, "fire", x - 1, 50, 3, 2);
	}
}

/** The grass of the settlement, the worn paths and the shadow of the wall. */
function ground(paint: Painter, random: () => number) {
	for (let y = HORIZON; y < 110; y += 1) {
		const start = shore(y) + 7;
		paint.texels(Z.ground, "grass", start, y, 400 - start, 1);
	}
	for (let index = 0; index < 260; index += 1) {
		const y = HORIZON + 1 + Math.floor(random() * 49);
		const x = shore(y) + 8 + Math.floor(random() * (392 - shore(y)));
		const colour = random() < 0.7 ? "grass-light" : "grass-dark";
		paint.texels(Z.ground, colour, x, y, 2, 1);
	}
	paint.texels(Z.ground, "path", 118, 88, 184, 4);
	paint.texels(Z.ground, "path", 300, 66, 6, 22);
	paint.texels(Z.ground, "grass-dark", 118, 92, 184, 1);
}

/** One sharpened log of the palisade, `tall` texels high from row `y`. */
function stake(paint: Painter, x: number, y: number, tall: number) {
	paint.texels(Z.built, "log", x, y + 1, 3, tall - 1);
	paint.texels(Z.built, "log", x + 1, y, 1, 1);
	paint.texels(Z.built, "log-dark", x + 2, y + 1, 1, tall - 1);
}

/** The palisade round the settlement: a back wall with a gate, two sides. */
function palisade(paint: Painter) {
	for (let x = 122; x < 396; x += 3) {
		if (x < 297 || x > 307) {
			stake(paint, x, 60, 9);
		}
	}
	paint.texels(Z.built, "log-dark", 296, 56, 2, 13);
	paint.texels(Z.built, "log-dark", 307, 56, 2, 13);
	paint.texels(Z.built, "log", 296, 56, 13, 2);
	paint.texels(Z.ground, "shadow", 122, 69, 274, 2);
	for (let y = 62; y < 104; y += 2) {
		if (y < 80 || y > 94) {
			stake(paint, 120, y, 8);
			paint.texels(Z.built, "log-dark", 120, y + 1, 3, 1);
		}
		stake(paint, 393, y, 8);
		paint.texels(Z.built, "log-dark", 393, y + 1, 3, 1);
	}
}

type Roof = "blue" | "green" | "red";

/**
 * A house seen from above at a tilt: a short timber-framed front with a
 * door and lit windows, under a deep roof that shows both of its slopes.
 */
function house(
	paint: Painter,
	x: number,
	base: number,
	width: number,
	roof: Roof,
) {
	const top = base - 6;
	paint.texels(Z.ground, "shadow", x + 2, base, width, 2);
	paint.texels(Z.ground, "shadow", x + width, top - 8, 2, 14);
	paint.texels(Z.built, "wall", x, top, width, 6);
	paint.texels(Z.built, "wall-shade", x + width - 2, top, 2, 6);
	paint.texels(Z.built, "timber", x, top, 1, 6);
	paint.texels(Z.built, "timber", x + width - 1, top, 1, 6);
	paint.texels(Z.detail, "door", x + Math.floor(width / 2) - 1, base - 5, 3, 5);
	paint.texels(Z.detail, "window", x + 3, top + 1, 2, 2);
	paint.texels(Z.detail, "window", x + width - 5, top + 1, 2, 2);
	for (let row = 0; row < 12; row += 1) {
		const back = row < 5;
		const tile = !back && row % 3 === 1;
		const colour = back || tile ? `roof-${roof}-dark` : `roof-${roof}`;
		paint.texels(Z.built, colour, x - 1, top - 12 + row, width + 2, 1);
	}
	paint.texels(Z.detail, `roof-${roof}-dark`, x - 1, top - 12, 1, 12);
	paint.texels(Z.detail, `roof-${roof}-dark`, x + width, top - 12, 1, 12);
	paint.texels(Z.detail, "timber", x - 1, top - 8, width + 2, 1);
}

const SETTLERS = [
	{ shirt: "shirt-a", x: 172, y: 98 },
	{ shirt: "shirt-b", x: 190, y: 100 },
];

/** The settlement flag on its pole, and the campfire with two settlers. */
function square(paint: Painter) {
	paint.texels(Z.ground, "shadow", 171, 94, 4, 1);
	paint.texels(Z.built, "pole", 170, 76, 1, 18);
	paint.texels(Z.detail, "flag", 171, 76, 9, 5);
	paint.texels(Z.detail, "flag-dark", 171, 79, 9, 2);
	paint.texels(Z.ground, "rock", 178, 96, 10, 5);
	paint.texels(Z.built, "log", 179, 97, 8, 3);
	paint.texels(Z.detail, "fire", 180, 94, 6, 4);
	paint.texels(Z.detail, "fire", 181, 92, 4, 2);
	paint.texels(Z.detail, "fire-core", 182, 95, 2, 2);
	for (const { shirt, x, y } of SETTLERS) {
		paint.texels(Z.ground, "shadow", x - 1, y, 4, 1);
		paint.texels(Z.detail, "skin", x, y - 7, 2, 2);
		paint.texels(Z.detail, shirt, x, y - 5, 2, 3);
		paint.texels(Z.detail, "leg", x, y - 2, 2, 2);
	}
}

/** Two tilled plots seen from above: rows of wheat, rows of cabbages. */
function farm(paint: Painter) {
	for (const left of [210, 246]) {
		paint.texels(Z.built, "soil", left, 94, 30, 12);
		for (let y = 95; y < 106; y += 3) {
			paint.texels(Z.detail, "soil-dark", left + 1, y + 2, 28, 1);
			for (let x = left + 1; x < left + 29; x += left < 240 ? 2 : 4) {
				if (left < 240) {
					paint.texels(Z.detail, "crop", x, y, 1, 2);
					paint.texels(Z.detail, "crop-ripe", x, y, 1, 1);
				} else {
					paint.texels(Z.detail, "crop", x, y, 3, 2);
				}
			}
		}
	}
}

/** Fruit trees seen from above, each with its shadow. */
function orchard(paint: Painter, random: () => number) {
	const widths = [4, 8, 10, 10, 10, 8, 4];
	const trees: [number, number][] = [
		[322, 80],
		[340, 88],
		[358, 78],
		[372, 92],
	];
	for (const [x, base] of trees) {
		paint.texels(Z.ground, "shadow", x - 3, base, 10, 2);
		paint.texels(Z.built, "trunk", x, base - 4, 2, 4);
		for (let row = 0; row < widths.length; row += 1) {
			const width = widths[row] ?? 0;
			const y = base - 10 + row;
			paint.texels(Z.built, "leaf", x + 1 - width / 2, y, width, 1);
		}
		for (let index = 0; index < 6; index += 1) {
			const fx = x - 3 + Math.floor(random() * 8);
			const fy = base - 9 + Math.floor(random() * 5);
			paint.texels(Z.detail, random() < 0.5 ? "fruit" : "leaf-light", fx, fy);
		}
	}
}

/** Darker grass, tufts, stones and flowers along the bottom edge. */
function front(paint: Painter, random: () => number) {
	for (let x = 124; x < 400; x += 1) {
		const tall = 2 + Math.floor(random() * 3);
		paint.texels(Z.front, "front", x, 110 - tall, 1, tall);
		if (random() < 0.06) {
			paint.texels(Z.front, random() < 0.5 ? "flower" : "flower-alt", x, 106);
		}
	}
	paint.texels(Z.front, "rock", 6, 104, 10, 6);
	paint.texels(Z.front, "rock-light", 8, 104, 4, 1);
	paint.texels(Z.front, "rock", 18, 107, 6, 3);
}

/** The land layer: everything below the sky, back to front. */
export function land(paint: Painter) {
	const random = randomSource(23);
	sea(paint, random);
	harbour(paint);
	hills(paint, random);
	ground(paint, random);
	palisade(paint);
	house(paint, 186, 76, 28, "blue");
	paint.texels(Z.detail, "chimney", 206, 56, 3, 6);
	house(paint, 230, 82, 22, "green");
	house(paint, 138, 84, 24, "red");
	square(paint);
	farm(paint);
	orchard(paint, random);
	front(paint, random);
}

/** Halos round the torches, the dock lamp and the campfire, which pulse. */
export function glow(paint: Painter) {
	paint.texels(0, "glow", 175, 86, 16, 14);
	paint.texels(0, "glow", 351, 46, 9, 9);
	paint.texels(0, "glow", 376, 46, 9, 9);
	paint.texels(0, "glow", 71, 76, 11, 8);
}

/** Smoke from the chimney and the campfire, drawn in a drifting layer. */
export function smoke(paint: Painter) {
	const puffs: [number, number, number][] = [
		[207, 52, 3],
		[209, 47, 4],
		[206, 41, 5],
		[182, 87, 2],
		[183, 82, 3],
		[181, 76, 4],
	];
	for (const [x, y, size] of puffs) {
		paint.texels(0, "smoke", x, y, size, size);
	}
}
