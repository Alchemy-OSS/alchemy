/**
 * Pieces of the Day of Defeat: Source scene: a church front, its bell tower,
 * shelled stone houses, sandbags and a fountain. Colours are CSS variables
 * (`--dds-*` in themes/dods.css).
 */

/** One path of sandbags in courses, each course offset by half a bag. */
export function sandbags(x: number, y: number, count: number, rows: number) {
	return Array.from({ length: rows }, (_, row) =>
		Array.from({ length: count - row }, (_bag, index) => {
			const bx = x + index * 30 + row * 15;
			const by = y - row * 12;
			return `M${bx + 5} ${by}h18a6 6 0 0 1 0 12h-18a6 6 0 0 1 0-12z`;
		}).join("")
	).join("");
}

/** A Romanesque church front: a gable, a rose window and a round portal. */
export function Church({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 160V40L110-20 220 40v120z" fill="var(--dds-stone-light)" />
			<path
				d="M-6 42L110-24l116 66"
				fill="none"
				stroke="var(--dds-roof)"
				strokeWidth="10"
			/>
			<path d="M10 160V50h12v110zM198 160V50h12v110z" fill="var(--dds-stone)" />
			<circle cx="110" cy="44" fill="var(--dds-stone)" r="26" />
			<circle cx="110" cy="44" fill="var(--dds-window)" r="18" />
			<path
				d="M110 26v36M92 44h36M97 31l26 26M123 31l-26 26"
				stroke="var(--dds-stone)"
				strokeWidth="3"
			/>
			<path d="M72 160V112a38 38 0 0 1 76 0v48z" fill="var(--dds-stone)" />
			<path d="M82 160V114a28 28 0 0 1 56 0v46z" fill="var(--dds-door)" />
			<path
				d="M40 104V84a8 8 0 0 1 16 0v20zM164 104V84a8 8 0 0 1 16 0v20z"
				fill="var(--dds-window)"
			/>
			<path
				d="M160 6l22 10-6 14 14 6-4 10 34 0-60-34z"
				fill="var(--dds-sky-hole)"
			/>
		</g>
	);
}

/** The bell tower: a tall square shaft, two belfry stages, a shot-off corner. */
export function Campanile({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 300V20h64v280z" fill="var(--dds-stone)" />
			<path d="M46 300V20h18v280z" fill="var(--dds-stone-shade)" />
			<path
				d="M-4 20h72v-8H-4zM-4 100h72v8H-4z"
				fill="var(--dds-stone-light)"
			/>
			<path
				d="M12 88V60a8 8 0 0 1 16 0v28zM36 88V60a8 8 0 0 1 16 0v28zM18 160v-24a7 7 0 0 1 14 0v24z"
				fill="var(--dds-window)"
			/>
			<path
				d="M-4 12L4-18l10 8 8-14 14 12 10-6 22 30z"
				fill="var(--dds-stone)"
			/>
			<path d="M40-8l18 6 10 14H40z" fill="var(--dds-stone-shade)" />
			<rect
				fill="var(--dds-bell)"
				height="14"
				rx="5"
				width="12"
				x="38"
				y="68"
			/>
		</g>
	);
}

/** A stone house broken by shellfire: a jagged top, holes and bare brick. */
export function Ruin({
	h,
	lit,
	w,
	x,
}: {
	h: number;
	lit: boolean;
	w: number;
	x: number;
}) {
	const top = 340 - h;
	const step = w / 6;
	const jag = Array.from(
		{ length: 6 },
		(_, i) =>
			`L${Math.round(x + (i + 1) * step)} ${top + ((i * 17) % 3) * 14 + (i === 3 ? 30 : 0)}`
	).join("");
	const windows = Array.from({ length: 3 }, (_, i) => {
		const wx = Math.round(x + step * (i * 2 + 0.6));
		return `M${wx} ${top + 50}h${Math.round(step * 0.8)}v22h-${Math.round(step * 0.8)}z`;
	}).join("");
	const bricks = Array.from(
		{ length: 4 },
		(_, i) => `M${x + 10 + (i % 2) * 8} ${top + 32 + i * 8}h14v4h-14z`
	).join("");
	return (
		<g>
			<path d={`M${x} 340V${top + 10}${jag}V340z`} fill="var(--dds-wall)" />
			<path
				d={windows}
				fill={lit ? "var(--dds-window-lit)" : "var(--dds-window)"}
			/>
			<path d={bricks} fill="var(--dds-brick)" />
			<path
				d={`M${x + w * 0.5} 340v-36a14 14 0 0 1 28 0v36z`}
				fill="var(--dds-door)"
			/>
		</g>
	);
}

/** A round stone fountain with a basin on a stem. */
export function Fountain({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-70 0v-20h140V0z" fill="var(--dds-stone)" />
			<path d="M-74-20h148v-6H-74z" fill="var(--dds-stone-light)" />
			<path d="M-6-26v-28h12v28z" fill="var(--dds-stone-shade)" />
			<path d="M-30-54h60l-8 10h-44z" fill="var(--dds-stone-light)" />
			<path
				d="M0-60v-12M-4-58c-14 4-20 14-22 26M4-58c14 4 20 14 22 26"
				fill="none"
				stroke="var(--dds-water)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
		</g>
	);
}
