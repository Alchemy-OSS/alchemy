/**
 * Pieces of the Avorion scene: a ship built from blocks, a drifting asteroid
 * and a block station. All drawn as flat shapes over CSS variables
 * (`--av-*` in themes/avorion.css).
 */

/**
 * A mining ship facing left, built from boxy hull blocks, with its engines
 * glowing at the stern. Centred on (x, y), about 520 units long.
 */
export function Ship({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			{/* Fins and keel blocks behind the hull. */}
			<path
				d="M-10 -92h150v30H-10zM20 48h120v28H20zM-150 30h300v22h-300z"
				fill="var(--av-hull-dark)"
			/>
			{/* Main hull, nose wedge and the bridge block. */}
			<path
				d="M-200 -30h400v60h-400zM-200 -30l-70 22v24l70 14z"
				fill="var(--av-hull)"
			/>
			<path
				d="M-130 -56h70v26h-70zM-60 -66h180v36H-60z"
				fill="var(--av-hull-light)"
			/>
			<path
				d="M-270 -8l70-22h400v14h-400l-70 18z"
				fill="var(--av-hull-light)"
			/>
			{/* Block seams. */}
			<path
				d="M-140 -30v60M-60 -30v60M40 -30v60M120 -30v60M30 -66v36"
				stroke="var(--av-hull-seam)"
				strokeWidth="4"
			/>
			{/* Bridge windows and running lights. */}
			<path
				d="M-122 -48h16v8h-16zM-98 -48h16v8h-16zM-40 -54h12v8h-12zM-20 -54h12v8h-12zM0 -54h12v8H0zM-250 0h10v6h-10z"
				fill="var(--av-window)"
			/>
			{/* The mining turret under the bow. */}
			<path
				d="M-110 30h44v16h-44zM-96 46h16v14h-16z"
				fill="var(--av-hull-light)"
			/>
			{/* Engines at the stern and their glow. */}
			<path
				d="M200 -44h56v34h-56zM200 10h56v34h-56z"
				fill="var(--av-hull-dark)"
			/>
			<g className="game-pulse">
				<path
					d="M256 -50h60l30 23-30 23h-60zM256 4h60l30 23-30 23h-60z"
					fill="var(--av-engine-halo)"
				/>
				<path
					d="M256 -38h14v22h-14zM256 16h14v22h-14z"
					fill="var(--av-engine)"
				/>
			</g>
		</g>
	);
}

/**
 * An asteroid: a lumpy, faceted rock of radius about r, with a crater. Front
 * rocks take the darker foreground tones.
 */
export function Asteroid({
	front = false,
	ore = false,
	r,
	x,
	y,
}: {
	front?: boolean;
	ore?: boolean;
	r: number;
	x: number;
	y: number;
}) {
	const s = r / 100;
	const tone = front ? "front" : "rock";
	return (
		<g transform={`translate(${x} ${y}) scale(${s})`}>
			<path
				d="M-96 -18L-62 -78L4 -100L70 -72L100 -8L84 58L22 98L-50 88L-94 40z"
				fill={`var(--av-${tone})`}
			/>
			<path
				d="M-62 -78L4 -100L70 -72L30 -40L-30 -46z"
				fill={`var(--av-${tone}-light)`}
			/>
			<path d="M100 -8L84 58L22 98L34 40z" fill={`var(--av-${tone}-dark)`} />
			<ellipse
				cx="-30"
				cy="22"
				fill={`var(--av-${tone}-dark)`}
				rx="24"
				ry="16"
			/>
			{ore ? (
				<path
					d="M30 -10l14 -18 12 16 -12 18zM-60 -20l10 -12 10 12 -10 12z"
					fill="var(--av-ore)"
				/>
			) : null}
		</g>
	);
}

/** A distant block station with a pair of solar wings, standing on (x, y). */
export function Station({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-130 -70h80v30h-80zM50 -70h80v30H50z"
				fill="var(--av-station-panel)"
			/>
			<path d="M-50 -60h100v10H-50z" fill="var(--av-station-dark)" />
			<path
				d="M-30 -120h60v110h-60zM-50 -40h100v30H-50zM-12 -146h24v26h-24z"
				fill="var(--av-station)"
			/>
			<path
				d="M-30 -96h60M-30 -72h60M-90 -70v30M90 -70v30"
				stroke="var(--av-station-dark)"
				strokeWidth="4"
			/>
			<path
				d="M-6 -140h12v8h-12zM-18 -30h10v8h-10zM8 -30h10v8H8z"
				fill="var(--av-window)"
			/>
		</g>
	);
}
