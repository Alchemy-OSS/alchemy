/**
 * Pieces of the Condition Zero scene: a cargo plane, a control tower and a
 * windsock. Colours are CSS variables (`--czero-*` in themes/czero.css).
 */

/** A cargo plane parked on its wheels, nose to the left, high tail. */
export function Plane({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M376-60l40-96h26l-8 86zM396-156h70l-8 10h-64z"
				fill="var(--czero-plane-dark)"
			/>
			<path
				d="M14-20c-18 0-18-38 6-40h340l64-10v22l-48 28z"
				fill="var(--czero-plane)"
			/>
			<rect fill="var(--czero-stripe)" height="5" width="350" x="16" y="-44" />
			<path d="M22-52h22l4 8H18z" fill="var(--czero-glass)" />
			<path
				d="M44-20V-8M262-20V-8M292-20V-8"
				stroke="var(--czero-plane-dark)"
				strokeWidth="5"
			/>
			<path d="M140-64h150l-12 9H152z" fill="var(--czero-plane-dark)" />
			<path
				d="M168-56h44a7 7 0 0 1 0 14h-44zM226-56h44a7 7 0 0 1 0 14h-44z"
				fill="var(--czero-engine)"
			/>
			<circle cx="44" cy="-8" fill="var(--czero-tyre)" r="8" />
			<circle cx="262" cy="-8" fill="var(--czero-tyre)" r="9" />
			<circle cx="292" cy="-8" fill="var(--czero-tyre)" r="9" />
		</g>
	);
}

/** A control tower: a shaft, a glass cab and an aerial with a light. */
export function Tower({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 0)`}>
			<rect fill="var(--czero-tower)" height="108" width="34" x="-17" y="236" />
			<path
				d="M-48 236l8-30h80l8 30z"
				fill="var(--czero-glass-halo)"
				stroke="var(--czero-glass-halo)"
				strokeWidth="14"
			/>
			<path d="M-41 236l8-30h66l8 30z" fill="var(--czero-glass)" />
			<path
				d="M-16 206l-4 30M16 206l4 30"
				stroke="var(--czero-tower)"
				strokeWidth="3"
			/>
			<rect fill="var(--czero-roof)" height="8" width="90" x="-45" y="198" />
			<path d="M0 198v-18" stroke="var(--czero-tower)" strokeWidth="3" />
			<circle cx="0" cy="180" fill="var(--czero-beacon)" r="3.5" />
			<rect fill="var(--czero-roof)" height="8" width="62" x="-31" y="244" />
		</g>
	);
}

/** A windsock on its pole, blown out to the right. */
export function Windsock({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-84" stroke="var(--czero-pole)" strokeWidth="4" />
			<path d="M2-86l48 4v10l-48 4z" fill="var(--czero-sock)" />
			<path
				d="M14-85v14M38-83v10"
				stroke="var(--czero-sock-band)"
				strokeWidth="9"
			/>
		</g>
	);
}
