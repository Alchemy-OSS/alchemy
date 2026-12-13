/**
 * Props of the desert perimeter scene of the Half-Life: Opposing Force page:
 * a tiltrotor, a canvas-topped truck, a camouflage net, tents, a radio mast
 * and supply boxes. Colours are CSS variables (`--opfor-*` in themes/opfor.css).
 */

/** A tiltrotor in hover, nose to the left, its rotors turned up. */
export function Tiltrotor({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M-124 6q0-10 14-14l30-6h120l40 6 50-22h14l-8 30-40 12H-110q-14 0-14-6z"
				fill="var(--opfor-craft)"
			/>
			<path
				d="M-80-14h120l40 6-6 10H-84z"
				fill="var(--opfor-craft-light)"
			/>
			<path d="M-112-2l14-10h22v12z" fill="var(--opfor-glass)" />
			<path d="M-44 14h76l-8 10h-60z" fill="var(--opfor-craft-dark)" />
			<path d="M120-30h18l-4 24h-16z" fill="var(--opfor-craft-dark)" />
			<path d="M-34-10h72v7h-72z" fill="var(--opfor-craft-dark)" />
			<path d="M-10-44h22v36h-22z" fill="var(--opfor-craft)" />
			<path d="M4-44h8v36h-8z" fill="var(--opfor-craft-light)" />
			<g className="game-pulse">
				<ellipse cx="1" cy="-48" fill="var(--opfor-rotor)" rx="96" ry="7" />
				<path
					d="M-92-48h186"
					stroke="var(--opfor-rotor-blade)"
					strokeWidth="2"
				/>
			</g>
			<path d="M-6-52h14v6H-6z" fill="var(--opfor-craft-dark)" />
			<circle cx="134" cy="-30" fill="var(--opfor-beacon)" r="3" />
			<path
				d="M-60 24v8M10 24v8M-70 32h24M0 32h22"
				stroke="var(--opfor-craft-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A six-wheeled cargo truck with a canvas tilt. */
export function Truck({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 372)`}>
			<path d="M0-22v-38h22l16 18h6v20z" fill="var(--opfor-olive)" />
			<path d="M6-56h14l12 14H6z" fill="var(--opfor-glass)" />
			<path d="M50-24v-62q0-8 8-8h112q8 0 8 8v62z" fill="var(--opfor-canvas)" />
			<path
				d="M80-94v70M112-94v70M144-94v70"
				stroke="var(--opfor-canvas-dark)"
				strokeWidth="3"
			/>
			<path d="M0-24h182v8H0z" fill="var(--opfor-olive-dark)" />
			<circle cx="24" cy="-12" fill="var(--opfor-tyre)" r="13" />
			<circle cx="118" cy="-12" fill="var(--opfor-tyre)" r="13" />
			<circle cx="152" cy="-12" fill="var(--opfor-tyre)" r="13" />
			<path d="M-4-48h6v10h-6z" fill="var(--opfor-lamp)" />
		</g>
	);
}

/** A camouflage net slung over poles. */
export function CamoNet({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 372)`}>
			<path
				d="M20 0v-74M110 0v-92M200 0v-74"
				stroke="var(--opfor-wood)"
				strokeWidth="5"
			/>
			<path
				d="M-10 0l30-76q45-20 90-18 45-2 90 18l30 76-24-30-20 22-28-40-30 30-28-34-30 32-26-36z"
				fill="var(--opfor-net)"
			/>
			<path
				d="M30-70l10 8 12-6M80-86l14 10 10-8M140-80l8 10 14-4M170-64l10 10M40-40l12 6 8-10M120-50l14 8"
				fill="none"
				stroke="var(--opfor-net-light)"
				strokeLinecap="round"
				strokeWidth="6"
			/>
		</g>
	);
}

/** A ridge tent with its door open, lit from inside at night. */
export function Tent({ scale = 1, x }: { scale?: number; x: number }) {
	return (
		<g transform={`translate(${x} 374) scale(${scale})`}>
			<path d="M-80 0l14-52 66-18 66 18 14 52z" fill="var(--opfor-canvas)" />
			<path d="M0-70l66 18 14 52H0z" fill="var(--opfor-canvas-dark)" />
			<path d="M-34 0l10-46h28l10 46z" fill="var(--opfor-tent-glow)" />
			<path d="M-24-46l-14 46h-8l14-46z" fill="var(--opfor-canvas-dark)" />
			<path
				d="M-66-52l-30 52M66-52l30 52M0-70v-10"
				stroke="var(--opfor-wood-dark)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A tall lattice radio mast, held by guy wires, a light at its top. */
export function AntennaMast({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 372)`}>
			<path
				d="M0-200L-70 0M0-200L70 0M0-120l-46 120M0-120l46 120"
				stroke="var(--opfor-wire)"
				strokeWidth="1.2"
			/>
			<path
				d="M-7 0l5-210h4l5 210zM-6-40h12M-5-80h10M-4-120h8M-3-160h6"
				fill="none"
				stroke="var(--opfor-mast)"
				strokeWidth="3"
			/>
			<path
				d="M0-176h22M0-140h-24M22-184v16M-24-148v16"
				stroke="var(--opfor-mast-dark)"
				strokeWidth="3"
			/>
			<path d="M-14-6h28V0h-28z" fill="var(--opfor-olive-dark)" />
			<circle
				className="game-pulse"
				cx="0"
				cy="-214"
				fill="var(--opfor-beacon)"
				r="4"
			/>
		</g>
	);
}

/** A stencilled supply box. */
export function AmmoBox({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M0 0v-24h44V0z" fill="var(--opfor-olive)" />
			<path d="M0-24h44v5H0z" fill="var(--opfor-olive-light)" />
			<path d="M8-14h12v4H8zM24-14h12v4H24z" fill="var(--opfor-stencil)" />
			<path d="M-2-24h4v24h-4zM42-24h4v24h-4z" fill="var(--opfor-olive-dark)" />
		</g>
	);
}

/** A jerrycan. */
export function Jerrycan({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-26l6-6h14v32z" fill="var(--opfor-olive-dark)" />
			<path
				d="M4-20l12 12M16-20L4-8"
				stroke="var(--opfor-olive)"
				strokeWidth="2"
			/>
			<path d="M8-36h8v4H8z" fill="var(--opfor-olive-dark)" />
		</g>
	);
}
