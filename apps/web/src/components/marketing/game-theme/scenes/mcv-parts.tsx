/** Rounds a coordinate to one decimal, to keep path data short. */
const r = (n: number) => Math.round(n * 10) / 10;

/** Frond tips of a palm crown, relative to the crown, before scaling. */
const FRONDS = [
	[-46, 8],
	[-38, 26],
	[-22, -22],
	[0, -30],
	[20, -24],
	[38, 26],
	[46, 8],
] as const;

/** One path with the crescent-shaped fronds of a palm crown. */
export function fronds(cx: number, cy: number, s: number): string {
	return FRONDS.map(([dx, dy]) => {
		const len = Math.hypot(dx, dy);
		const flip = dx < 0 ? -1 : 1;
		const px = (dy / len) * 11 * flip;
		const py = (-Math.abs(dx) / len) * 11;
		const tipX = cx + dx * s;
		const tipY = cy + dy * s;
		const c1x = cx + (dx / 2 + px) * s;
		const c1y = cy + (dy / 2 + py) * s;
		const c2x = cx + (dx / 2 + px * 0.3) * s;
		const c2y = cy + (dy / 2 + py * 0.3) * s;
		return `M${r(cx)} ${r(cy)}Q${r(c1x)} ${r(c1y)} ${r(tipX)} ${r(tipY)}Q${r(c2x)} ${r(c2y)} ${r(cx)} ${r(cy)}z`;
	}).join("");
}

/** A coconut palm: a leaning, curved trunk under a crown of fronds. */
export function Palm({
	h,
	leaf,
	lean,
	s,
	trunk,
	x,
	y,
}: {
	h: number;
	leaf: string;
	lean: number;
	s: number;
	trunk: string;
	x: number;
	y: number;
}) {
	const topX = x + lean;
	const topY = y - h;
	return (
		<g>
			<path
				d={`M${x} ${y}Q${r(x + lean * 0.1)} ${r(y - h * 0.6)} ${topX} ${topY}`}
				fill="none"
				stroke={`var(${trunk})`}
				strokeLinecap="round"
				strokeWidth={r(6 * s)}
			/>
			<path d={fronds(topX, topY, s)} fill={`var(${leaf})`} />
		</g>
	);
}

/** A thatched hut on stilts at the water's edge; `y` is the floor. */
export function Hut({
	lit,
	s,
	x,
	y,
}: {
	lit: boolean;
	s: number;
	x: number;
	y: number;
}) {
	const w = 64 * s;
	const wall = 26 * s;
	const leg = 26 * s;
	const top = y - wall;
	return (
		<g>
			<path
				d={`M${r(x + 4 * s)} ${y}v${r(leg)}M${r(x + w * 0.36)} ${y}v${r(leg)}M${r(x + w * 0.66)} ${y}v${r(leg)}M${r(x + w - 4 * s)} ${y}v${r(leg)}M${r(x + 4 * s)} ${r(y + leg * 0.5)}L${r(x + w * 0.36)} ${r(y + leg)}`}
				stroke="var(--mcv-stilt)"
				strokeWidth={r(3 * s)}
			/>
			<rect
				fill="var(--mcv-stilt)"
				height={r(5 * s)}
				width={r(w + 16 * s)}
				x={r(x - 8 * s)}
				y={r(y - 3 * s)}
			/>
			<rect
				fill="var(--mcv-hut)"
				height={r(wall)}
				width={r(w)}
				x={x}
				y={r(top)}
			/>
			<rect
				fill="var(--mcv-opening)"
				height={r(wall * 0.8)}
				width={r(w * 0.2)}
				x={r(x + w * 0.16)}
				y={r(y - wall * 0.8)}
			/>
			<rect
				fill={lit ? "var(--mcv-window-lit)" : "var(--mcv-opening)"}
				height={r(wall * 0.36)}
				width={r(w * 0.24)}
				x={r(x + w * 0.56)}
				y={r(top + wall * 0.28)}
			/>
			<path
				d={`M${r(x - 14 * s)} ${r(top + 3 * s)}L${r(x + w * 0.24)} ${r(top - 30 * s)}H${r(x + w * 0.76)}L${r(x + w + 14 * s)} ${r(top + 3 * s)}z`}
				fill="var(--mcv-thatch)"
			/>
			<path
				d={`M${r(x + w * 0.24)} ${r(top - 30 * s)}L${r(x + w * 0.1)} ${r(top + 2 * s)}M${r(x + w * 0.5)} ${r(top - 30 * s)}V${r(top + 2 * s)}M${r(x + w * 0.76)} ${r(top - 30 * s)}L${r(x + w * 0.9)} ${r(top + 2 * s)}`}
				stroke="var(--mcv-thatch-light)"
				strokeWidth={r(2.5 * s)}
			/>
		</g>
	);
}

/** A small utility helicopter in profile, nose to the left, skids down. */
export function Huey({ s, x, y }: { s: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${s})`}>
			<path
				d="M-24 0c0-9 8-15 20-15h18c7 0 10 5 10 11v6zM22-9h42l8-11h5l-4 16H22z"
				fill="var(--mcv-heli)"
			/>
			<path
				d="M2-15v-5M-40-21h84M-20 9h42M-13 2v7M15 2v7M75-24v10"
				stroke="var(--mcv-heli)"
				strokeWidth="2.5"
			/>
		</g>
	);
}
