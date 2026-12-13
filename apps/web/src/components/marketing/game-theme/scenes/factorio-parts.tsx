/**
 * Pieces of the Factorio scene (scenes/factorio.tsx): stone furnaces,
 * grabber arms, assembling machines, lattice poles, the train, spawner nests
 * of the natives, dead trees and gun turrets. Colours are `--fct-*` variables.
 */

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
export function stars(count: number, seed: number, top: number, end: number) {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	const next = () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (end - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

/** A toothed wheel around the origin, as one path. */
function gear(outer: number, inner: number, teeth: number) {
	const radii = [inner, outer, outer, inner];
	const points = Array.from({ length: teeth * 4 }, (_, index) => {
		const angle = (index / (teeth * 4)) * Math.PI * 2;
		const r = radii[index % 4] ?? inner;
		const x = Math.round(Math.cos(angle) * r * 10) / 10;
		const y = Math.round(Math.sin(angle) * r * 10) / 10;
		return `${x} ${y}`;
	});
	return `M${points.join("L")}z`;
}

const GEAR = gear(17, 12, 8);

interface At {
	x: number;
	y: number;
}

/** A squat furnace of stacked stones, fire in its arched mouth. */
export function Furnace({ x, y }: At) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-28 0v-38l6-10h44l6 10V0z" fill="var(--fct-stone)" />
			<path d="M10-48h12l6 10V0H10z" fill="var(--fct-stone-dark)" />
			<path
				d="M-28-36h56M-28-24h56M-28-12h56M-12-48v12M8-36v12M-18-24v12M2-24v12M18-12v12M-22-12v12"
				stroke="var(--fct-stone-dark)"
				strokeWidth="1.5"
			/>
			<path d="M-18-48h40l-4-6h-32z" fill="var(--fct-stone-dark)" />
			<ellipse cx="-4" cy="-8" fill="var(--fct-fire-halo)" rx="22" ry="10" />
			<path d="M-16 0v-14a12 9 0 0 1 24 0V0z" fill="var(--fct-hollow)" />
			<path d="M-12 0v-11a8 6 0 0 1 16 0V0z" fill="var(--fct-fire)" />
			<path d="M-8 0v-5h8v5z" fill="var(--fct-fire-core)" />
		</g>
	);
}

/** A grabber arm on its base, lifting from the belt to the machine behind. */
export function Inserter({ flip, x, y }: At & { flip?: boolean }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}>
			<path d="M-10 0l2-6h16l2 6z" fill="var(--fct-inserter-dark)" />
			<rect fill="var(--fct-inserter)" height="6" width="10" x="-5" y="-12" />
			<path
				d="M0-10l-8-20 18-8"
				fill="none"
				stroke="var(--fct-inserter)"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeWidth="4"
			/>
			<circle cx="-8" cy="-30" fill="var(--fct-inserter-dark)" r="3" />
			<path
				d="M10-38l6-2M10-38l5 4"
				stroke="var(--fct-ink)"
				strokeLinecap="round"
				strokeWidth="2"
			/>
		</g>
	);
}

/** An assembling machine: a framed steel cube with a gear behind glass. */
export function Assembler({ x, y }: At) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill="var(--fct-machine)" height="78" width="80" x="-40" y="-78" />
			<rect
				fill="var(--fct-machine-dark)"
				height="78"
				width="16"
				x="24"
				y="-78"
			/>
			<path
				d="M-40-78h80v7h-80zM-40-7h80V0h-80zM-40-78h7v78h-7z"
				fill="var(--fct-machine-dark)"
			/>
			<path
				d="M-30-68h4v4h-4zM18-68h4v4h-4zM-30-15h4v4h-4zM18-15h4v4h-4z"
				fill="var(--fct-machine-light)"
			/>
			<circle cx="-4" cy="-40" fill="var(--fct-hollow)" r="23" />
			<circle cx="-4" cy="-40" fill="var(--fct-window-glow)" r="21" />
			<path
				d={GEAR}
				fill="var(--fct-gear)"
				transform="translate(-4 -40) rotate(12)"
			/>
			<circle cx="-4" cy="-40" fill="var(--fct-hollow)" r="5" />
			<path d="M28-68h8v6h-8z" fill="var(--fct-lamp)" />
			<path d="M-40-30h-8v10h8zM40-30h8v10h-8z" fill="var(--fct-steel-dark)" />
		</g>
	);
}

/** A steel lattice pole for the copper wires. Its top is 96 above its foot. */
export function Pole({ x, y }: At) {
	return (
		<g
			fill="none"
			stroke="var(--fct-pole)"
			transform={`translate(${x} ${y})`}
		>
			<path d="M-6 0l4-96M6 0l-4-96M-14-90h28" strokeWidth="3" />
			<path
				d="M-5-8l9-16M5-8l-9-16M-4-32l7-16M4-32l-7-16M-3-56l6-16M3-56l-6-16"
				strokeWidth="1.5"
			/>
			<path d="M-12-90v-5M12-90v-5" stroke="var(--fct-wire)" strokeWidth="3" />
		</g>
	);
}

/** The locomotive, nose to the left, standing on the rail at its foot. */
export function Locomotive({ x, y }: At) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0-16L-80-30v28z" fill="var(--fct-beam)" />
			<path d="M4-6h112v4H4z" fill="var(--fct-ink)" />
			<path d="M0-8l12-24h96l12 24z" fill="var(--fct-loco)" />
			<path d="M84-32h24l12 24H84z" fill="var(--fct-loco-light)" />
			<path d="M40-32v-12h36v12z" fill="var(--fct-loco)" />
			<path d="M46-41h24v6H46z" fill="var(--fct-window)" />
			<path d="M3-14h114v5H3z" fill="var(--fct-accent)" />
			<circle cx="6" cy="-18" fill="var(--fct-lamp)" r="3" />
			<g fill="var(--fct-wheel)">
				<circle cx="16" cy="-3" r="6" />
				<circle cx="32" cy="-3" r="6" />
				<circle cx="88" cy="-3" r="6" />
				<circle cx="104" cy="-3" r="6" />
			</g>
		</g>
	);
}

/** A boxed cargo wagon, or a fluid wagon with its round tank. */
export function Wagon({ fluid, x, y }: At & { fluid?: boolean }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0-6h100v4H0z" fill="var(--fct-ink)" />
			{fluid ? (
				<>
					<rect
						fill="var(--fct-tank)"
						height="24"
						rx="12"
						width="96"
						x="2"
						y="-32"
					/>
					<path d="M30-32v24M70-32v24" stroke="var(--fct-steel-dark)" />
					<path d="M2-12h96" stroke="var(--fct-accent)" strokeWidth="3" />
				</>
			) : (
				<>
					<path d="M2-8v-26h96v26z" fill="var(--fct-wagon)" />
					<path
						d="M14-34v26M26-34v26M74-34v26M86-34v26"
						stroke="var(--fct-wagon-dark)"
						strokeWidth="2"
					/>
					<path d="M38-30h24v22H38z" fill="var(--fct-wagon-dark)" />
				</>
			)}
			<g fill="var(--fct-wheel)">
				<circle cx="14" cy="-3" r="5" />
				<circle cx="28" cy="-3" r="5" />
				<circle cx="72" cy="-3" r="5" />
				<circle cx="86" cy="-3" r="5" />
			</g>
		</g>
	);
}

/** A spawner nest of the natives, its pores glowing. */
export function Spawner({ scale = 1, x, y }: At & { scale?: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path
				d="M-40 0c0-16 10-26 22-28 6-12 22-14 30-4 16-2 28 12 28 32z"
				fill="var(--fct-nest)"
			/>
			<path
				d="M-24-22l-10-16 16 10zM0-34l2-18 8 16zM22-26l14-12-6 18zM-36-8l-14-6 14-2z"
				fill="var(--fct-nest)"
			/>
			<g className="game-pulse" fill="var(--fct-nest-glow)">
				<ellipse cx="-14" cy="-12" rx="6" ry="4" />
				<ellipse cx="8" cy="-18" rx="5" ry="3.5" />
				<ellipse cx="22" cy="-8" rx="4" ry="3" />
				<ellipse cx="-2" cy="-4" rx="7" ry="3" />
			</g>
		</g>
	);
}

/** A dead tree with bare, crooked branches. */
export function DeadTree({
	flip,
	scale = 1,
	stroke,
	x,
	y,
}: At & { flip?: boolean; scale?: number; stroke: string }) {
	return (
		<path
			d="M0 0v-44M0-20l-14-14-2-10M0-30l12-14 8-2M-14-34l-8-4M0-44l-4-12M0-44l6-8M12-44l2-8"
			fill="none"
			stroke={stroke}
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="3"
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		/>
	);
}

/** A gun turret on the wall, barrel to the right. */
export function Turret({ x, y }: At) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-14 0v-12h28V0z" fill="var(--fct-turret-dark)" />
			<path d="M-12-12a12 12 0 0 1 24 0z" fill="var(--fct-turret)" />
			<path d="M6-20h22v4H6zM6-14h20v3H6z" fill="var(--fct-ink)" />
		</g>
	);
}

/** A loose patch of ore chunks around a centre. */
export function Ore({ fill, x, y }: At & { fill: string }) {
	return (
		<path
			d="M-40 0l5-6 7 2 2 4zM-20-4l6-7 8 3 1 6zM2 2l4-6 7 1 2 5zM20-6l6-6 7 4-1 5zM40 0l4-5 6 2 1 4zM-30 10l5-5 6 2 1 4zM10 12l6-6 8 3v4zM30 10l4-4 6 1 1 4z"
			fill={fill}
			transform={`translate(${x} ${y})`}
		/>
	);
}

/** A rock half sunk in the ground. */
export function Rock({ scale = 1, x, y }: At & { scale?: number }) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M-24 0l4-14 14-8 16 2 12 10 2 10z" fill="var(--fct-rock)" />
			<path d="M-6-22l16 2-6 10-14-2z" fill="var(--fct-cliff-top)" />
		</g>
	);
}

/** A lamp post: dark by day, lit at night. */
export function Lamp({ x, y }: At) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cy="-31" fill="var(--fct-lamp-halo)" r="18" />
			<path d="M-2 0v-26h4V0zM-8 0h16v-4H-8z" fill="var(--fct-steel-dark)" />
			<path d="M-7-26h14v-10H-7z" fill="var(--fct-steel)" />
			<path d="M-4-28h8v-6h-8z" fill="var(--fct-lamp)" />
		</g>
	);
}
