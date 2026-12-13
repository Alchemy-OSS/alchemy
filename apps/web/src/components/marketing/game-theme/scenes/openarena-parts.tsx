/**
 * Pieces of the gothic hall of the OpenArena page: piers, lancet windows,
 * wall torches and the teleporter ring. Colours are CSS variables (`--oa-*`
 * in themes/openarena.css).
 */

/** A clustered pier with a capital and a stepped base. */
export function Pier({
	base,
	top,
	x,
}: {
	base: number;
	top: number;
	x: number;
}) {
	return (
		<g>
			<path d={`M${x - 14} ${base}V${top}h28V${base}z`} fill="var(--oa-pier)" />
			<path
				d={`M${x + 4} ${base}V${top}h10V${base}z`}
				fill="var(--oa-pier-dark)"
			/>
			<path
				d={`M${x - 8} ${base}V${top}h4V${base}z`}
				fill="var(--oa-pier-light)"
			/>
			<path
				d={`M${x - 20} ${top}h40l-6 10h-28zM${x - 22} ${base}l4-14h36l4 14z`}
				fill="var(--oa-pier-light)"
			/>
		</g>
	);
}

/** A tall pointed window, glowing from the far side. */
export function Lancet({
	h,
	w,
	x,
	y,
}: {
	h: number;
	w: number;
	x: number;
	y: number;
}) {
	const half = w / 2;
	return (
		<g>
			<path
				d={`M${x} ${y + h}V${y + half}Q${x} ${y} ${x + half} ${y - half}Q${x + w} ${y} ${x + w} ${y + half}V${y + h}z`}
				fill="var(--oa-window)"
			/>
			<path
				d={`M${x + half - 2} ${y - half + 6}V${y + h}h4V${y - half + 6}zM${x} ${y + h * 0.5}h${w}v4H${x}z`}
				fill="var(--oa-wall-far)"
			/>
		</g>
	);
}

/** An iron wall torch with a flame and its glow. */
export function WallTorch({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-14" fill="var(--oa-torch-halo)" r="30" />
			<path d="M-3 18v-22h6v22zM-10-4h20l-4 8h-12z" fill="var(--oa-iron)" />
			<path
				d="M-8-4q-2-12 6-20 0 8 4 10 2-8 6-10 4 10-2 20z"
				fill="var(--oa-torch)"
			/>
			<path d="M-2-4q0-6 4-10 2 6 2 10z" fill="var(--oa-torch-core)" />
		</g>
	);
}

/** The teleporter: a standing stone ring on a dais, its field swirling. */
export function Teleporter({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse cy="-106" fill="var(--oa-ring-halo)" rx="118" ry="136" />
			<path
				d="M-110 0l12-18h196l12 18zM-90-18l10-12h160l10 12z"
				fill="var(--oa-floor-dark)"
			/>
			<path d="M-96-18h192v-4H-96z" fill="var(--oa-lava-light)" />
			<ellipse cy="-110" fill="var(--oa-portal)" rx="62" ry="86" />
			<g
				className="game-pulse"
				fill="none"
				stroke="var(--oa-swirl)"
				strokeWidth="5"
			>
				<ellipse cy="-110" rx="44" ry="64" />
				<ellipse cy="-110" rx="24" ry="38" />
			</g>
			<ellipse
				cy="-110"
				fill="none"
				rx="70"
				ry="94"
				stroke="var(--oa-ring)"
				strokeWidth="18"
			/>
			<path
				d="M-70-110a70 94 0 0 1 70-94"
				fill="none"
				stroke="var(--oa-ring-light)"
				strokeWidth="6"
			/>
			<path
				d="M-6-212h12v14h-12zM-82-116h14v12h-14zM68-116h14v12h-14z"
				fill="var(--oa-rune)"
			/>
			<path d="M-34-30l10-22h48l10 22z" fill="var(--oa-pier-dark)" />
		</g>
	);
}
