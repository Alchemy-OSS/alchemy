/**
 * Pieces of the island air base of the Nuclear Option page: a fighter jet,
 * hardened shelters, the control tower, a radar dome, warships and the far
 * mushroom cloud. Colours are CSS variables (`--nuclear-option-*` in
 * themes/nuclear-option.css).
 */

/** A delta-wing fighter seen side on, nose to the right. */
export function Jet({
	burner,
	s,
	x,
	y,
}: {
	burner?: boolean;
	s: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${s})`}>
			{burner ? (
				<g className="game-pulse">
					<path d="M-62-2l-46 6 46 6z" fill="var(--nuclear-option-burner)" />
					<path
						d="M-62 1l-22 3 22 3z"
						fill="var(--nuclear-option-burner-core)"
					/>
				</g>
			) : null}
			<path
				d="M-62-6h18l12-22h14l4 18h40l26 6-26 8h-80l-8 6z"
				fill="var(--nuclear-option-jet)"
			/>
			<path d="M-40 4l40-4 6 6-54 6z" fill="var(--nuclear-option-jet-dark)" />
			<path d="M28-8l12 2-10 3z" fill="var(--nuclear-option-glass)" />
		</g>
	);
}

/** A hardened aircraft shelter: a low concrete arch with its doors. */
export function Shelter({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<path
				d={`M${x} ${y}q0-46 60-46t60 46z`}
				fill="var(--nuclear-option-shelter)"
			/>
			<path
				d={`M${x + 24} ${y}q0-26 36-26t36 26z`}
				fill="var(--nuclear-option-shelter-dark)"
			/>
			<path
				d={`M${x + 58} ${y}v-26h4v26z`}
				fill="var(--nuclear-option-shelter)"
			/>
		</g>
	);
}

/** The control tower with its glazed cab and a beacon. */
export function Tower({ base, x }: { base: number; x: number }) {
	return (
		<g>
			<path
				d={`M${x - 14} ${base}V${base - 96}h28V${base}z`}
				fill="var(--nuclear-option-tower)"
			/>
			<path
				d={`M${x + 4} ${base}V${base - 96}h10V${base}z`}
				fill="var(--nuclear-option-tower-dark)"
			/>
			<path
				d={`M${x - 30} ${base - 96}l6-26h48l6 26z`}
				fill="var(--nuclear-option-glass)"
			/>
			<path
				d={`M${x - 34} ${base - 126}h68v-8h-68zM${x - 2} ${base - 134}v-16h4v16z`}
				fill="var(--nuclear-option-tower-dark)"
			/>
			<circle
				cx={x}
				cy={base - 152}
				fill="var(--nuclear-option-beacon)"
				r="4"
			/>
			<path
				d={`M${x - 40} ${base}h80v-14h-80z`}
				fill="var(--nuclear-option-tower)"
			/>
		</g>
	);
}

/** A radar dome on a lattice mast. */
export function Radar({ base, x }: { base: number; x: number }) {
	return (
		<g>
			<path
				d={`M${x - 16} ${base}l12-56h8l12 56M${x - 12} ${base - 18}h24M${x - 8} ${base - 38}h16M${x - 16} ${base}l28-38M${x + 16} ${base}l-28-38`}
				fill="none"
				stroke="var(--nuclear-option-tower-dark)"
				strokeWidth="4"
			/>
			<circle cx={x} cy={base - 74} fill="var(--nuclear-option-dome)" r="22" />
			<path
				d={`M${x} ${base - 96}a22 22 0 0 1 0 44z`}
				fill="var(--nuclear-option-dome-shade)"
			/>
		</g>
	);
}

/** A destroyer at sea, side on, with its wake. */
export function Destroyer({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-40 4h-50M-30 8h-70"
				stroke="var(--nuclear-option-wake)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<path d="M0 0h170l-14 12H10z" fill="var(--nuclear-option-ship)" />
			<path
				d="M50 0v-16h30v-12h20v12h16v16zM88-28v-22h4v22zM130 0v-8h18v8zM20 0v-6h14l16-4v4z"
				fill="var(--nuclear-option-ship)"
			/>
			<circle cx="90" cy="-38" fill="var(--nuclear-option-ship-light)" r="4" />
		</g>
	);
}

/** An aircraft carrier, its flat deck and island. */
export function Carrier({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M-20 6h-60M-10 10h-90"
				stroke="var(--nuclear-option-wake)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<path
				d="M0-6h260l-10 6-16 14H24L4 0z"
				fill="var(--nuclear-option-ship)"
			/>
			<path
				d="M170-6v-22h26v22zM180-28v-18h4v18zM60-10h28v4H60zM110-10h20v4h-20z"
				fill="var(--nuclear-option-ship)"
			/>
			<path d="M174-24h18v5h-18z" fill="var(--nuclear-option-ship-light)" />
		</g>
	);
}

/** A far mushroom cloud standing on the horizon, its shock ring spreading. */
export function Mushroom({ base, x }: { base: number; x: number }) {
	return (
		<g>
			<ellipse
				cx={x}
				cy={base}
				fill="var(--nuclear-option-blast-glow)"
				rx="120"
				ry="12"
			/>
			<path
				d={`M${x - 10} ${base}q4-50 2-98h16q-2 48 2 98z`}
				fill="var(--nuclear-option-blast)"
			/>
			<path
				d={`M${x - 52} ${base - 96}q-6-30 20-40 10-22 32-14 22-8 32 14 26 10 20 40q-20 10-52 6-32 4-52-6z`}
				fill="var(--nuclear-option-blast)"
			/>
			<path
				d={`M${x - 26} ${base - 66}h52`}
				stroke="var(--nuclear-option-blast)"
				strokeLinecap="round"
				strokeWidth="10"
			/>
			<ellipse
				cx={x}
				cy={base - 92}
				fill="none"
				rx="70"
				ry="9"
				stroke="var(--nuclear-option-blast-ring)"
				strokeWidth="4"
			/>
		</g>
	);
}
