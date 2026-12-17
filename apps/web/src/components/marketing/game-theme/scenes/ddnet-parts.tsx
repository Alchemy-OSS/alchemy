/**
 * Pieces of the tile level of the DDNet page: grass-capped dirt ground,
 * unhookable metal tiles, freeze, speed-up tiles, the finish line, a hook
 * on its chain and floating pickups. Colours are CSS variables (`--ddnet-*`
 * in themes/ddnet.css).
 */

/** Size of one level tile. */
export const TILE = 40;

/** A block of dirt ground with a grass cap and buried stones. */
export function Ground({
	bottom = 440,
	top,
	x0,
	x1,
}: {
	bottom?: number;
	top: number;
	x0: number;
	x1: number;
}) {
	const w = x1 - x0;
	const scallops = Array.from({ length: Math.floor(w / 20) }, (_, index) => {
		const cx = x0 + 10 + index * 20;
		return `M${cx - 10} ${top + 12}a10 8 0 0 0 20 0z`;
	}).join("");
	const stones = Array.from({ length: Math.floor(w / 70) }, (_, index) => {
		const sx = x0 + 22 + index * 70 + ((index * 37) % 24);
		const sy = top + 34 + ((index * 53) % Math.max(bottom - top - 60, 10));
		return `M${sx} ${sy}h18v12h-18z`;
	}).join("");
	return (
		<g>
			<path
				d={`M${x0} ${top}H${x1}V${bottom}H${x0}z`}
				fill="var(--ddnet-dirt)"
			/>
			<path d={stones} fill="var(--ddnet-dirt-dark)" />
			<path
				d={`M${x0} ${top}H${x1}v12H${x0}z${scallops}`}
				fill="var(--ddnet-grass)"
			/>
			<path
				d={`M${x0} ${top}H${x1}v4H${x0}z`}
				fill="var(--ddnet-grass-light)"
			/>
		</g>
	);
}

/** A column of unhookable metal tiles with rivets. */
export function Metal({
	h,
	w,
	x,
	y,
}: {
	h: number;
	w: number;
	x: number;
	y: number;
}) {
	const rivets = Array.from({ length: (w / TILE) * (h / TILE) }, (_, index) => {
		const cx = x + (index % (w / TILE)) * TILE;
		const cy = y + Math.floor(index / (w / TILE)) * TILE;
		return `M${cx + 6} ${cy + 6}h4v4h-4zM${cx + 30} ${cy + 30}h4v4h-4zM${cx} ${cy + 38}h${TILE}v2H${cx}z`;
	}).join("");
	return (
		<g>
			<path d={`M${x} ${y}h${w}v${h}h${-w}z`} fill="var(--ddnet-metal)" />
			<path
				d={`M${x + w - 8} ${y}h8v${h}h-8z`}
				fill="var(--ddnet-metal-dark)"
			/>
			<path d={rivets} fill="var(--ddnet-metal-dark)" />
		</g>
	);
}

/** A pool of freeze, its surface rippling. */
export function Freeze({ x0, x1, y }: { x0: number; x1: number; y: number }) {
	const waves = Array.from(
		{ length: Math.floor((x1 - x0) / 40) },
		(_, index) => {
			const wx = x0 + index * 40;
			return `M${wx} ${y + 26}q10-8 20 0t20 0M${wx + 10} ${y + 58}q10-8 20 0t20 0`;
		}
	).join("");
	return (
		<g>
			<path d={`M${x0} ${y}H${x1}V440H${x0}z`} fill="var(--ddnet-freeze)" />
			<path
				className="game-pulse"
				d={waves}
				fill="none"
				stroke="var(--ddnet-freeze-line)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<path d={`M${x0} ${y}H${x1}v6H${x0}z`} fill="var(--ddnet-freeze-line)" />
		</g>
	);
}

/** A row of speed-up tiles, their arrows pointing right. */
export function SpeedUp({ n, x, y }: { n: number; x: number; y: number }) {
	const arrows = Array.from({ length: n }, (_, index) => {
		const ax = x + index * TILE;
		return `M${ax + 10} ${y + 10}l12 10-12 10h8l12-10-12-10z`;
	}).join("");
	return (
		<g>
			<path
				d={`M${x} ${y}h${n * TILE}v${TILE}h${-n * TILE}z`}
				fill="var(--ddnet-speed)"
			/>
			<path d={arrows} fill="var(--ddnet-speed-arrow)" />
		</g>
	);
}

/** A checkered finish line, two squares wide. */
export function Finish({ rows, x, y }: { rows: number; x: number; y: number }) {
	const dark = Array.from({ length: rows * 2 }, (_, index) => index)
		.filter((index) => (index + Math.floor(index / 2)) % 2 === 0)
		.map(
			(index) =>
				`M${x + (index % 2) * 20} ${y + Math.floor(index / 2) * 20}h20v20h-20z`
		)
		.join("");
	return (
		<g>
			<path
				d={`M${x} ${y}h40v${rows * 20}h-40z`}
				fill="var(--ddnet-check-light)"
			/>
			<path d={dark} fill="var(--ddnet-check-dark)" />
		</g>
	);
}

/** A grappling hook bitten into the ceiling, its chain pulled taut. */
export function Hook({
	x0,
	x1,
	y0,
	y1,
}: {
	x0: number;
	x1: number;
	y0: number;
	y1: number;
}) {
	const links = Array.from({ length: 12 }, (_, index) => {
		const t = (index + 0.5) / 12;
		return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
	});
	const angle = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
	return (
		<g>
			{links.map(([lx, ly], index) => (
				<rect
					fill={
						index % 2 === 0 ? "var(--ddnet-chain)" : "var(--ddnet-chain-dark)"
					}
					height={index % 2 === 0 ? 8 : 4}
					key={`link-${lx}`}
					rx="2"
					transform={`rotate(${angle} ${lx} ${ly})`}
					width="16"
					x={lx - 8}
					y={ly - (index % 2 === 0 ? 4 : 2)}
				/>
			))}
			<g transform={`translate(${x1} ${y1}) rotate(${angle - 90})`}>
				<path
					d="M-4-16h8v14h-8zM-14 4q0-10 14-10t14 10l-6 2q-2-6-8-6t-8 6z"
					fill="var(--ddnet-chain-dark)"
				/>
			</g>
		</g>
	);
}

/** A floating heart and shield, bobbing. */
export function Pickups({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<g className="game-drift">
				<circle fill="var(--ddnet-pickup-halo)" r="22" />
				<path
					d="M0 12l-14-14a8 8 0 0 1 14-10 8 8 0 0 1 14 10z"
					fill="var(--ddnet-heart)"
				/>
				<circle cx="60" fill="var(--ddnet-pickup-halo)" r="22" />
				<path
					d="M60-14l14 5v8q0 12-14 17-14-5-14-17v-8z"
					fill="var(--ddnet-shield)"
				/>
				<path d="M60-14l14 5v8q0 12-14 17z" fill="var(--ddnet-shield-dark)" />
			</g>
		</g>
	);
}
