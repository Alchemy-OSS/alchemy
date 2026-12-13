/**
 * Pieces of the Insurgency scene: mud-brick houses, a minaret, power poles, a
 * helicopter and a burnt-out car. Colours are CSS variables (`--ins-*` in
 * themes/insurgency.css).
 */

/** A flat-roofed mud-brick house: a lit side face, a parapet, a door, a window. */
export function MudHouse({
	h,
	lit,
	w,
	x,
	y,
}: {
	h: number;
	lit: boolean;
	w: number;
	x: number;
	y: number;
}) {
	const side = Math.round(w * 0.22);
	return (
		<g>
			<rect
				fill="var(--ins-mud-shade)"
				height={h}
				width={side}
				x={x + w - side}
				y={y}
			/>
			<rect fill="var(--ins-mud)" height={h} width={w - side} x={x} y={y} />
			<path
				d={`M${x - 2} ${y}h${w + 2}v5h-${w + 2}z`}
				fill="var(--ins-mud-light)"
			/>
			<rect
				fill="var(--ins-opening)"
				height={Math.min(18, h - 12)}
				width="10"
				x={x + 8}
				y={y + h - Math.min(18, h - 12)}
			/>
			<rect
				fill={lit ? "var(--ins-window-lit)" : "var(--ins-opening)"}
				height="8"
				width="9"
				x={x + Math.round((w - side) / 2) + 6}
				y={y + 12}
			/>
		</g>
	);
}

/** A slender minaret: shaft, gallery, upper stage and a small cone. */
export function Minaret({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<path d={`M${x - 9} 330V${y + 40}h18V330z`} fill="var(--ins-minaret)" />
			<path d={`M${x + 3} 330V${y + 40}h6V330z`} fill="var(--ins-mud-shade)" />
			<path
				d={`M${x - 15} ${y + 40}h30l-4 8h-22z`}
				fill="var(--ins-minaret-dark)"
			/>
			<path d={`M${x - 6} ${y + 40}v-24h12v24z`} fill="var(--ins-minaret)" />
			<rect
				fill="var(--ins-window-lit)"
				height="8"
				width="4"
				x={x - 2}
				y={y + 24}
			/>
			<path
				d={`M${x - 8} ${y + 16}l8-16 8 16z`}
				fill="var(--ins-minaret-dark)"
			/>
		</g>
	);
}

/** Wooden power poles with two sagging wires between them. */
export function PowerLine({ poles }: { poles: [number, number][] }) {
	const wires = poles.slice(1).flatMap(([x, y], index) => {
		const [px, py] = poles[index];
		const mx = (px + x) / 2;
		const my = (py + y) / 2 + 22;
		return [-14, 14].map(
			(dx) => `M${px + dx} ${py + 4}Q${mx + dx} ${my + 4} ${x + dx} ${y + 4}`
		);
	});
	const posts = poles
		.map(([x, y]) => `M${x} ${y}v86M${x - 18} ${y + 4}h36`)
		.join("");
	return (
		<g>
			<path
				d={wires.join("")}
				fill="none"
				stroke="var(--ins-wire)"
				strokeWidth="1.5"
			/>
			<path d={posts} stroke="var(--ins-pole)" strokeWidth="4" />
		</g>
	);
}

/** A transport helicopter side on, small and far off. */
export function Heli({ s, x, y }: { s: number; x: number; y: number }) {
	return (
		<g fill="var(--ins-heli)" transform={`translate(${x} ${y}) scale(${s})`}>
			<path d="M-30 0c0-10 8-14 22-14h20c10 0 16 6 18 14z" />
			<path d="M28-2h34l4-8h4l-2 12H26z" />
			<path d="M-46-18h92v3h-92zM-2-15h4v-3h-4z" />
			<path
				d="M-20 2v4h30v-4"
				fill="none"
				stroke="var(--ins-heli)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A burnt-out saloon car, its windows gone. */
export function Wreck({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-22l12-4 22-18h50l24 18 22 4v22z" fill="var(--ins-wreck)" />
			<path d="M40-40h18v12H30zM64-40h18l14 12H64z" fill="var(--ins-opening)" />
			<circle cx="28" cy="0" fill="var(--ins-front)" r="12" />
			<circle cx="104" cy="0" fill="var(--ins-front)" r="12" />
			<path d="M0-14h130" stroke="var(--ins-wreck-rust)" strokeWidth="4" />
		</g>
	);
}
