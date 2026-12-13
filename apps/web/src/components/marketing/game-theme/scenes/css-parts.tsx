/**
 * Pieces of the Counter-Strike: Source scene: plastered houses, a line of
 * washing, a market stall, fruit crates and a wall lantern. Colours are CSS
 * variables (`--cx-*` in themes/css.css).
 */

/** A plastered house: a tiled eave, rows of shuttered windows, a door. */
export function House({
	cols,
	top,
	wall,
	w,
	x,
}: {
	cols: number;
	top: number;
	wall: string;
	w: number;
	x: number;
}) {
	const xs = Array.from({ length: cols }, (_, i) => x + ((i + 0.5) * w) / cols);
	const rows = Math.floor((290 - top - 22) / 54) + 1;
	const ys = Array.from({ length: rows }, (_, i) => top + 22 + i * 54);
	const cells = xs.flatMap((cx, c) =>
		ys.map((y, r) => ({ cx, lit: (c + r * 2 + x) % 3 === 0, y }))
	);
	const pane = (cx: number, y: number) => `M${cx - 8} ${y}h16v26h-16z`;
	const panes = cells
		.filter((cell) => !cell.lit)
		.map(({ cx, y }) => pane(cx, y));
	const lit = cells.filter((cell) => cell.lit).map(({ cx, y }) => pane(cx, y));
	const shutters = cells
		.map(({ cx, y }) => `M${cx - 17} ${y}h8v26h-8zM${cx + 9} ${y}h8v26h-8z`)
		.join("");
	const door = x + Math.round(w / 2) - 14;
	return (
		<g>
			<rect fill={wall} height={400 - top} width={w} x={x} y={top} />
			<path
				d={`M${x - 8} ${top + 2}h${w + 16}l-10-12h${-(w - 4)}z`}
				fill="var(--cx-roof)"
			/>
			<path d={panes.join("")} fill="var(--cx-window)" />
			<path d={lit.join("")} fill="var(--cx-window-lit)" />
			<path d={shutters} fill="var(--cx-shutter)" />
			<path d={`M${door} 400v-46a14 14 0 0 1 28 0v46z`} fill="var(--cx-door)" />
		</g>
	);
}

/** A sagging washing line with shirts and sheets pegged along it. */
export function Laundry({
	count,
	sag,
	x1,
	x2,
	y1,
	y2,
}: {
	count: number;
	sag: number;
	x1: number;
	x2: number;
	y1: number;
	y2: number;
}) {
	const at = (t: number) => ({
		x: Math.round(x1 + (x2 - x1) * t),
		y: Math.round(y1 + (y2 - y1) * t + sag * 4 * t * (1 - t)),
	});
	const mid = at(0.5);
	const control = { x: mid.x, y: 2 * mid.y - (y1 + y2) / 2 };
	const items = Array.from({ length: count }, (_, i) =>
		at((i + 1) / (count + 1))
	);
	const colours = [
		"var(--cx-cloth-a)",
		"var(--cx-cloth-b)",
		"var(--cx-cloth-c)",
	];
	return (
		<g>
			<path
				d={`M${x1} ${y1}Q${control.x} ${control.y} ${x2} ${y2}`}
				fill="none"
				stroke="var(--cx-line)"
				strokeWidth="2"
			/>
			{items.map(({ x, y }, i) => (
				<path
					d={
						i % 2 === 0
							? `M${x - 10} ${y}h20l5 8-5 2v14h-20v-14l-5-2z`
							: `M${x - 12} ${y}h24v30l-6-3-6 3-6-3-6 3z`
					}
					fill={colours[i % 3]}
					key={x}
				/>
			))}
		</g>
	);
}

/** A wooden crate of fruit; the fruit colour picks a variable. */
export function Crate({
	fruit,
	x,
	y,
}: {
	fruit: string;
	x: number;
	y: number;
}) {
	return (
		<g>
			<g fill={fruit}>
				<circle cx={x + 10} cy={y - 2} r="7" />
				<circle cx={x + 24} cy={y - 4} r="7" />
				<circle cx={x + 38} cy={y - 2} r="7" />
				<circle cx={x + 17} cy={y - 10} r="6" />
				<circle cx={x + 31} cy={y - 10} r="6" />
			</g>
			<rect fill="var(--cx-wood)" height="26" width="48" x={x} y={y} />
			<path
				d={`M${x} ${y + 9}h48M${x} ${y + 17}h48`}
				stroke="var(--cx-wood-dark)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A market stall: a striped awning on poles over a trestle of fruit. */
export function Stall({ x }: { x: number }) {
	const stripes = Array.from(
		{ length: 7 },
		(_, i) => `M${x + 8 + i * 30} 300h15l4 26h-15z`
	).join("");
	return (
		<g>
			<path
				d={`M${x + 12} 324v76M${x + 208} 324v76`}
				stroke="var(--cx-wood-dark)"
				strokeWidth="5"
			/>
			<path d={`M${x} 300h220l14 26h-248z`} fill="var(--cx-awning)" />
			<path d={stripes} fill="var(--cx-awning-stripe)" />
			<path d={`M${x - 14} 326h248l-6 10h-236z`} fill="var(--cx-awning)" />
			<Crate fruit="var(--cx-fruit-a)" x={x + 22} y={352} />
			<Crate fruit="var(--cx-fruit-b)" x={x + 84} y={352} />
			<Crate fruit="var(--cx-fruit-c)" x={x + 146} y={352} />
			<rect
				fill="var(--cx-wood-dark)"
				height="22"
				width="200"
				x={x + 10}
				y={378}
			/>
		</g>
	);
}

/** A wall lantern on an iron bracket; it glows after dark. */
export function Lantern({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<circle
				className="game-pulse"
				cx={x + 22}
				cy={y + 18}
				fill="var(--cx-lamp-halo)"
				r="34"
			/>
			<path
				d={`M${x} ${y}h22v6`}
				fill="none"
				stroke="var(--cx-lamp)"
				strokeWidth="3"
			/>
			<path
				d={`M${x + 14} ${y + 6}h16l-3 24h-10z`}
				fill="var(--cx-lamp-glass)"
			/>
			<path d={`M${x + 12} ${y + 8}h20l-10-8z`} fill="var(--cx-lamp)" />
		</g>
	);
}
