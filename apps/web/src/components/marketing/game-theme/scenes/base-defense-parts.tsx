/** Rounds a coordinate to one decimal, to keep path data short. */
const r = (n: number) => Math.round(n * 10) / 10;

/** One path of overlapping loops: a coil of razor wire from x0 to x1. */
export function coil(x0: number, x1: number, y: number, size: number) {
	const count = Math.floor((x1 - x0) / (size * 1.5));
	return Array.from({ length: count }, (_loop, index) => {
		const x = r(x0 + index * size * 1.5);
		return `M${x} ${y}a${size} ${size} 0 1 0 ${size * 2} 0a${size} ${size} 0 1 0 -${size * 2} 0`;
	}).join("");
}

/** Slanted black bars of hazard paint, `step` wide, inside a box. */
export function stripes(x: number, y: number, w: number, h: number, step = 10) {
	const lean = r(h * 0.6);
	const count = Math.floor((w - lean - step) / (step * 2)) + 1;
	return Array.from({ length: count }, (_bar, index) => {
		const left = r(x + step * 0.5 + index * step * 2);
		return `M${left} ${y + h}l${lean} -${h}h${step}l-${lean} ${h}z`;
	}).join("");
}

/** A row of sandbags: left edge, top, count, bag width, bag height. */
export type BagRow = readonly [number, number, number, number, number];

/** Stacked sandbags, one rounded bag at a time. */
export function Bags({ rows }: { rows: readonly BagRow[] }) {
	const bags = rows.flatMap(([x, y, count, w, h]) =>
		Array.from({ length: count }, (_bag, index) => ({
			h,
			w,
			x: x + index * (w + 2),
			y,
		}))
	);
	return (
		<g fill="var(--bd-sandbag)" stroke="var(--bd-sandbag-dark)" strokeWidth="2">
			{bags.map((bag) => (
				<rect
					height={bag.h}
					key={`${bag.x}-${bag.y}`}
					rx={bag.h / 2}
					width={bag.w}
					x={bag.x}
					y={bag.y}
				/>
			))}
		</g>
	);
}

/** A lattice floodlight tower; `y` is its foot, the lamp bank sits on top. */
export function Tower({ h, x, y }: { h: number; x: number; y: number }) {
	const top = y - h;
	const half = (at: number) => r(22 - (15 * (y - at)) / h);
	const steps = Math.floor((h - 16) / 26);
	const zigzag = Array.from({ length: steps + 1 }, (_rung, index) => {
		const at = y - index * 26;
		const side = index % 2 === 0 ? -1 : 1;
		return `${index === 0 ? "M" : "L"}${r(x + side * half(at))} ${at}`;
	}).join("");
	return (
		<g>
			<circle cx={x} cy={top - 12} fill="var(--bd-lamp-halo)" r="30" />
			<path
				d={`M${x - 22} ${y}L${x - 7} ${top}M${x + 22} ${y}L${x + 7} ${top}${zigzag}`}
				fill="none"
				stroke="var(--bd-tower)"
				strokeWidth="3"
			/>
			<rect
				fill="var(--bd-tower)"
				height="24"
				rx="2"
				width="52"
				x={x - 26}
				y={top - 24}
			/>
			<path
				d={`M${x - 22} ${top - 20}h12v8h-12zM${x - 6} ${top - 20}h12v8h-12zM${x + 10} ${top - 20}h12v8h-12zM${x - 14} ${top - 9}h12v6h-12zM${x + 2} ${top - 9}h12v6h-12z`}
				fill="var(--bd-lamp)"
			/>
		</g>
	);
}

/** Body of a sentry gun, nose along +x: rects as x, y, width, height, fill. */
const GUN = [
	[26, -3.5, 52, 7, "--bd-gun-dark"],
	[66, -5.5, 12, 11, "--bd-gun-dark"],
	[-20, -12, 46, 22, "--bd-gun"],
	[-6, -19, 22, 8, "--bd-gun-light"],
	[10, -17, 8, 4, "--bd-sensor"],
	[-30, 2, 18, 16, "--bd-olive"],
	[-20, -3, 46, 3, "--bd-hazard"],
] as const;

/** An automated sentry gun on a tripod, aimed `angle` degrees, firing tracers. */
export function Sentry({
	angle,
	s,
	x,
	y,
}: {
	angle: number;
	s: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${s})`}>
			<path
				d="M0 0L-24 44M0 0L24 44M0 0V46M-14 26H14"
				stroke="var(--bd-gun-dark)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<g transform={`rotate(${angle})`}>
				<path
					d="M88 0H1100"
					stroke="var(--bd-tracer)"
					strokeDasharray="34 26"
					strokeWidth="2.6"
				/>
				<path
					className="game-pulse"
					d="M78 0l10-9 2 7 14-1-12 6 10 8-13-3-4 8-2-9z"
					fill="var(--bd-flash)"
				/>
				{GUN.map(([gx, gy, w, h, fill]) => (
					<rect
						fill={`var(${fill})`}
						height={h}
						key={`${gx}-${gy}`}
						rx={h > 6 ? 2 : 0}
						width={w}
						x={gx}
						y={gy}
					/>
				))}
			</g>
		</g>
	);
}
