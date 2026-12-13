/**
 * Pieces of the cel-shaded sky arena of the Warfork page: chamfered metal
 * platforms with thrusters, jump pads, a powerup core and outlined clouds.
 * Everything carries a heavy ink outline. Colours are CSS variables (`--wf-*`
 * in themes/warfork.css).
 */

const INK = {
	stroke: "var(--wf-ink)",
	strokeLinejoin: "round" as const,
	strokeWidth: 5,
};

/** A puffy outlined cloud with a flat shaded base. */
export function Cloud({ s, x, y }: { s: number; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${s})`}>
			<path
				d="M0 0q0-26 30-26 8-24 38-20 18-20 44-4 30-6 34 22 26 4 22 28z"
				fill="var(--wf-cloud)"
				stroke="var(--wf-cloud-line)"
				strokeLinejoin="round"
				strokeWidth={4 / s}
			/>
			<path d="M6-6h156v6H6z" fill="var(--wf-cloud-shade)" />
		</g>
	);
}

/** A floating platform: chamfered deck, orange side panels, a thruster below. */
export function Platform({
	depth,
	w,
	x,
	y,
}: {
	depth: number;
	w: number;
	x: number;
	y: number;
}) {
	const side = y + 18;
	const panels = Array.from(
		{ length: Math.floor((w - 40) / 70) },
		(_, index) => `M${x + 28 + index * 70} ${side + 6}h44v${depth - 12}h-44z`
	).join("");
	const mid = x + w / 2;
	return (
		<g>
			<ellipse
				className="game-pulse"
				cx={mid}
				cy={side + depth + 44}
				fill="var(--wf-thrust-halo)"
				rx={w * 0.18}
				ry="40"
			/>
			<path
				d={`M${mid - w * 0.22} ${side + depth}h${w * 0.44}l-${w * 0.08} 30h-${w * 0.28}z`}
				fill="var(--wf-under)"
				{...INK}
			/>
			<path
				d={`M${mid - w * 0.1} ${side + depth + 30}h${w * 0.2}l-10 18h-${w * 0.2 - 20}z`}
				fill="var(--wf-thrust)"
				{...INK}
				strokeWidth={4}
			/>
			<path
				d={`M${x + 12} ${side}h${w - 24}v${depth - 10}l-10 10H${x + 22}l-10-10z`}
				fill="var(--wf-plate-dark)"
				{...INK}
			/>
			<path d={panels} fill="var(--wf-panel)" />
			<path
				d={`M${x} ${side}l14-18h${w - 28}l14 18z`}
				fill="var(--wf-plate)"
				{...INK}
			/>
			<path
				d={`M${x + 22} ${y + 6}h${w * 0.4}`}
				stroke="var(--wf-plate-light)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
		</g>
	);
}

/** A jump pad: a lit ring set in a base, with a boost arrow above it. */
export function JumpPad({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-40 0l8-12h64l8 12z" fill="var(--wf-plate-dark)" {...INK} />
			<ellipse
				cy="-13"
				fill="var(--wf-pad)"
				rx="30"
				ry="7"
				{...INK}
				strokeWidth={4}
			/>
			<ellipse cy="-13" fill="var(--wf-pad-core)" rx="14" ry="3" />
			<path
				className="game-pulse"
				d="M-16-36l16-18 16 18h-9v14h-14v-14z"
				fill="var(--wf-pad)"
				{...INK}
				strokeWidth={4}
			/>
		</g>
	);
}

/** A powerup: a glowing core spinning inside two rings over a short plinth. */
export function Core({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-92" fill="var(--wf-cyan-halo)" r="58" />
			<path d="M-26 0l6-26h40l6 26z" fill="var(--wf-plate)" {...INK} />
			<path
				d="M-14-26v-14h28v14z"
				fill="var(--wf-panel)"
				{...INK}
				strokeWidth={4}
			/>
			<g className="game-drift">
				<ellipse
					cy="-92"
					fill="none"
					rx="44"
					ry="14"
					stroke="var(--wf-ink)"
					strokeWidth="9"
					transform="rotate(-20 0 -92)"
				/>
				<ellipse
					cy="-92"
					fill="none"
					rx="44"
					ry="14"
					stroke="var(--wf-panel)"
					strokeWidth="4"
					transform="rotate(-20 0 -92)"
				/>
				<path d="M0-128l24 36-24 36-24-36z" fill="var(--wf-cyan)" {...INK} />
				<path d="M0-128l24 36H0z" fill="var(--wf-cyan-light)" />
			</g>
		</g>
	);
}

/** A chunky outlined supply crate. */
export function Crate({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-40h48V0z" fill="var(--wf-crate)" {...INK} />
			<path d="M6-34h36v28H6z" fill="var(--wf-crate-dark)" />
			<path
				d="M6-34l36 28M42-34L6-6"
				stroke="var(--wf-crate)"
				strokeWidth="5"
			/>
		</g>
	);
}
