/**
 * Pieces of the station hangar of the Natural Selection 2 page: the blast
 * door, the clean marine side (power node, sentry, crates) and the alien
 * growth on the other side (cysts and tendrils). Colours are CSS variables
 * (`--ns-*` in themes/ns2.css).
 */

/** The heavy blast door in its hazard-striped frame, its halves just parted. */
export function BlastDoor({ x }: { x: number }) {
	const stripes = Array.from(
		{ length: 9 },
		(_, index) => `M${x + 10 + index * 28} 160l14-14h14l-14 14z`
	).join("");
	return (
		<g>
			<path d={`M${x} 344V140h260v204z`} fill="var(--ns-door-frame)" />
			<path d={`M${x} 160V140h260v20z`} fill="var(--ns-hazard)" />
			<path d={stripes} fill="var(--ns-hazard-dark)" />
			<path d={`M${x + 24} 344V176h212v168z`} fill="var(--ns-door-glow)" />
			<path
				d={`M${x + 24} 344V176h100v60l-14 14 14 14v100zM${x + 236} 344V176h-100v74l14 14-14 14v66z`}
				fill="var(--ns-door)"
			/>
			<path
				d={`M${x + 40} 200h64v20h-64zM${x + 156} 200h64v20h-64zM${x + 40} 300h64v8h-64zM${x + 156} 300h64v8h-64z`}
				fill="var(--ns-door-dark)"
			/>
			<path d={`M${x + 24} 176h212v6H${x + 24}z`} fill="var(--ns-door-light)" />
			<circle cx={x + 34} cy="128" fill="var(--ns-cyan-halo)" r="16" />
			<circle cx={x + 34} cy="128" fill="var(--ns-cyan)" r="6" />
			<circle cx={x + 226} cy="128" fill="var(--ns-cyst-halo)" r="16" />
			<circle cx={x + 226} cy="128" fill="var(--ns-cyst)" r="6" />
		</g>
	);
}

/** A power node: a squat box with a lit core, cabled to the wall. */
export function PowerNode({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-40" fill="var(--ns-cyan-halo)" r="40" />
			<path d="M-30 0v-56l10-10h40l10 10V0z" fill="var(--ns-wall-light)" />
			<path d="M10 0v-66l10 10V0z" fill="var(--ns-wall-dark)" />
			<path d="M-16-14v-38h26v38z" fill="var(--ns-cyan)" />
			<path d="M-10-22v-22h14v22z" fill="var(--ns-cyan-light)" />
			<path
				d="M20-60q30-20 30-80"
				fill="none"
				stroke="var(--ns-pipe)"
				strokeWidth="6"
			/>
		</g>
	);
}

/** A sentry gun on a tripod. */
export function Sentry({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M0-22L-18 0M0-22L18 0M0-22v22"
				stroke="var(--ns-rail)"
				strokeWidth="5"
			/>
			<path d="M-16-40h32v18h-32z" fill="var(--ns-wall-light)" />
			<path d="M16-36h30v8H16z" fill="var(--ns-rail)" />
			<path d="M-10-34h8v6h-8z" fill="var(--ns-cyan)" />
		</g>
	);
}

/** A stack of supply crates with lit panels. */
export function Crates({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M0 0v-40h56V0zM62 0v-32h44V0zM12-40v-32h44v32z"
				fill="var(--ns-crate)"
			/>
			<path
				d="M44 0v-40h12V0zM96 0v-32h10V0zM46-40v-32h10v32z"
				fill="var(--ns-crate-dark)"
			/>
			<path
				d="M8-24h28v4H8zM70-18h18v4H70zM18-60h20v4H18z"
				fill="var(--ns-cyan)"
			/>
		</g>
	);
}

/** A glowing cyst on a short stalk of growth. */
export function Cyst({ r, x, y }: { r: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy={-r} fill="var(--ns-cyst-halo)" r={r * 2.2} />
			<path
				d={`M${-r} 0q${r * 0.2}-${r} ${r}-${r * 1.2}q${r * 0.8} ${r * 0.2} ${r} ${r * 1.2}z`}
				fill="var(--ns-creep-dark)"
			/>
			<circle cy={-r} fill="var(--ns-cyst)" r={r} />
			<circle
				cx={-r * 0.3}
				cy={-r * 1.3}
				fill="var(--ns-cyst-light)"
				r={r * 0.35}
			/>
		</g>
	);
}
