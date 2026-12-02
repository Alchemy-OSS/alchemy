/**
 * The drawing kit behind the block landscapes in pixel-scene.tsx: the grid,
 * a seeded random source, the painter that collects squares into SVG paths,
 * and the textures shared by every scene.
 */

/** Blocks across and down, and texels (the small squares of a texture) per block side. */
export const COLS = 96;
export const ROWS = 22;
export const T = 4;
export const WIDTH = COLS * T;
export const HEIGHT = ROWS * T;

/** Small repeatable random source, so the server and the browser draw the same scene. */
export function randomSource(seed: number): () => number {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

/** Collects squares by depth and colour; each pair becomes one SVG path. */
export class Painter {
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

export const clamp = (value: number, min: number, max: number) =>
	Math.min(max, Math.max(min, value));

/** Depths, back to front. */
export const Z = {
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
export function speckle(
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
export function grassTop(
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
export function underground(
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
