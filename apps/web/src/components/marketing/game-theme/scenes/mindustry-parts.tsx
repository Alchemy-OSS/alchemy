/**
 * Pieces of the Mindustry scene (scenes/mindustry.tsx), laid out on a tile
 * grid seen from above at a tilt: a tile is 32 wide and 20 deep, and a block
 * stands up from its tiles with a darker front face. Colours are `--mdy-*`
 * variables (themes/mindustry.css).
 */

export const TILE = 32;
export const DEPTH = 20;
/** Where row 0 of the floor meets the far cliffs. */
export const HORIZON = 240;

/** Left edge of a column and top edge of a row of the floor. */
export const tx = (c: number) => c * TILE - 16;
export const ty = (r: number) => HORIZON + r * DEPTH;

/** Park and Miller's generator: exact in doubles, the same in every engine. */
function random(seed: number) {
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

/** Square pixel stars, the same on the server and in the browser. */
export function stars(count: number, seed: number, top: number, end: number) {
	const next = random(seed);
	return Array.from({ length: count }, (_, index) => {
		const size = next() < 0.25 ? 4 : 2;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (end - top));
		return { key: index, size, x, y };
	});
}

/** Whole tiles picked at random in a stretch of floor, as one path. */
export function floorTiles(count: number, seed: number, rows: number) {
	const next = random(seed);
	return Array.from({ length: count }, () => {
		const c = Math.floor(next() * 51);
		const r = Math.floor(next() * rows);
		return `M${tx(c)} ${ty(r)}h${TILE}v${DEPTH}h-${TILE}z`;
	}).join("");
}

/** An oval patch of ore, three nuggets showing on each of its tiles. */
export function orePatch(
	cx: number,
	cy: number,
	rx: number,
	ry: number,
	seed: number,
) {
	const next = random(seed);
	const parts: string[] = [];
	for (let c = Math.ceil(cx - rx); c <= cx + rx; c++) {
		for (let r = Math.max(0, Math.ceil(cy - ry)); r <= cy + ry; r++) {
			const reach = ((c - cx) / rx) ** 2 + ((r - cy) / ry) ** 2;
			if (reach <= 0.7 + next() * 0.5) {
				const x = tx(c);
				const y = ty(r);
				parts.push(
					`M${x + 5} ${y + 3}h9v6h-9zM${x + 18} ${y + 8}h8v5h-8zM${x + 8} ${y + 13}h7v5h-7z`,
				);
			}
		}
	}
	return parts.join("");
}

/** A disc built of pixel rows, for the sun or the moon. */
export function pixelDisc(cx: number, cy: number, radius: number) {
	const rows = Math.floor(radius / 6);
	return Array.from({ length: rows * 2 }, (_, index) => {
		const y = (index - rows) * 6;
		const mid = Math.abs(y + 3);
		const half = Math.round(Math.sqrt(radius ** 2 - mid ** 2) / 6) * 6;
		return `M${cx - half} ${cy + y}h${half * 2}v6h-${half * 2}z`;
	}).join("");
}

/** Pixel steps along the top of a range, one column of the grid each. */
export function ridge(heights: number[], base: number, lift = 0) {
	const steps = heights
		.map((height, index) => `V${base - height + lift}H${(index + 1) * TILE}`)
		.join("");
	return `M0 ${base}${steps}V${base}z`;
}

interface Spot {
	c: number;
	r: number;
}

/** A block standing on its tiles: shadow, front face, then the top. */
export function Block({
	c,
	h = 1,
	r,
	side,
	top,
	w = 1,
	z,
}: Spot & { h?: number; side: string; top: string; w?: number; z: number }) {
	const x = tx(c);
	const y = ty(r);
	const width = w * TILE;
	const depth = h * DEPTH;
	return (
		<>
			<rect
				fill="var(--mdy-shadow)"
				height={depth}
				width={width}
				x={x + 6}
				y={y + 4}
			/>
			<rect fill={side} height={z} width={width} x={x} y={y + depth - z} />
			<rect fill={top} height={depth} width={width} x={x} y={y - z} />
		</>
	);
}

/** A conveyor along a row, running from column `from` towards `to`. */
export function Belt({
	from,
	items,
	r,
	to,
}: {
	from: number;
	items: [number, string][];
	r: number;
	to: number;
}) {
	const left = Math.min(from, to);
	const count = Math.abs(to - from) + 1;
	const x = tx(left);
	const y = ty(r) - 3;
	const width = count * TILE;
	const marks = Array.from({ length: count }, (_, index) => {
		const cx = tx(left + index);
		return to > from
			? `M${cx + 9} ${y + 5}h6l7 5-7 5h-6l7-5z`
			: `M${cx + 23} ${y + 5}h-6l-7 5 7 5h6l-7-5z`;
	}).join("");
	return (
		<g>
			<rect
				fill="var(--mdy-shadow)"
				height={DEPTH}
				width={width}
				x={x + 4}
				y={y + 5}
			/>
			<rect
				fill="var(--mdy-belt-rail)"
				height="3"
				width={width}
				x={x}
				y={y + DEPTH}
			/>
			<rect fill="var(--mdy-belt)" height={DEPTH} width={width} x={x} y={y} />
			<path
				d={`M${x} ${y}h${width}v3h-${width}zM${x} ${y + 17}h${width}v3h-${width}z`}
				fill="var(--mdy-belt-rail)"
			/>
			<path d={marks} fill="var(--mdy-belt-mark)" />
			{items.map(([index, fill]) => (
				<rect
					fill={fill}
					height="8"
					key={index}
					width="10"
					x={tx(left + index) + 11}
					y={y + 6}
				/>
			))}
		</g>
	);
}

/** A mechanical drill on its ore: a 2 by 2 block, a rotor, the ore at the hub. */
export function Drill({
	c,
	item,
	r,
	spin,
}: Spot & { item: string; spin?: boolean }) {
	const x = tx(c);
	const y = ty(r) - 16;
	return (
		<g>
			<Block
				c={c}
				h={2}
				r={r}
				side="var(--mdy-block-side)"
				top="var(--mdy-block)"
				w={2}
				z={16}
			/>
			<rect
				fill="var(--mdy-block-dark)"
				height="30"
				width="52"
				x={x + 6}
				y={y + 5}
			/>
			<path
				d={`M${x} ${y}h64v3h-64zM${x + 2} ${y + 6}h4v4h-4zM${x + 58} ${y + 6}h4v4h-4zM${x + 2} ${y + 30}h4v4h-4zM${x + 58} ${y + 30}h4v4h-4z`}
				fill="var(--mdy-block-light)"
			/>
			<g transform={`translate(${x + 32} ${y + 20}) scale(1 0.625)`}>
				<g
					className={spin ? "game-sweep" : undefined}
					fill="var(--mdy-block-light)"
				>
					<rect height="44" width="8" x="-4" y="-22" />
					<rect height="8" width="44" x="-22" y="-4" />
				</g>
				<rect fill={item} height="16" width="16" x="-8" y="-8" />
			</g>
		</g>
	);
}

/** A small twin-barrelled turret on a one-tile base. */
export function Duo({ c, r, turn = 0 }: Spot & { turn?: number }) {
	return (
		<g>
			<Block
				c={c}
				r={r}
				side="var(--mdy-block-side)"
				top="var(--mdy-block-dark)"
				z={10}
			/>
			<g transform={`translate(${tx(c) + 16} ${ty(r)}) rotate(${turn})`}>
				<path
					d="M-7-20h4v16h-4zM3-20h4v16H3z"
					fill="var(--mdy-barrel)"
				/>
				<rect fill="var(--mdy-turret)" height="12" width="20" x="-10" y="-6" />
				<rect
					fill="var(--mdy-turret-dark)"
					height="4"
					width="20"
					x="-10"
					y="2"
				/>
				<rect fill="var(--mdy-lamp)" height="4" width="4" x="-2" y="-3" />
			</g>
		</g>
	);
}

/** A heavier energy turret on a 2 by 2 base, its long barrel tipped with light. */
export function Lancer({ c, r, turn = 0 }: Spot & { turn?: number }) {
	return (
		<g>
			<Block
				c={c}
				h={2}
				r={r}
				side="var(--mdy-block-side)"
				top="var(--mdy-block-dark)"
				w={2}
				z={16}
			/>
			<g transform={`translate(${tx(c) + 32} ${ty(r) + 4}) rotate(${turn})`}>
				<rect fill="var(--mdy-barrel)" height="34" width="6" x="-3" y="-40" />
				<rect fill="var(--mdy-lamp)" height="6" width="6" x="-3" y="-46" />
				<path d="M-14-8h28l6 10-6 10h-28l-6-10z" fill="var(--mdy-turret)" />
				<path d="M-20 2h40l-6 10h-28z" fill="var(--mdy-turret-dark)" />
				<rect fill="var(--mdy-lamp)" height="6" width="8" x="-4" y="-2" />
			</g>
		</g>
	);
}

/** The core: a 3 by 3 block with yellow corner marks and a glowing hatch. */
export function Core({ c, r }: Spot) {
	const x = tx(c);
	const y = ty(r) - 26;
	return (
		<g>
			<Block
				c={c}
				h={3}
				r={r}
				side="var(--mdy-block-side)"
				top="var(--mdy-block)"
				w={3}
				z={26}
			/>
			<rect
				fill="var(--mdy-block-light)"
				height="44"
				width="80"
				x={x + 8}
				y={y + 8}
			/>
			<path
				d={`M${x} ${y}h18v5h-13v7h-5zM${x + 78} ${y}h18v12h-5v-7h-13zM${x} ${y + 48}h5v7h13v5h-18zM${x + 91} ${y + 48}h5v12h-18v-5h13z`}
				fill="var(--mdy-team)"
			/>
			<rect
				fill="var(--mdy-block-dark)"
				height="28"
				width="48"
				x={x + 24}
				y={y + 16}
			/>
			<path
				d={`M${x + 16} ${y + 22}h64v16h-64zM${x + 30} ${y + 12}h36v36h-36z`}
				fill="var(--mdy-glow-halo)"
			/>
			<rect
				fill="var(--mdy-glow)"
				height="16"
				width="28"
				x={x + 34}
				y={y + 22}
			/>
			<path
				d={`M${x + 8} ${y + 66}h16v8h-16zM${x + 40} ${y + 66}h16v8h-16zM${x + 72} ${y + 66}h16v8h-16z`}
				fill="var(--mdy-block-dark)"
			/>
			<path
				d={`M${x} ${y + 60}h96v3h-96z`}
				fill="var(--mdy-team-dark)"
			/>
		</g>
	);
}

/** A one-tile wall block, copper or titanium. */
export function Wall({ c, metal, r }: Spot & { metal: "copper" | "titanium" }) {
	const x = tx(c);
	const y = ty(r) - 12;
	return (
		<g>
			<Block
				c={c}
				r={r}
				side={`var(--mdy-${metal}-wall-side)`}
				top={`var(--mdy-${metal}-wall)`}
				z={12}
			/>
			<path
				d={`M${x + 3} ${y + 3}h26v3h-26zM${x + 3} ${y + 6}h3v10h-3z`}
				fill={`var(--mdy-${metal}-wall-light)`}
			/>
		</g>
	);
}

/** A solar panel: a low block with a blue face of cells. */
export function Solar({ c, r }: Spot) {
	const x = tx(c);
	const y = ty(r) - 4;
	return (
		<g>
			<Block
				c={c}
				r={r}
				side="var(--mdy-block-side)"
				top="var(--mdy-solar)"
				z={4}
			/>
			<path
				d={`M${x + 4} ${y + 3}h10v6h-10zM${x + 18} ${y + 3}h10v6h-10zM${x + 4} ${y + 11}h10v6h-10zM${x + 18} ${y + 11}h10v6h-10z`}
				fill="var(--mdy-solar-light)"
			/>
		</g>
	);
}
