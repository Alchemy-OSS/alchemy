/**
 * Pieces of the Arma Reforger scene: a village house, the church, the radio
 * mast, an eight-wheeled armoured carrier and pine rows. Colours are CSS
 * variables (`--arma-reforger-*` in themes/arma-reforger.css).
 */

/** The height of a ridge line, given as [x, y] points, at x. */
function ridgeY(points: [number, number][], x: number) {
	const next = points.findIndex(([px]) => px >= x);
	if (next <= 0) {
		return points[0][1];
	}
	const [x0, y0] = points[next - 1];
	const [x1, y1] = points[next];
	return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}

/** One path of small pines standing along a ridge line. */
export function pineRow(points: [number, number][], step: number, h: number) {
	const [[first]] = points;
	const last = points.at(-1)?.[0] ?? first;
	return Array.from(
		{ length: Math.floor((last - first) / step) },
		(_, index) => {
			const x = first + index * step + ((index * 7) % 9);
			const y = Math.round(ridgeY(points, x));
			const top = h + ((index * 37) % 11);
			return `M${x - 8} ${y + 6}L${x} ${y - top}L${x + 8} ${y + 6}z`;
		}
	).join("");
}

/** A tall pine in tiers, with its trunk. */
export function Pine({ base, h, x }: { base: number; h: number; x: number }) {
	const tiers = [0, 1, 2, 3].map((tier) => {
		const w = Math.round(h * (0.3 - tier * 0.06));
		const y = Math.round(base - h * 0.22 - tier * h * 0.19);
		return `M${x - w} ${y}L${x} ${Math.round(y - h * 0.34)}L${x + w} ${y}z`;
	});
	return (
		<g>
			<path
				d={`M${x - 4} ${base}v-${Math.round(h * 0.3)}h8v${Math.round(h * 0.3)}z`}
				fill="var(--arma-reforger-front)"
			/>
			<path d={tiers.join("")} fill="var(--arma-reforger-pine)" />
		</g>
	);
}

/** A village house side on: lime-washed walls and a tiled pitched roof. */
export function House({
	h,
	lit,
	w,
	x,
	y,
}: {
	h: number;
	lit: boolean;
	w: number;
	x: number;
	y: number;
}) {
	const side = Math.round(w * 0.26);
	const ridge = Math.round(w * 0.3);
	const mid = x + Math.round(w / 2);
	return (
		<g>
			<rect
				fill="var(--arma-reforger-wall)"
				height={h}
				width={w - side}
				x={x}
				y={y}
			/>
			<rect
				fill="var(--arma-reforger-wall-shade)"
				height={h}
				width={side}
				x={x + w - side}
				y={y}
			/>
			<path
				d={`M${x - 6} ${y}L${mid} ${y - ridge}L${x + w + 6} ${y}z`}
				fill="var(--arma-reforger-roof)"
			/>
			<path
				d={`M${mid} ${y - ridge}L${x + w + 6} ${y}H${mid}z`}
				fill="var(--arma-reforger-roof-shade)"
			/>
			<rect
				fill={
					lit
						? "var(--arma-reforger-window-lit)"
						: "var(--arma-reforger-window)"
				}
				height="10"
				width="8"
				x={x + Math.round(w * 0.22)}
				y={y + Math.round(h * 0.28)}
			/>
			<rect
				fill="var(--arma-reforger-window)"
				height={Math.round(h * 0.45)}
				width="9"
				x={x + Math.round(w * 0.5)}
				y={y + h - Math.round(h * 0.45)}
			/>
		</g>
	);
}

/** The village church: a square tower with a pointed spire and a long nave. */
export function Church() {
	return (
		<g>
			<path d="M796 300v-54h96v54z" fill="var(--arma-reforger-wall)" />
			<path d="M790 248l53-30 53 30z" fill="var(--arma-reforger-roof)" />
			<path d="M843 218l53 30h-53z" fill="var(--arma-reforger-roof-shade)" />
			<path
				d="M810 270v-10a5 5 0 0 1 10 0v10zM840 270v-10a5 5 0 0 1 10 0v10zM870 270v-10a5 5 0 0 1 10 0v10z"
				fill="var(--arma-reforger-window-lit)"
			/>
			<path d="M758 300V176h40v124z" fill="var(--arma-reforger-wall)" />
			<path d="M788 300V176h10v124z" fill="var(--arma-reforger-wall-shade)" />
			<path d="M754 178h48v-6h-48z" fill="var(--arma-reforger-wall-shade)" />
			<path d="M754 172l24-48 24 48z" fill="var(--arma-reforger-roof)" />
			<path d="M778 124l24 48h-24z" fill="var(--arma-reforger-roof-shade)" />
			<path
				d="M766 206v-12a4 4 0 0 1 8 0v12zM782 206v-12a4 4 0 0 1 8 0v12z"
				fill="var(--arma-reforger-window)"
			/>
			<circle cx="778" cy="230" fill="var(--arma-reforger-window-lit)" r="6" />
			<path
				d="M770 300v-26a8 8 0 0 1 16 0v26z"
				fill="var(--arma-reforger-window)"
			/>
			<path
				d="M778 124v-12"
				stroke="var(--arma-reforger-mast)"
				strokeWidth="3"
			/>
		</g>
	);
}

/** A lattice radio mast with dishes and a red beacon on top. */
export function Mast({
	base,
	top,
	x,
}: {
	base: number;
	top: number;
	x: number;
}) {
	const levels = Array.from({ length: 13 }, (_, k) => {
		const y = Math.round(base - ((base - top) * k) / 12);
		const w = Math.round(22 - (19 * k) / 12);
		return k % 2 === 0 ? `${x - w} ${y}` : `${x + w} ${y}`;
	});
	return (
		<g>
			<path
				d={`M${x - 22} ${base}L${x - 3} ${top}M${x + 22} ${base}L${x + 3} ${top}M${levels.join("L")}`}
				fill="none"
				stroke="var(--arma-reforger-mast)"
				strokeWidth="2.5"
			/>
			<path
				d={`M${x} ${top}v-26`}
				stroke="var(--arma-reforger-mast)"
				strokeWidth="3"
			/>
			<path
				d={`M${x + 6} ${top + 60}h12v18h-12zM${x - 16} ${top + 104}h10v16h-10z`}
				fill="var(--arma-reforger-mast)"
			/>
			<circle
				className="game-pulse"
				cx={x}
				cy={top - 28}
				fill="var(--arma-reforger-beacon-halo)"
				r="14"
			/>
			<circle cx={x} cy={top - 28} fill="var(--arma-reforger-beacon)" r="4" />
			<circle
				cx={x - 12}
				cy={top + 120}
				fill="var(--arma-reforger-beacon)"
				r="3"
			/>
		</g>
	);
}

/** An eight-wheeled armoured personnel carrier side on, facing right. */
export function Carrier({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M2-16L6-34L20-42H128L150-36L176-24L182-14L172-10H8z"
				fill="var(--arma-reforger-btr)"
			/>
			<path d="M20-42H128L150-36H22z" fill="var(--arma-reforger-btr-light)" />
			<path d="M8-16h166l-6 6H14z" fill="var(--arma-reforger-btr-dark)" />
			<path
				d="M70-42l6-12h26l6 12zM100-50h48v-4h-48zM74-34h24v16H74z"
				fill="var(--arma-reforger-btr-dark)"
			/>
			<path
				d="M32-36h10v4H32zM48-36h10v4H48zM116-36h10v4h-10zM134-34h8v4h-8z"
				fill="var(--arma-reforger-btr-dark)"
			/>
			<path d="M174-25h7v5h-7z" fill="var(--arma-reforger-headlight)" />
			<g fill="var(--arma-reforger-tyre)">
				{[20, 50, 118, 148].map((cx) => (
					<circle cx={cx} cy="-12" key={cx} r="12" />
				))}
			</g>
			<g fill="var(--arma-reforger-btr-dark)">
				{[20, 50, 118, 148].map((cx) => (
					<circle cx={cx} cy="-12" key={cx} r="4" />
				))}
			</g>
		</g>
	);
}
