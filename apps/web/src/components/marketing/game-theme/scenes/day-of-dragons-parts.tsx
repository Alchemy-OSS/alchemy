/**
 * Pieces of the Day of Dragons scene (scenes/day-of-dragons.tsx): gliding
 * dragons, rock spires, dead trees, a nest of eggs on a crag and the bones
 * of old prey. Colours are `--day-of-dragons-*` variables.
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

/**
 * A dragon gliding to the right on spread wings: the far wing in shade, the
 * near wing raised, a long tail with a barbed tip and a horned head.
 */
export function Dragon({
	flip,
	scale = 1,
	x,
	y,
}: {
	flip?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		>
			<path
				d="M-4 0q36 26 18 82q-12-18-26-22q0 18-10 28q-8-16-22-20q-4-30-12-60z"
				fill="var(--day-of-dragons-dragon-dark)"
			/>
			<path
				d="M-120 18l-18-10 6 12-8 10zM-120 18q34-6 64-12q22-8 44-8q32 0 50-12l16-8q10-4 18 2l8 6-10 4-10-2-14 12q-16 12-42 16q-26 4-54 2q-36 4-70 0z"
				fill="var(--day-of-dragons-dragon)"
			/>
			<path
				d="M74-22l-16-12 20 6zM66-20l-14-16 18 10z"
				fill="var(--day-of-dragons-dragon)"
			/>
			<path
				d="M8-6q14-58-30-118q-10 34-24 46q-6-16-20-22q-4 26-18 38q-10-10-24-12q6 26-4 58q50 4 120 10z"
				fill="var(--day-of-dragons-dragon)"
			/>
			<path
				d="M-22-124q-2 60-16 116M-22-124q-30 50-58 98M-22-124q-50 46-86 102"
				fill="none"
				stroke="var(--day-of-dragons-dragon-dark)"
				strokeWidth="2"
			/>
			<circle cx="70" cy="-17" fill="var(--day-of-dragons-eye)" r="2" />
		</g>
	);
}

/** A tall rock spire of the badlands, banded and lit on one side. */
export function Spire({
	scale = 1,
	tone,
	x,
	y,
}: {
	scale?: number;
	tone: "far" | "near";
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M-26 0l6-42-8-30 10-36-4-30 12-22 14 4 6 26-6 28 10 34-6 30 8 38z"
				fill={`var(--day-of-dragons-spire-${tone})`}
			/>
			<path
				d="M12-160l6 26-6 28 10 34-6 30 8 38h-14l4-36-6-34 4-30-4-24z"
				fill={`var(--day-of-dragons-spire-${tone}-light)`}
			/>
			<path
				d="M-22-40h40M-20-72h36M-16-108h28"
				stroke={`var(--day-of-dragons-spire-${tone}-dark)`}
				strokeWidth="4"
			/>
		</g>
	);
}

/** A dead tree standing in the dry ground. */
export function Snag({ flip, x, y }: { flip?: boolean; x: number; y: number }) {
	return (
		<path
			d="M0 0v-70l-18-26M0-44l16-22 10-4M0-62l-10-10"
			fill="none"
			stroke="var(--day-of-dragons-snag)"
			strokeLinecap="round"
			strokeWidth="5"
			transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}
		/>
	);
}

/** A nest of sticks on a ledge, three speckled eggs in it. */
export function Nest({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse fill="var(--day-of-dragons-egg-halo)" rx="60" ry="30" />
			<ellipse
				cx="-20"
				cy="-10"
				fill="var(--day-of-dragons-egg)"
				rx="11"
				ry="15"
			/>
			<ellipse
				cx="2"
				cy="-14"
				fill="var(--day-of-dragons-egg-alt)"
				rx="12"
				ry="17"
			/>
			<ellipse
				cx="24"
				cy="-9"
				fill="var(--day-of-dragons-egg)"
				rx="10"
				ry="14"
			/>
			<path
				d="M-24-16h3v3h-3zM-16-6h3v3h-3zM0-22h3v3h-3zM6-10h3v3h-3zM22-14h3v3h-3z"
				fill="var(--day-of-dragons-egg-spot)"
			/>
			<path
				d="M-44-4q44 22 88 0l-6 10q-38 14-76 0z"
				fill="var(--day-of-dragons-nest)"
			/>
			<path
				d="M-50-2l30 8M-30 8l40-12M4 10l40-14M20 2l32 4M-40 2l20-10"
				stroke="var(--day-of-dragons-nest-dark)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
		</g>
	);
}

const RIBS = [0, 1, 2, 3, 4, 5];

/** The bleached ribs and spine of something large, half sunk in the ground. */
export function Bones({ x, y }: { x: number; y: number }) {
	return (
		<g
			fill="none"
			stroke="var(--day-of-dragons-bone)"
			strokeLinecap="round"
			transform={`translate(${x} ${y})`}
		>
			<path d="M-80 0q20-60 90-62q50 0 86 30" strokeWidth="6" />
			{RIBS.map((index) => (
				<path
					d={`M${-56 + index * 24} ${-38 - (index % 3) * 4}q${10 - index * 2} 22 ${-4 + index} 38`}
					key={index}
					strokeWidth="5"
				/>
			))}
			<path d="M96-32l20 4 6 10" strokeWidth="5" />
		</g>
	);
}

/** A jagged basalt rock. */
export function Crag({
	fill,
	scale = 1,
	x,
	y,
}: {
	fill: string;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<path
			d="M-34 0l6-22 12-6 6-20 12 10 10-4 12 22 10 20z"
			fill={fill}
			transform={`translate(${x} ${y}) scale(${scale})`}
		/>
	);
}
