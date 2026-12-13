/**
 * Pieces of the Team Fortress Classic scene: battlements, a sentry gun, a
 * supply crate and a bridge lamp. Colours are CSS variables (`--tfc-*` in
 * themes/tfc.css).
 */

/** A crenellated top for a wall, as one path of merlons. */
export function merlons(from: number, to: number, top: number) {
	const count = Math.floor((to - from) / 36);
	return Array.from({ length: count }, (_, index) => {
		const x = from + 6 + index * 36;
		return `M${x} ${top}h22v-16h-22z`;
	}).join("");
}

/** A sentry gun on its tripod, aimed to the left. */
export function Sentry({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M0-18L-16 0M0-18L16 0M0-18v18"
				stroke="var(--tfc-metal-dark)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<rect
				fill="var(--tfc-metal)"
				height="18"
				rx="3"
				width="30"
				x="-14"
				y="-36"
			/>
			<rect
				fill="var(--tfc-metal-dark)"
				height="6"
				rx="2"
				width="30"
				x="-40"
				y="-31"
			/>
			<rect fill="var(--tfc-red)" height="5" width="30" x="-14" y="-24" />
		</g>
	);
}

/** A supply crate with a band in a team colour. */
export function Supply({ band, x, y }: { band: string; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill="var(--tfc-crate)" height="34" width="48" y="-34" />
			<rect fill={band} height="8" width="48" y="-24" />
			<path
				d="M3-31h42v28H3z"
				fill="none"
				stroke="var(--tfc-wood-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A lamp on a bridge post; it lights at night. */
export function Lamp({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<circle cx={x} cy={y} fill="var(--tfc-lamp-halo)" r="20" />
			<path
				d={`M${x - 5} ${y - 6}h10l3 10h-16z`}
				fill="var(--tfc-lamp)"
				stroke="var(--tfc-metal-dark)"
				strokeWidth="2"
			/>
		</g>
	);
}
