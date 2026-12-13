/**
 * Props of the lab yard scene of the Sven Co-op page: supply crates, a
 * scaffold tower with its ladder, and a freight lift in a lattice shaft.
 * Colours are CSS variables (`--svencoop-*` in themes/svencoop.css).
 */

export function Crate({ size, x, y }: { size: number; x: number; y: number }) {
	const inner = size - 6;
	const far = size - 3;
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill="var(--svencoop-crate)" height={size} width={size} />
			<path
				d={`M3 3h${inner}v${inner}H3zM3 3L${far} ${far}M${far} 3L3 ${far}`}
				fill="none"
				stroke="var(--svencoop-crate-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

const RUNGS = Array.from(
	{ length: 11 },
	(_, index) => `M30 ${-8 - index * 12}h20`
).join("");

/** A scaffold tower standing on the yard, with a ladder up its front. */
export function Scaffold({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 352)`}>
			<path
				d="M0 0V-138M80 0V-138M0-10L80-62M0-62L80-10M0-72L80-124M0-124L80-72"
				stroke="var(--svencoop-scaffold)"
				strokeWidth="3"
			/>
			<path d="M-10-138h100v8H-10z" fill="var(--svencoop-scaffold)" />
			<path
				d="M-10-138v-14h100v14M40-138v-14"
				fill="none"
				stroke="var(--svencoop-scaffold)"
				strokeWidth="2"
			/>
			<path
				d={`M30 0V-138M50 0V-138${RUNGS}`}
				stroke="var(--svencoop-ladder)"
				strokeWidth="3"
			/>
		</g>
	);
}

const LATTICE = `M0 0${Array.from(
	{ length: 10 },
	(_, index) => `L${index % 2 === 0 ? 70 : 0} ${-(index + 1) * 20}`
).join("")}`;

/** A freight lift: a lattice shaft, a pulley, and the cage halfway up. */
export function Lift({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 352)`}>
			<path
				d={`M0 0V-200M70 0V-200${LATTICE}`}
				fill="none"
				stroke="var(--svencoop-lift)"
				strokeWidth="3"
			/>
			<path d="M-8-208h86v10h-86z" fill="var(--svencoop-lift)" />
			<circle cx="35" cy="-214" fill="var(--svencoop-lift-dark)" r="8" />
			<path
				d="M35-206v94"
				stroke="var(--svencoop-cable)"
				strokeWidth="2"
			/>
			<path d="M4-112h62v48H4z" fill="var(--svencoop-lift-car)" />
			<path
				d="M14-106v36M26-106v36M44-106v36M56-106v36"
				stroke="var(--svencoop-lift-dark)"
				strokeWidth="2"
			/>
			<path d="M2-112h66v6H2zM2-64h66v6H2z" fill="var(--svencoop-stripe)" />
		</g>
	);
}
