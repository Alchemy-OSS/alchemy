/**
 * Pieces of the Luanti scene (scenes/luanti.tsx): a box drawn in a three
 * quarter view, and what stands on the blocks: apple trees, pines, bushes,
 * torches, a lamp block, papyrus and flowers. Colours are `--lua-*`
 * variables from themes/luanti.css.
 */

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
export function stars(count: number, seed: number, top: number, end: number) {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	const next = () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (end - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

interface BoxProps {
	dx: number;
	dy: number;
	front: string;
	h: number;
	side: string;
	stroke?: string;
	top: string;
	w: number;
	x: number;
	y: number;
}

/**
 * A box seen from the front, a little from above and from the right: its
 * front, its top and its right side. (x, y) is the top front left corner.
 */
export function Box({
	dx,
	dy,
	front,
	h,
	side,
	stroke = "var(--lua-edge)",
	top,
	w,
	x,
	y,
}: BoxProps) {
	return (
		<g stroke={stroke} strokeLinejoin="round">
			<path d={`M${x} ${y}h${w}l${dx} ${-dy}h${-w}z`} fill={top} />
			<path d={`M${x + w} ${y}l${dx} ${-dy}v${h}l${-dx} ${dy}z`} fill={side} />
			<rect fill={front} height={h} width={w} x={x} y={y} />
		</g>
	);
}

/** Where a piece stands: the middle of the top of its block. */
export interface Spot {
	scale?: number;
	x: number;
	y: number;
}

const WOOD = {
	front: "var(--lua-wood)",
	side: "var(--lua-wood-side)",
	top: "var(--lua-wood-top)",
};
const LEAF = {
	front: "var(--lua-leaf)",
	side: "var(--lua-leaf-side)",
	top: "var(--lua-leaf-top)",
};
const PINE = {
	front: "var(--lua-pine)",
	side: "var(--lua-pine-side)",
	top: "var(--lua-pine-top)",
};

/** An apple tree: a square trunk under one big block of leaves. */
export function Oak({ scale = 1, x, y }: Spot) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<Box {...WOOD} dx={6} dy={5} h={56} w={14} x={-7} y={-56} />
			<Box {...LEAF} dx={20} dy={18} h={60} w={72} x={-40} y={-112} />
			<path
				d="M-32-100h9v9h-9zM-6-88h9v9h-9zM14-104h9v9h-9zM18-70h9v9h-9zM-26-66h9v9h-9z"
				fill="var(--lua-leaf-side)"
			/>
			<path
				d="M-18-84h7v7h-7zM4-64h7v7h-7zM22-94h7v7h-7z"
				fill="var(--lua-apple)"
			/>
		</g>
	);
}

const PINE_TIERS = [
	{ dx: 16, dy: 14, w: 60, y: -54 },
	{ dx: 13, dy: 11, w: 46, y: -80 },
	{ dx: 10, dy: 9, w: 32, y: -106 },
];

/** A pine: tiers of needles that step in towards the top. */
export function Pine({ scale = 1, x, y }: Spot) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<Box {...WOOD} dx={5} dy={4} h={32} w={12} x={-6} y={-32} />
			{PINE_TIERS.map((tier) => (
				<Box
					{...PINE}
					dx={tier.dx}
					dy={tier.dy}
					h={24}
					key={tier.y}
					w={tier.w}
					x={-tier.w / 2 - 4}
					y={tier.y}
				/>
			))}
			<Box {...PINE} dx={6} dy={5} h={18} w={16} x={-10} y={-124} />
		</g>
	);
}

/** A low bush of leaves. */
export function Bush({ scale = 1, x, y }: Spot) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<Box {...LEAF} dx={10} dy={9} h={20} w={30} x={-18} y={-20} />
		</g>
	);
}

/** A torch on a block, with a glow that only shows at night. */
export function Torch({ x, y }: Spot) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle
				className="game-pulse"
				cy="-26"
				fill="var(--lua-torch-halo)"
				r="36"
			/>
			<rect fill="var(--lua-wood)" height="22" width="4" x="-2" y="-22" />
			<rect fill="var(--lua-flame)" height="8" width="6" x="-3" y="-30" />
			<rect fill="var(--lua-flame-core)" height="4" width="2" x="-1" y="-28" />
		</g>
	);
}

/** A lamp block set on a block, lit at night. */
export function Lamp({ x, y }: Spot) {
	return (
		<g>
			<circle cx={x} cy={y - 22} fill="var(--lua-lamp-halo)" r="54" />
			<Box
				dx={20}
				dy={18}
				front="var(--lua-lamp)"
				h={40}
				side="var(--lua-lamp-side)"
				top="var(--lua-lamp-top)"
				w={40}
				x={x - 30}
				y={y - 31}
			/>
			<path
				d={`M${x - 22} ${y - 23}h24v24h-24z`}
				fill="none"
				stroke="var(--lua-lamp-core)"
				strokeWidth="4"
			/>
		</g>
	);
}

/** Papyrus by the water: jointed green stalks. */
export function Papyrus({ x, y }: Spot) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-12 0v-52h5V0zM-2 0v-74h5V0zM8 0v-40h5V0z"
				fill="var(--lua-papyrus)"
			/>
			<path
				d="M-12-20h5v3h-5zM-2-30h5v3h-5zM-2-56h5v3h-5zM8-22h5v3h-5z"
				fill="var(--lua-papyrus-dark)"
			/>
		</g>
	);
}

function Flower({ fill, x, y }: Spot & { fill: string }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-12" stroke="var(--lua-grass-side)" strokeWidth="2" />
			<rect fill={fill} height="7" width="8" x="-4" y="-18" />
		</g>
	);
}

export function Rose(spot: Spot) {
	return <Flower {...spot} fill="var(--lua-rose)" />;
}

export function Dandelion(spot: Spot) {
	return <Flower {...spot} fill="var(--lua-dandelion)" />;
}

/** A flat cloud made of two slabs. */
export function Cloud({ w, x, y }: { w: number; x: number; y: number }) {
	const colours = {
		front: "var(--lua-cloud)",
		side: "var(--lua-cloud-side)",
		stroke: "none",
		top: "var(--lua-cloud-top)",
	};
	return (
		<g>
			<Box {...colours} dx={22} dy={10} h={12} w={w} x={x} y={y} />
			<Box
				{...colours}
				dx={18}
				dy={8}
				h={10}
				w={Math.round(w * 0.45)}
				x={x + Math.round(w * 0.7)}
				y={y + 14}
			/>
		</g>
	);
}
