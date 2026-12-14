/**
 * Pieces of the street under the turnpike on the Urban Terror page: towers
 * with windows, the highway pillars and sign gantry, a fire escape, a gas
 * station canopy, a parked sedan and concrete barriers. Colours are CSS
 * variables (`--urbanterror-*` in themes/urbanterror.css).
 */

/** Lit windows of a block, as one path: a grid with some left dark. */
export function windows(x: number, y: number, cols: number, rows: number) {
	return Array.from({ length: cols * rows }, (_, index) => index)
		.filter((index) => (index * 7 + x) % 3 !== 0)
		.map((index) => {
			const wx = x + (index % cols) * 18;
			const wy = y + Math.floor(index / cols) * 22;
			return `M${wx} ${wy}h8v10h-8z`;
		})
		.join("");
}

/** A hammerhead pillar of the elevated road, from deck to street. */
export function Pillar({ x }: { x: number }) {
	return (
		<g>
			<path
				d={`M${x - 70} 226h140l-40 24h-60z`}
				fill="var(--urbanterror-concrete-dark)"
			/>
			<path
				d={`M${x - 22} 250h44v132h-44z`}
				fill="var(--urbanterror-concrete)"
			/>
			<path
				d={`M${x + 8} 250h14v132h-14z`}
				fill="var(--urbanterror-concrete-dark)"
			/>
			<path
				d={`M${x - 16} 300h22l-6 12 8 10h-24z`}
				fill="var(--urbanterror-tag)"
			/>
		</g>
	);
}

/** An overhead sign gantry with two blank route signs and arrows. */
export function Gantry({ x }: { x: number }) {
	return (
		<g>
			<path
				d={`M${x} 188v-70h8v70zM${x + 196} 188v-70h8v70zM${x} 118h204v8H${x}z`}
				fill="var(--urbanterror-steel)"
			/>
			<path
				d={`M${x + 14} 126h80v46h-80zM${x + 110} 126h80v46h-80z`}
				fill="var(--urbanterror-sign)"
				stroke="var(--urbanterror-sign-edge)"
				strokeWidth="3"
			/>
			<path
				d={`M${x + 30} 140h30v-6l14 12-14 12v-6h-30zM${x + 150} 164v-18h-6l12-12 12 12h-6v18z`}
				fill="var(--urbanterror-sign-edge)"
			/>
		</g>
	);
}

/** A brick walk-up with a zigzag fire escape and a shop below. */
export function WalkUp({ w, x }: { w: number; x: number }) {
	const flights = [0, 1, 2]
		.map(
			(row) =>
				`M${x + 40} ${270 + row * 34}h${w - 80}M${x + 44} ${304 + row * 34}l${w - 88} -34`
		)
		.join("");
	return (
		<g>
			<path d={`M${x} 382V240h${w}v142z`} fill="var(--urbanterror-brick)" />
			<path
				d={`M${x - 6} 240h${w + 12}v10h${-w - 12}z`}
				fill="var(--urbanterror-brick-dark)"
			/>
			<path
				d={windows(x + 24, 258, Math.floor((w - 40) / 18), 3)}
				fill="var(--urbanterror-window)"
			/>
			<path
				d={flights}
				fill="none"
				stroke="var(--urbanterror-steel)"
				strokeWidth="4"
			/>
			<path
				d={`M${x + 10} 382v-40h${w - 20}v40z`}
				fill="var(--urbanterror-shutter)"
			/>
			<path
				d={`M${x + 10} 350h${w - 20}M${x + 10} 360h${w - 20}M${x + 10} 370h${w - 20}`}
				stroke="var(--urbanterror-brick-dark)"
				strokeWidth="3"
			/>
			<path
				d={`M${x + 30} 358q20-16 44-4t40 8l-6 14h-74z`}
				fill="var(--urbanterror-tag)"
			/>
		</g>
	);
}

/** The canopy of a gas station with its pumps and lights. */
export function Canopy({ x }: { x: number }) {
	return (
		<g>
			<path d={`M${x} 284h260v22H${x}z`} fill="var(--urbanterror-canopy)" />
			<path d={`M${x} 306h260v6H${x}z`} fill="var(--urbanterror-lamp)" />
			<path
				d={`M${x + 40} 312h12v70h-12zM${x + 208} 312h12v70h-12z`}
				fill="var(--urbanterror-steel)"
			/>
			<path
				d={`M${x + 80} 382v-44h28v44zM${x + 150} 382v-44h28v44z`}
				fill="var(--urbanterror-pump)"
			/>
			<path
				d={`M${x + 86} 346h16v10h-16zM${x + 156} 346h16v10h-16z`}
				fill="var(--urbanterror-window)"
			/>
			<path d={`M${x} 312h260v70H${x}z`} fill="var(--urbanterror-lamp-glow)" />
		</g>
	);
}

/** A parked sedan, side on. */
export function Sedan({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M0-10v-20l22-4 26-22h64l28 22 26 6v18z"
				fill="var(--urbanterror-car)"
			/>
			<path
				d="M54-36l18-14h22v14zM100-36v-14h12l18 14z"
				fill="var(--urbanterror-window)"
			/>
			<path d="M156-28h10v6h-10z" fill="var(--urbanterror-lamp)" />
			<circle cx="34" cy="-8" fill="var(--urbanterror-asphalt-dark)" r="12" />
			<circle cx="132" cy="-8" fill="var(--urbanterror-asphalt-dark)" r="12" />
			<circle cx="34" cy="-8" fill="var(--urbanterror-steel)" r="5" />
			<circle cx="132" cy="-8" fill="var(--urbanterror-steel)" r="5" />
		</g>
	);
}

/** A traffic light on a pole, its red lamp blinking. */
export function TrafficLight({ x }: { x: number }) {
	return (
		<g>
			<path
				d={`M${x} 382V250h8v132zM${x} 250h60v6h-60z`}
				fill="var(--urbanterror-steel)"
			/>
			<path
				d={`M${x + 48} 256h22v58h-22z`}
				fill="var(--urbanterror-asphalt-dark)"
			/>
			<circle
				className="game-pulse"
				cx={x + 59}
				cy="268"
				fill="var(--urbanterror-red)"
				r="6"
			/>
			<circle cx={x + 59} cy="285" fill="var(--urbanterror-amber)" r="6" />
			<circle cx={x + 59} cy="302" fill="var(--urbanterror-green)" r="6" />
		</g>
	);
}
