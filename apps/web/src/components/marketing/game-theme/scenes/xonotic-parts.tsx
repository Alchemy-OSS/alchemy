/**
 * Pieces of the orbital arena of the Xonotic page: a banded gas giant, far
 * station spires, sloped hull walls with light strips, the warp gate and the
 * pads on the main deck. Colours are CSS variables (`--xonotic-*` in
 * themes/xonotic.css).
 */

/** One horizontal band of a planet, cut to its disc. */
function band(cx: number, cy: number, r: number, y1: number, y2: number) {
	const half = (y: number) => Math.sqrt(Math.max(r * r - (y - cy) ** 2, 0));
	const top = half(y1);
	const bottom = half(y2);
	return `M${cx - top} ${y1}H${cx + top}A${r} ${r} 0 0 1 ${cx + bottom} ${y2}H${cx - bottom}A${r} ${r} 0 0 1 ${cx - top} ${y1}z`;
}

/** A gas giant with bands, a shaded limb and a tilted ring. */
export function Planet({ cx, cy, r }: { cx: number; cy: number; r: number }) {
	const bands = [
		band(cx, cy, r, cy - r * 0.62, cy - r * 0.46),
		band(cx, cy, r, cy - r * 0.18, cy + r * 0.02),
		band(cx, cy, r, cy + r * 0.3, cy + r * 0.42),
	].join("");
	const ring = r * 1.75;
	return (
		<g>
			<g transform={`rotate(-14 ${cx} ${cy})`}>
				<path
					d={`M${cx - ring} ${cy}A${ring} ${r * 0.26} 0 0 1 ${cx + ring} ${cy}`}
					fill="none"
					stroke="var(--xonotic-ring)"
					strokeWidth="7"
				/>
			</g>
			<circle cx={cx} cy={cy} fill="var(--xonotic-planet)" r={r} />
			<path d={bands} fill="var(--xonotic-planet-band)" />
			<path
				d={`M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}A${r * 0.62} ${r} 0 0 0 ${cx} ${cy - r}z`}
				fill="var(--xonotic-planet-shade)"
			/>
			<g transform={`rotate(-14 ${cx} ${cy})`}>
				<path
					d={`M${cx + ring} ${cy}A${ring} ${r * 0.26} 0 0 1 ${cx - ring} ${cy}`}
					fill="none"
					stroke="var(--xonotic-ring)"
					strokeWidth="7"
				/>
			</g>
		</g>
	);
}

/** A far station spire: a tapered tower with a mast and lit windows. */
export function spire(x: number, w: number, h: number, base: number) {
	return `M${x} ${base}l${w * 0.18} ${-h}h${w * 0.64}l${w * 0.18} ${h}zM${x + w * 0.46} ${base - h}v-28h${w * 0.08}v28z`;
}

/** A sloped hull wall, drawn from its outer edge, with light strips. */
export function HullWall({ flip }: { flip?: boolean }) {
	return (
		<g transform={flip ? "translate(1600 0) scale(-1 1)" : undefined}>
			<path d="M0 440V262l170-18 250 44v152z" fill="var(--xonotic-hull)" />
			<path
				d="M0 262l170-18 250 44v14L170 258 0 276z"
				fill="var(--xonotic-hull-light)"
			/>
			<path
				d="M300 440V284l120 4v152zM0 360h420v10H0z"
				fill="var(--xonotic-hull-dark)"
			/>
			<path d="M120 300h120l-8 58h-104z" fill="var(--xonotic-hull-dark)" />
			<path
				d="M14 300h86M14 330h86M140 318h82M316 320h86M316 348h86"
				stroke="var(--xonotic-strip)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<rect fill="var(--xonotic-strip-glow)" height="70" width="420" y="296" />
		</g>
	);
}

/** The warp gate: an octagonal steel frame showing another place inside. */
export function WarpGate({ base, x }: { base: number; x: number }) {
	const top = base - 210;
	const outer = `M${x - 86} ${base}V${top + 40}l40-40h92l40 40V${base}z`;
	const inner = `M${x - 64} ${base - 6}V${top + 50}l30-30h68l30 30V${base - 6}z`;
	return (
		<g>
			<path
				d={`${outer}${inner}`}
				fill="var(--xonotic-frame)"
				fillRule="evenodd"
			/>
			<path
				d={`M${x + 46} ${top}l40 40V${base}h-22V${top + 50}l-30-30z`}
				fill="var(--xonotic-deck-dark)"
			/>
			<path d={inner} fill="var(--xonotic-warp-sky)" />
			<path
				d={`M${x - 64} ${top + 92}h128v12h-128zM${x - 64} ${top + 122}h128v8h-128z`}
				fill="var(--xonotic-warp-band)"
			/>
			<circle
				cx={x + 18}
				cy={top + 112}
				fill="var(--xonotic-warp-sun)"
				r="18"
			/>
			<path
				d={`M${x - 64} ${base - 6}V${top + 150}l22-10 18 8 30-22 26 14 32-6V${base - 6}z`}
				fill="var(--xonotic-warp-land)"
			/>
			<path className="game-pulse" d={inner} fill="var(--xonotic-warp-glow)" />
			<path
				d={`M${x - 72} ${base - 4}V${top + 46}l34-34h76l34 34V${base - 4}`}
				fill="none"
				stroke="var(--xonotic-frame-light)"
				strokeWidth="4"
			/>
			<path
				d={`M${x - 96} ${base}h192v-14h-192zM${x - 20} ${top - 6}h40v14h-40z`}
				fill="var(--xonotic-deck-dark)"
			/>
		</g>
	);
}

/** A round launch pad set into the deck with lift chevrons above it. */
export function LaunchPad({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--xonotic-strip-glow)"
				height="120"
				rx="26"
				width="52"
				x="-26"
				y="-124"
			/>
			<ellipse cy="-2" fill="var(--xonotic-deck-dark)" rx="44" ry="10" />
			<ellipse cy="-4" fill="var(--xonotic-pad)" rx="32" ry="6" />
			<path
				d="M-16-34l16-10 16 10v8l-16-10-16 10zM-16-66l16-10 16 10v8l-16-10-16 10zM-16-98l16-10 16 10v8l-16-10-16 10z"
				fill="var(--xonotic-pad-light)"
			/>
		</g>
	);
}

/** A floating crystal over its plinth, the big pickup of the deck. */
export function Pickup({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-52" fill="var(--xonotic-crystal-halo)" r="34" />
			<path
				d="M-24 0l6-12h36l6 12zM-12-12v-12h24v12z"
				fill="var(--xonotic-deck-dark)"
			/>
			<path d="M-16-24h32v-5h-32z" fill="var(--xonotic-strip)" />
			<g className="game-drift">
				<path d="M0-82l16 28-16 28-16-28z" fill="var(--xonotic-crystal)" />
				<path d="M0-82l16 28H0z" fill="var(--xonotic-crystal-light)" />
			</g>
		</g>
	);
}
