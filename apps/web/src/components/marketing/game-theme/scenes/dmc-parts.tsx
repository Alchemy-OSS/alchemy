/**
 * Pieces of the Deathmatch Classic scene: battlements, a wall torch, a rune
 * stone and a row of spikes. Colours are CSS variables (`--dmc-*` in
 * themes/dmc.css).
 */

/** A crenellated top for a wall, as one path of merlons. */
export function crenels(from: number, to: number, top: number) {
	const count = Math.floor((to - from) / 30);
	return Array.from({ length: count }, (_, index) => {
		const x = from + 5 + index * 30;
		return `M${x} ${top}h18v-14h-18z`;
	}).join("");
}

/** A torch on an iron bracket. */
export function Torch({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle fill="var(--dmc-torch-halo)" r="34" />
			<path d="M-6 6h12l-4 18h-4z" fill="var(--dmc-iron)" />
			<path
				d="M0-22c10 10 10 20 0 26-10-6-10-16 0-26z"
				fill="var(--dmc-torch)"
			/>
			<path
				d="M0-10c5 5 5 10 0 13-5-3-5-8 0-13z"
				fill="var(--dmc-torch-core)"
			/>
		</g>
	);
}

/** A standing stone with a carved mark that glows. */
export function RuneStone({
	height,
	mark,
	x,
}: {
	height: number;
	mark: string;
	x: number;
}) {
	return (
		<g transform={`translate(${x} 424)`}>
			<path
				d={`M0 0v-${height}l8-12h26l8 14v${height - 2}z`}
				fill="var(--dmc-rune-stone)"
			/>
			<path
				d={`M34 0v-${height}l8 2v${height - 2}z`}
				fill="var(--dmc-rune-stone-dark)"
			/>
			<path
				d={mark}
				fill="none"
				stroke="var(--dmc-rune-halo)"
				strokeLinecap="round"
				strokeWidth="9"
			/>
			<path
				d={mark}
				fill="none"
				stroke="var(--dmc-rune)"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="3.5"
			/>
		</g>
	);
}

/** A row of iron spikes along the ground. */
export function spikes(from: number, to: number, base: number) {
	const count = Math.floor((to - from) / 18);
	return Array.from({ length: count }, (_, index) => {
		const x = from + index * 18;
		const tall = 22 + ((index * 7) % 3) * 6;
		return `M${x} ${base}l6-${tall}l6 ${tall}z`;
	}).join("");
}
