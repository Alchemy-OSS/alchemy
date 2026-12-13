/**
 * Props of the City 17 scene of the Half-Life 2: Deathmatch page: tenements,
 * street lamps and the loose objects a gravity gun would throw about. Colours
 * are CSS variables (`--hl2dm-*` in themes/hl2dm.css).
 */

const GROUND = 352;

/** An old tenement with a mansard roof and rows of windows, some lit at night. */
export function Tenement({
	cols,
	fill,
	rows,
	seed,
	x,
}: {
	cols: number;
	fill: string;
	rows: number;
	seed: number;
	x: number;
}) {
	const width = cols * 22 + 14;
	const top = GROUND - rows * 30 - 14;
	const panes = Array.from({ length: cols * rows }, (_, index) => index);
	const pane = (index: number) =>
		`M${x + 10 + (index % cols) * 22} ${top + 14 + Math.floor(index / cols) * 30}h10v16h-10z`;
	const lit = panes.filter((index) => (index * 7 + seed) % 5 > 2);
	const dark = panes.filter((index) => (index * 7 + seed) % 5 <= 2);
	return (
		<g>
			<path d={`M${x} ${GROUND}V${top}h${width}V${GROUND}z`} fill={fill} />
			<path
				d={`M${x - 4} ${top}l14-22h${width - 20}l14 22zM${x + 18} ${top - 22}v-12h10v12zM${x + width - 34} ${top - 22}v-16h10v16z`}
				fill="var(--hl2dm-roof)"
			/>
			<path
				d={`M${x - 2} ${top + 2}h${width + 4}M${x} ${top + 44}h${width}`}
				stroke="var(--hl2dm-trim)"
				strokeWidth="4"
			/>
			<path d={dark.map(pane).join("")} fill="var(--hl2dm-window)" />
			<path d={lit.map(pane).join("")} fill="var(--hl2dm-window-lit)" />
		</g>
	);
}

/** A cast-iron street lamp with a curved arm. */
export function StreetLamp({ flip, x }: { flip?: boolean; x: number }) {
	return (
		<g transform={`translate(${x} ${GROUND}) scale(${flip ? -1 : 1} 1)`}>
			<ellipse
				cx="26"
				cy="-104"
				fill="var(--hl2dm-lamp-halo)"
				rx="34"
				ry="28"
			/>
			<path
				d="M0 0v-110q0-14 14-14h12v10"
				fill="none"
				stroke="var(--hl2dm-iron)"
				strokeWidth="5"
			/>
			<path d="M-6 0h12v-16H-6zM18-114h16l-3 10H21z" fill="var(--hl2dm-iron)" />
			<path d="M22-104h10v3H22z" fill="var(--hl2dm-lamp)" />
		</g>
	);
}

/** A red drum that goes off when shot. */
export function Barrel({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill="var(--hl2dm-barrel)" height="32" rx="3" width="24" y="-32" />
			<path d="M16-32h8v32h-8z" fill="var(--hl2dm-barrel-dark)" />
			<path d="M4-22h14v10H4z" fill="var(--hl2dm-label)" />
			<path d="M8-20l3 6 3-6z" fill="var(--hl2dm-barrel-dark)" />
			<path
				d="M0-26h24M0-6h24"
				stroke="var(--hl2dm-barrel-dark)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A slatted wooden crate. */
export function Crate({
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
			<rect fill="var(--hl2dm-crate)" height="34" width="34" y="-34" />
			<path
				d="M0-24h34M0-12h34M4-34v34M30-34v34"
				stroke="var(--hl2dm-crate-dark)"
				strokeWidth="2.5"
			/>
		</g>
	);
}

/** A lavatory, the classic thing to throw. */
export function Toilet({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-16-44h12v26h-12z" fill="var(--hl2dm-porcelain)" />
			<path
				d="M-6-22h32q2 10-10 14l-3 8H-2z"
				fill="var(--hl2dm-porcelain)"
			/>
			<path
				d="M-6-22h32M-16-44h12"
				stroke="var(--hl2dm-porcelain-dark)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A cast radiator torn from a wall. */
export function Radiator({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--hl2dm-iron-light)"
				height="28"
				rx="3"
				width="52"
				y="-30"
			/>
			<path
				d="M8-28v24M16-28v24M24-28v24M32-28v24M40-28v24"
				stroke="var(--hl2dm-iron)"
				strokeWidth="2.5"
			/>
			<path d="M4-2v4M48-2v4" stroke="var(--hl2dm-iron)" strokeWidth="4" />
		</g>
	);
}

/** A saw blade leaning on the kerb. */
export function SawBlade({ x, y }: { x: number; y: number }) {
	const teeth = Array.from({ length: 12 }, (_, index) => {
		const angle = (index * Math.PI) / 6;
		const px = Math.round(22 * Math.cos(angle));
		const py = Math.round(22 * Math.sin(angle));
		return `M${px} ${py}l${Math.round(-py / 4)} ${Math.round(px / 4)}`;
	}).join("");
	return (
		<g transform={`translate(${x} ${y - 22})`}>
			<circle fill="var(--hl2dm-blade)" r="22" />
			<path d={teeth} stroke="var(--hl2dm-blade)" strokeWidth="5" />
			<circle fill="var(--hl2dm-iron)" r="6" />
		</g>
	);
}

/** An old saloon car, left on the street. */
export function Car({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} ${GROUND + 8})`}>
			<path
				d="M0-10v-14q0-6 8-8l22-4 18-16h56l24 18 24 4q8 2 8 10v10z"
				fill="var(--hl2dm-car)"
			/>
			<path d="M52-48h20v14H40zM78-48h22l18 14H78z" fill="var(--hl2dm-glass)" />
			<path d="M0-18h160" stroke="var(--hl2dm-car-dark)" strokeWidth="3" />
			<circle cx="34" cy="-8" fill="var(--hl2dm-tyre)" r="12" />
			<circle cx="126" cy="-8" fill="var(--hl2dm-tyre)" r="12" />
			<circle cx="34" cy="-8" fill="var(--hl2dm-iron-light)" r="4" />
			<circle cx="126" cy="-8" fill="var(--hl2dm-iron-light)" r="4" />
		</g>
	);
}
