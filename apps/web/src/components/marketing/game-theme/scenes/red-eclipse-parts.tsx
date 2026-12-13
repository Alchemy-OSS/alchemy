/**
 * Pieces of the rooftop course of the Red Eclipse page: the ringed eclipse,
 * angular towers, wall-run panels, ramps and roof gear. Colours are CSS
 * variables (`--re-*` in themes/red-eclipse.css).
 */

/** The eclipsed sun: a dark disk inside a red corona and a bright rim. */
export function Eclipse({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle className="game-pulse" fill="var(--re-halo)" r="124" />
			<circle fill="var(--re-corona-soft)" r="102" />
			<circle fill="none" r="86" stroke="var(--re-corona)" strokeWidth="10" />
			<circle fill="var(--re-disk)" r="76" />
			<path
				d="M-76 0a76 76 0 0 1 62-74.7"
				fill="none"
				stroke="var(--re-rim)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<ellipse
				fill="none"
				rx="146"
				ry="20"
				stroke="var(--re-ring)"
				strokeWidth="5"
				transform="rotate(-12)"
			/>
		</g>
	);
}

/** An angular tower with a sloped top and rows of lit slots. */
export function Tower({
	h,
	slope,
	w,
	x,
}: {
	h: number;
	slope: number;
	w: number;
	x: number;
}) {
	const base = 320;
	const slots = Array.from({ length: Math.floor((h - 30) / 22) }, (_, row) =>
		row % 2 === 0
			? `M${x + 10} ${base - 20 - row * 22}h${w - 20}v5H${x + 10}z`
			: ""
	).join("");
	return (
		<g>
			<path
				d={`M${x} ${base}V${base - h + slope}L${x + w} ${base - h}V${base}z`}
				fill="var(--re-far)"
			/>
			<path
				d={`M${x + w * 0.7} ${base}V${base - h + slope * 0.3}L${x + w} ${base - h}V${base}z`}
				fill="var(--re-far-light)"
			/>
			<path d={slots} fill="var(--re-far-window)" />
		</g>
	);
}

/** A tall wall-run panel on a frame, with a lit stripe down its face. */
export function WallPanel({
	base,
	h,
	x,
}: {
	base: number;
	h: number;
	x: number;
}) {
	return (
		<g>
			<path
				d={`M${x} ${base}V${base - h}l14-14h38V${base}z`}
				fill="var(--re-panel)"
			/>
			<path
				d={`M${x + 40} ${base}V${base - h - 14}h12V${base}z`}
				fill="var(--re-block-dark)"
			/>
			<path
				d={`M${x + 10} ${base - 14}V${base - h + 6}l8-8h6v${h - 12}z`}
				fill="var(--re-stripe)"
			/>
			<path
				d={`M${x + 28} ${base - 20}v${-h * 0.6}`}
				stroke="var(--re-panel-line)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A roof air unit with a fan grille. */
export function AirUnit({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-28h54V0z" fill="var(--re-block-light)" />
			<path d="M40 0v-28h14V0z" fill="var(--re-block-dark)" />
			<circle cx="20" cy="-14" fill="var(--re-vent)" r="9" />
			<path
				d="M11-14h18M20-23v18"
				stroke="var(--re-block-light)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A mast with a warning light at its tip. */
export function Beacon({ h, x, y }: { h: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d={`M-2 0v${-h}h4V0z`} fill="var(--re-rail)" />
			<circle cy={-h} fill="var(--re-light-halo)" r="14" />
			<circle cy={-h} fill="var(--re-light)" r="4" />
		</g>
	);
}
