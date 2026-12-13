/**
 * Pieces of the Counter-Strike 1.6 scene: a chain fence, a roof vent, a box
 * van, a crate and an oil drum. Colours are CSS variables (`--cs16-*` in
 * themes/cs16.css).
 */

/** Chain-link between posts, with a strand of barbed wire along the top. */
export function Fence({
	foot,
	from,
	to,
	top,
}: {
	foot: number;
	from: number;
	to: number;
	top: number;
}) {
	const span = to - from;
	const height = foot - top;
	const links = Array.from({ length: Math.floor(span / 14) }, (_, index) => {
		const x = from + index * 14;
		const run = height / 3;
		return `M${x} ${top}l${run} ${height}M${x + run} ${top}l${-run} ${height}`;
	}).join("");
	const posts = Array.from(
		{ length: Math.floor(span / 100) + 1 },
		(_, index) => from + index * 100,
	);
	const barbs = posts.map((x) => `M${x} ${top - 10}l14-10`).join("");
	return (
		<g>
			<path d={links} stroke="var(--cs16-mesh)" strokeWidth="1.5" />
			<path
				d={`M${from} ${top}h${span}M${from} ${top - 14}h${span}${barbs}`}
				stroke="var(--cs16-wire)"
				strokeWidth="2"
			/>
			<g fill="var(--cs16-fence)">
				{posts.map((x) => (
					<rect height={height + 24} key={x} width="6" x={x - 3} y={top - 22} />
				))}
			</g>
		</g>
	);
}

/** A turbine vent standing on a roof slope at its foot. */
export function Vent({ x, y }: { x: number; y: number }) {
	return (
		<g fill="var(--cs16-vent)">
			<path d={`M${x - 7} ${y + 4}v-18h14v18z`} />
			<path d={`M${x - 11} ${y - 14}a11 9 0 0 1 22 0z`} />
		</g>
	);
}

/** A box van, parked facing left. */
export function Van({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M40-8v-56h132v56z" fill="var(--cs16-van)" />
			<path d="M0-8v-26l10-14h32v40z" fill="var(--cs16-van-dark)" />
			<path d="M8-34l7-10h20v10z" fill="var(--cs16-glass)" />
			<path
				d="M40-30h132M118-64v56"
				stroke="var(--cs16-van-dark)"
				strokeWidth="3"
			/>
			<circle cx="24" cy="-8" fill="var(--cs16-tyre)" r="13" />
			<circle cx="144" cy="-8" fill="var(--cs16-tyre)" r="13" />
			<circle cx="24" cy="-8" fill="var(--cs16-van)" r="4" />
			<circle cx="144" cy="-8" fill="var(--cs16-van)" r="4" />
		</g>
	);
}

/** A wooden crate with a braced face. */
export function Crate({ size, x, y }: { size: number; x: number; y: number }) {
	return (
		<g>
			<rect fill="var(--cs16-crate)" height={size} width={size} x={x} y={y} />
			<path
				d={`M${x + 4} ${y + 4}h${size - 8}v${size - 8}h${8 - size}zM${x + 4} ${y + size - 4}L${x + size - 4} ${y + 4}`}
				fill="none"
				stroke="var(--cs16-crate-dark)"
				strokeWidth="4"
			/>
		</g>
	);
}

/** An oil drum with two hoops. */
export function Drum({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<rect
				fill="var(--cs16-drum)"
				height="38"
				rx="3"
				width="26"
				x={x}
				y={y - 38}
			/>
			<path
				d={`M${x} ${y - 26}h26M${x} ${y - 12}h26`}
				stroke="var(--cs16-drum-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}
