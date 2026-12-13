/**
 * Pieces of the Core Keeper scene (scenes/core-keeper.tsx): runs of square
 * cave tiles, ore veins, the ancient Core on its stepped dais, a minecart on
 * its rail, a small wooden base, glow tulips and cave mushrooms. Colours are
 * `--core-keeper-*` variables.
 */

/** Repeatable scatter of spores, so the server and the browser draw the same cave. */
export function stars(count: number, seed: number, top: number, end: number) {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	const next = () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 2.6 : 1.5;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (end - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

/** Tile heights written as one base-36 digit per column, so a wall reads in a line. */
export function columns(heights: string) {
	return heights.split("").map((digit) => Number.parseInt(digit, 36));
}

const TILE = 40;

/**
 * A run of square cave tiles: column `i` is `heights[i]` tiles tall, standing
 * on `base`, or hanging from it when `hang` is set.
 */
export function Blocks({
	base,
	hang = false,
	heights,
	tone,
	x,
}: {
	base: number;
	hang?: boolean;
	heights: number[];
	tone: "far" | "near" | "wall";
	x: number;
}) {
	let body = "";
	let seam = "";
	let lip = "";
	for (let col = 0; col < heights.length; col += 1) {
		const tall = heights[col] ?? 0;
		const left = x + col * TILE;
		for (let row = 0; row < tall; row += 1) {
			const top = hang ? base + row * TILE : base - (row + 1) * TILE;
			body += `M${left} ${top}h${TILE}v${TILE}h-${TILE}z`;
			seam += `M${left} ${top + TILE - 5}h${TILE}v5h-${TILE}z`;
			seam += `M${left + TILE - 5} ${top}h5v${TILE - 5}h-5z`;
		}
		if (tall > 0) {
			const edge = hang ? base + tall * TILE - 6 : base - tall * TILE;
			lip += `M${left} ${edge}h${TILE}v6h-${TILE}z`;
		}
	}
	return (
		<g>
			<path d={body} fill={`var(--core-keeper-${tone})`} />
			<path d={seam} fill={`var(--core-keeper-${tone}-dark)`} />
			<path d={lip} fill={`var(--core-keeper-${tone}-lip)`} />
		</g>
	);
}

export type Metal = "copper" | "iron" | "tin";

/** A vein of ore: a few bright chips set in a tile. */
export function Ore({ metal, x, y }: { metal: Metal; x: number; y: number }) {
	return (
		<path
			d="M0 0h10v10H0zM13 5h8v8h-8zM4 14h8v8H4z"
			fill={`var(--core-keeper-${metal})`}
			transform={`translate(${x} ${y})`}
		/>
	);
}

const RUNES = [0, 45, 90, 135, 180, 225, 270, 315];
const CLAWS = [45, 135, 225, 315];

/**
 * The ancient Core: a stone ring on a pedestal, four claws holding its heart,
 * a faceted crystal that glows.
 */
export function Core({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle fill="var(--core-keeper-core-halo)" r="176" />
			<circle
				className="game-pulse"
				fill="var(--core-keeper-core-halo)"
				r="124"
			/>
			<path d="M-58 104l16-34h84l16 34z" fill="var(--core-keeper-core-stone)" />
			<path
				d="M-42 70h84l-6 12h-72z"
				fill="var(--core-keeper-core-stone-dark)"
			/>
			<circle
				fill="none"
				r="78"
				stroke="var(--core-keeper-core-stone)"
				strokeWidth="22"
			/>
			<circle
				fill="none"
				r="66"
				stroke="var(--core-keeper-core-stone-dark)"
				strokeWidth="4"
			/>
			<g fill="var(--core-keeper-core-rune)">
				{RUNES.map((angle) => (
					<path
						d="M-4-86h8v14h-8z"
						key={angle}
						transform={`rotate(${angle})`}
					/>
				))}
			</g>
			{CLAWS.map((angle) => (
				<g key={angle} transform={`rotate(${angle})`}>
					<path
						d="M-12-70h24l-6 24q-6 10-12 0z"
						fill="var(--core-keeper-core-metal)"
					/>
					<path d="M-2-68h4v18h-4z" fill="var(--core-keeper-core-metal-dark)" />
				</g>
			))}
			<path
				d="M0-46l26 32-8 44L0 44l-18-14-8-44z"
				fill="var(--core-keeper-core-glow)"
			/>
			<path
				d="M0-46l26 32-8 44L0 44l10-52z"
				fill="var(--core-keeper-core-rune)"
			/>
			<path
				className="game-pulse"
				d="M0-46l-4 40-6 28-4-36z"
				fill="var(--core-keeper-core-light)"
			/>
		</g>
	);
}

const TIERS = [
	{ top: 384, width: 400 },
	{ top: 368, width: 320 },
	{ top: 352, width: 240 },
];

/** The stepped dais under the Core: three tiers of dressed blocks. */
export function Dais({ x }: { x: number }) {
	let body = "";
	let seam = "";
	let lip = "";
	for (const { top, width } of TIERS) {
		const left = x - width / 2;
		body += `M${left} ${top}h${width}v16h-${width}z`;
		lip += `M${left} ${top}h${width}v4h-${width}z`;
		for (let joint = left + 40; joint < left + width; joint += 40) {
			seam += `M${joint - 2} ${top + 4}h4v12h-4z`;
		}
	}
	return (
		<g>
			<path d={body} fill="var(--core-keeper-dais)" />
			<path d={seam} fill="var(--core-keeper-dais-dark)" />
			<path d={lip} fill="var(--core-keeper-dais-lip)" />
		</g>
	);
}

/** A pillar of stacked blocks by the dais, a lit crystal on its top. */
export function Pillar({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-20 0h40v150h-40z" fill="var(--core-keeper-dais)" />
			<path
				d="M-20 26h40v4h-40zM-20 56h40v4h-40zM-20 86h40v4h-40zM-20 116h40v4h-40zM14 0h6v150h-6z"
				fill="var(--core-keeper-dais-dark)"
			/>
			<path d="M-26-10h52v12h-52z" fill="var(--core-keeper-dais-lip)" />
			<circle
				className="game-pulse"
				cy="-30"
				fill="var(--core-keeper-crystal-halo)"
				r="30"
			/>
			<path d="M0-54l14 24-14 20-14-20z" fill="var(--core-keeper-crystal)" />
			<path d="M0-54l5 24-5 20z" fill="var(--core-keeper-crystal-light)" />
		</g>
	);
}

/** A rail of iron on wooden sleepers. */
export function Rail({ from, to, y }: { from: number; to: number; y: number }) {
	let sleepers = "";
	for (let x = from; x < to; x += 26) {
		sleepers += `M${x} ${y - 6}h14v6h-14z`;
	}
	return (
		<g>
			<path d={sleepers} fill="var(--core-keeper-sleeper)" />
			<path
				d={`M${from} ${y - 9}H${to}v4H${from}z`}
				fill="var(--core-keeper-rail)"
			/>
		</g>
	);
}

/** A minecart heaped with ore, standing on the rail. */
export function Minecart({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-24-46h12v12h-12zM2-48h12v14H2z"
				fill="var(--core-keeper-copper)"
			/>
			<path d="M-12-52h14v18h-14z" fill="var(--core-keeper-tin)" />
			<path d="M14-44h10v10H14z" fill="var(--core-keeper-iron)" />
			<path d="M-34-34h68l-8 28h-52z" fill="var(--core-keeper-cart)" />
			<path
				d="M-34-34h68v6h-68zM-4-28h8v22h-8z"
				fill="var(--core-keeper-cart-dark)"
			/>
			<g fill="var(--core-keeper-cart-dark)">
				<circle cx="-18" cy="-4" r="7" />
				<circle cx="18" cy="-4" r="7" />
			</g>
		</g>
	);
}

/** The wooden base: a plank floor and frame, a workbench, a chest and a torch. */
export function Base({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M16-104h12v96H16zM292-104h12v96h-12zM28-88l26-16h10L28-80zM292-88l-26-16h-10l36 24z"
				fill="var(--core-keeper-plank-dark)"
			/>
			<path d="M6-118h308v14H6z" fill="var(--core-keeper-plank)" />
			<path d="M0-8h320v8H0z" fill="var(--core-keeper-plank)" />
			<path
				d="M60-8h3v8h-3zM140-8h3v8h-3zM220-8h3v8h-3zM6-106h308v2H6z"
				fill="var(--core-keeper-plank-dark)"
			/>
			<path d="M40-46h84v10H40z" fill="var(--core-keeper-plank)" />
			<path
				d="M46-36h8v28h-8zM110-36h8v28h-8z"
				fill="var(--core-keeper-plank-dark)"
			/>
			<path d="M58-58h22v8H58zM66-50h6v4h-6z" fill="var(--core-keeper-tool)" />
			<path d="M96-60h16l-3 14h-10z" fill="var(--core-keeper-copper)" />
			<path d="M150-42h56v34h-56z" fill="var(--core-keeper-chest)" />
			<path d="M150-42h56v12h-56z" fill="var(--core-keeper-chest-dark)" />
			<path
				d="M150-30h56v4h-56zM174-34h8v10h-8zM156-42h4v34h-4zM196-42h4v34h-4z"
				fill="var(--core-keeper-chest-band)"
			/>
			<path
				d="M178-104v16"
				stroke="var(--core-keeper-plank-dark)"
				strokeWidth="2"
			/>
			<circle
				className="game-pulse"
				cx="178"
				cy="-81"
				fill="var(--core-keeper-fire-glow)"
				r="26"
			/>
			<path d="M172-88h12v14h-12z" fill="var(--core-keeper-fire)" />
			<path d="M175-85h6v8h-6z" fill="var(--core-keeper-fire-core)" />
			<circle
				className="game-pulse"
				cx="250"
				cy="-68"
				fill="var(--core-keeper-fire-glow)"
				r="30"
			/>
			<path d="M248-60h5v52h-5z" fill="var(--core-keeper-plank-dark)" />
			<path d="M250.5-78q9 9 0 18q-9-9 0-18z" fill="var(--core-keeper-fire)" />
			<path
				d="M250.5-72q4 5 0 10q-4-5 0-10z"
				fill="var(--core-keeper-fire-core)"
			/>
		</g>
	);
}

/** A glow tulip: a slim stem and a lit, cupped bloom. */
export function Tulip({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle
				className="game-pulse"
				cy="-24"
				fill="var(--core-keeper-tulip-glow)"
				r="14"
			/>
			<path
				d="M0 0q-2-10 0-20"
				fill="none"
				stroke="var(--core-keeper-stem)"
				strokeWidth="3"
			/>
			<path d="M0-6q-10-2-10-12q8 2 10 10z" fill="var(--core-keeper-stem)" />
			<path
				d="M-7-30q0 10 7 10t7-10l-4 4-3-6-3 6z"
				fill="var(--core-keeper-tulip)"
			/>
		</g>
	);
}

/** A glow mushroom: a spotted cap that lights the cave floor round it. */
export function Mushroom({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<circle cy="-34" fill="var(--core-keeper-mushroom-halo)" r="44" />
			<path
				d="M-6 0q2-16 0-30h12q-2 14 0 30z"
				fill="var(--core-keeper-mushroom)"
			/>
			<path
				d="M-28-28q4-26 28-26t28 26z"
				fill="var(--core-keeper-mushroom-cap)"
			/>
			<path d="M-24-28h48v4h-48z" fill="var(--core-keeper-mushroom)" />
			<g fill="var(--core-keeper-mushroom-spot)">
				<circle cx="-12" cy="-38" r="4" />
				<circle cx="8" cy="-44" r="3" />
				<circle cx="16" cy="-34" r="3" />
			</g>
		</g>
	);
}
