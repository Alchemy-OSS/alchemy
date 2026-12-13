/**
 * Pieces of the Day of Defeat scene: beach obstacles, a landing craft and a
 * casemate. Colours are CSS variables (`--dod-*` in themes/dod.css).
 */

/** A steel hedgehog: three crossed beams standing on their ends. */
export function Hedgehog({
	size,
	stroke,
	x,
	y,
}: {
	size: number;
	stroke: string;
	x: number;
	y: number;
}) {
	return (
		<path
			d={`M${x - size} ${y}L${x + size * 0.8} ${y - size * 1.8}M${x + size} ${y}L${x - size * 0.8} ${y - size * 1.8}M${x - size * 0.15} ${y + size * 0.1}L${x + size * 0.15} ${y - size * 2}`}
			stroke={stroke}
			strokeLinecap="square"
			strokeWidth={Math.max(3, size / 3)}
		/>
	);
}

/** A log ramp driven into the sand, a mine on its tip. */
export function Stake({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<path
				d={`M${x} ${y}l22-30M${x + 12} ${y}l4-14`}
				stroke="var(--dod-stake)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<circle cx={x + 22} cy={y - 31} fill="var(--dod-steel-dark)" r="4" />
		</g>
	);
}

/** A landing craft side on, bow to the right unless flipped, troops aboard. */
export function Craft({
	flip,
	scale,
	x,
	y,
}: {
	flip: boolean;
	scale: number;
	x: number;
	y: number;
}) {
	const helmets = [34, 44, 54, 64, 74, 84];
	const turn = flip ? -scale : scale;
	return (
		<g transform={`translate(${x} ${y}) scale(${turn} ${scale})`}>
			<path
				d="M-8 2c-24 4-48 0-76 6M104 2c10 2 18 0 24 4"
				fill="none"
				stroke="var(--dod-foam)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<g fill="var(--dod-boat-dark)">
				{helmets.map((cx) => (
					<circle cx={cx} cy="-22" key={cx} r="4" />
				))}
			</g>
			<path d="M0 2V-22h100v24z" fill="var(--dod-boat)" />
			<path d="M100 2V-28l14 3v27z" fill="var(--dod-ramp)" />
			<path d="M4-22v-12h16v12z" fill="var(--dod-boat-dark)" />
			<rect fill="var(--dod-boat-dark)" height="4" width="100" y="-13" />
		</g>
	);
}

/** A concrete casemate set into the bluff, its gun laid along the beach. */
export function Casemate({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--dod-slit-halo)"
				height="30"
				rx="12"
				width="90"
				x="16"
				y="6"
			/>
			<path d="M0 36V10l14-12h100l14 12v26z" fill="var(--dod-concrete)" />
			<path d="M114-2l14 12v26h-14z" fill="var(--dod-concrete-dark)" />
			<path d="M0 10h128" stroke="var(--dod-concrete-dark)" strokeWidth="4" />
			<rect fill="var(--dod-slit)" height="11" width="62" x="28" y="16" />
			<path
				d="M40 22h-50"
				stroke="var(--dod-steel-dark)"
				strokeLinecap="round"
				strokeWidth="6"
			/>
		</g>
	);
}

/** A small round pillbox with one slit. */
export function Pillbox({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cx="24" cy="-8" fill="var(--dod-slit-halo)" r="22" />
			<path d="M0 0v-14a24 16 0 0 1 48 0v14z" fill="var(--dod-concrete)" />
			<rect fill="var(--dod-slit)" height="6" width="26" x="11" y="-14" />
		</g>
	);
}
