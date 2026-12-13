/**
 * Pieces of the Ricochet scene: a floating square platform with lit edges,
 * a jump pad and a flying disc. Colours are CSS variables (`--ricochet-*` in
 * themes/ricochet.css).
 */

/** A square platform seen a little from above, its edges lit in one tone. */
export function Platform({
	thick,
	tone,
	width,
	x,
	y,
}: {
	thick: number;
	tone: "blue" | "orange";
	width: number;
	x: number;
	y: number;
}) {
	const depth = width * 0.12;
	const inset = width * 0.1;
	const back = `M${x + inset} ${y}H${x + width - inset}`;
	const top = `${back}L${x + width} ${y + depth}H${x}z`;
	const tiles = Array.from({ length: 3 }, (_, index) => {
		const step = index + 1;
		const far = x + inset + (step * (width - inset * 2)) / 4;
		return `M${far} ${y}L${x + (step * width) / 4} ${y + depth}`;
	}).join("");
	const middle = `M${x + inset / 2} ${y + depth / 2}H${x + width - inset / 2}`;
	return (
		<g>
			<path
				d={top}
				fill="none"
				stroke={`var(--ricochet-${tone}-halo)`}
				strokeLinejoin="round"
				strokeWidth="12"
			/>
			<rect
				fill="var(--ricochet-side)"
				height={thick}
				width={width}
				x={x}
				y={y + depth}
			/>
			<path d={top} fill="var(--ricochet-top)" />
			<path d={tiles + middle} stroke="var(--ricochet-tile)" strokeWidth="2" />
			<path
				d={top}
				fill="none"
				stroke={`var(--ricochet-${tone})`}
				strokeLinejoin="round"
				strokeWidth="3"
			/>
			<path
				d={`M${x} ${y + depth + thick}h${width}`}
				stroke={`var(--ricochet-${tone})`}
				strokeWidth="2"
			/>
		</g>
	);
}

/** A jump pad: three rings lying flat on a platform. */
export function Pad({ size, x, y }: { size: number; x: number; y: number }) {
	const rings = [1, 0.66, 0.33];
	return (
		<g fill="none" stroke="var(--ricochet-pad)" strokeWidth="3">
			{rings.map((ring) => (
				<ellipse
					cx={x}
					cy={y}
					key={ring}
					rx={size * ring}
					ry={size * ring * 0.2}
				/>
			))}
		</g>
	);
}

/** A disc in flight with its glow, seen edge on. */
export function Disc({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<ellipse cx={x} cy={y} fill="var(--ricochet-disc-halo)" rx="28" ry="15" />
			<ellipse
				cx={x}
				cy={y}
				fill="var(--ricochet-disc-core)"
				rx="14"
				ry="6"
				stroke="var(--ricochet-disc)"
				strokeWidth="4"
			/>
		</g>
	);
}
