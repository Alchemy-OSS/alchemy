/**
 * Pieces of the Chivalry scene (scenes/chivalry.tsx): castle towers with
 * battlements, hanging and flying banners of plain cloth, siege ladders, a
 * trebuchet, the besiegers' tents, wall torches and the cottages of a burning
 * village. Colours are `--chv-*` variables.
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

/** Merlons along the top of a wall or a tower whose top edge is at `y`. */
export function crenels(x: number, y: number, width: number, height = 9) {
	const count = Math.max(2, Math.round(width / 16));
	const gap = (width - 10) / (count - 1);
	return Array.from(
		{ length: count },
		(_, index) => `M${Math.round(x + index * gap)} ${y}v-${height}h10v${height}z`,
	).join("");
}

/** An arrow slit, lit from inside at night. */
export function Slit({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<rect fill="var(--chv-slit)" height="16" width="6" x={x - 3} y={y - 8} />
			<rect fill="var(--chv-glow)" height="10" width="2" x={x - 1} y={y - 5} />
		</g>
	);
}

/** A square tower with a corbelled parapet, battlements and two slits. */
export function Tower({
	bottom,
	top,
	width,
	x,
}: {
	bottom: number;
	top: number;
	width: number;
	x: number;
}) {
	const height = bottom - top;
	const lit = Math.round(width * 0.3);
	return (
		<g>
			<rect
				fill="var(--chv-stone)"
				height={height}
				width={width}
				x={x}
				y={top}
			/>
			<rect
				fill="var(--chv-stone-light)"
				height={height}
				width={lit}
				x={x + width - lit}
				y={top}
			/>
			<rect
				fill="var(--chv-stone-dark)"
				height="7"
				width={width + 8}
				x={x - 4}
				y={top}
			/>
			<path d={crenels(x - 4, top, width + 8)} fill="var(--chv-stone)" />
			<Slit x={x + width / 2} y={top + 34} />
			<Slit x={x + width / 2} y={top + 72} />
		</g>
	);
}

/** A plain cloth banner hung from the battlements, with a swallowtail. */
export function Banner({
	fill,
	height = 44,
	x,
	y,
}: {
	fill: string;
	height?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d={`M-10 0h20v${height}l-10-9-10 9z`} fill={fill} />
			<path
				d={`M4 0h6v${height}l-6-5z`}
				fill="var(--chv-ink)"
				opacity="0.2"
			/>
			<rect fill="var(--chv-gold)" height="4" width="24" x="-12" y="-2" />
		</g>
	);
}

/** A long war flag flying from a pole planted at `y`. */
export function Flag({
	fill,
	height,
	x,
	y,
}: {
	fill: string;
	height: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d={`M0 0V-${height}`}
				stroke="var(--chv-wood-dark)"
				strokeWidth="3"
			/>
			<path
				d={`M1-${height - 2}q18-6 36 2t34 0l-6 13 6 13q-16 4-34-2t-36 0z`}
				fill={fill}
			/>
			<circle cx="0" cy={-height - 2} fill="var(--chv-gold)" r="3" />
		</g>
	);
}

/** A small blue pennant on a pole, on a tower top. */
export function Pennant({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M0 0v-34" stroke="var(--chv-wood-dark)" strokeWidth="2" />
			<path d="M1-34q14 2 30 7-16 4-30 5z" fill="var(--chv-blue)" />
		</g>
	);
}

/** A siege ladder from its foot to the top of the wall. */
export function Ladder({
	foot,
	top,
}: {
	foot: [number, number];
	top: [number, number];
}) {
	const [fx, fy] = foot;
	const [tx, ty] = top;
	const steps = Math.floor((fy - ty) / 13);
	const rungs = Array.from({ length: steps }, (_, index) => {
		const t = (index + 0.5) / steps;
		const x = Math.round(fx + (tx - fx) * t);
		const y = Math.round(fy + (ty - fy) * t);
		return `M${x} ${y}h12`;
	}).join("");
	return (
		<g fill="none" stroke="var(--chv-ladder)">
			<path
				d={`M${fx} ${fy}L${tx} ${ty}M${fx + 12} ${fy}L${tx + 12} ${ty}`}
				strokeWidth="3"
			/>
			<path d={rungs} strokeWidth="2" />
		</g>
	);
}

/**
 * A trebuchet on a wheeled base, drawn around the middle of its base: two
 * A-frames, the throwing arm through the axle, the counterweight box on the
 * short end and the sling with its stone on the long one.
 */
export function Trebuchet({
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
				d="M-36-12L8-122L52-12M-18-60h48"
				fill="none"
				stroke="var(--chv-wood-dark)"
				strokeWidth="7"
			/>
			<path
				d="M-34-94L104-206"
				stroke="var(--chv-wood)"
				strokeLinecap="round"
				strokeWidth="8"
			/>
			<path
				d="M-44-92v12M-24-92v12M104-206q16 20 8 44"
				fill="none"
				stroke="var(--chv-rope)"
				strokeWidth="2"
			/>
			<circle cx="112" cy="-156" fill="var(--chv-boulder)" r="8" />
			<rect
				fill="var(--chv-wood-dark)"
				height="34"
				width="40"
				x="-54"
				y="-82"
			/>
			<path
				d="M-54-70h40M-54-58h40"
				stroke="var(--chv-iron)"
				strokeWidth="3"
			/>
			<path
				d="M-50-12L0-124L50-12M-30-58h60"
				fill="none"
				stroke="var(--chv-wood)"
				strokeWidth="8"
			/>
			<rect
				fill="var(--chv-wood-dark)"
				height="12"
				width="150"
				x="-75"
				y="-18"
			/>
			<circle cx="0" cy="-122" fill="var(--chv-iron)" r="6" />
			<circle
				cx="28"
				cy="-34"
				fill="none"
				r="13"
				stroke="var(--chv-wood-dark)"
				strokeWidth="3"
			/>
			<path
				d="M15-34h26M28-47v26"
				stroke="var(--chv-wood-dark)"
				strokeWidth="2"
			/>
			<circle cx="-52" cy="-4" fill="var(--chv-wood-dark)" r="12" />
			<circle cx="52" cy="-4" fill="var(--chv-wood-dark)" r="12" />
			<circle cx="-52" cy="-4" fill="var(--chv-iron)" r="4" />
			<circle cx="52" cy="-4" fill="var(--chv-iron)" r="4" />
		</g>
	);
}

const TENT_STRIPES = [
	[-0.78, -0.52],
	[-0.26, 0],
	[0.26, 0.52],
	[0.78, 1],
];

/** A striped pavilion tent of the besiegers, with a pennant on its pole. */
export function Tent({
	height,
	width,
	x,
	y,
}: {
	height: number;
	width: number;
	x: number;
	y: number;
}) {
	const half = width / 2;
	const stripes = TENT_STRIPES.map(
		([from, to]) => `M0-${height}L${from * half} 0H${to * half}z`,
	).join("");
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d={`M-${half} 0L0-${height}L${half} 0z`} fill="var(--chv-tent)" />
			<path d={stripes} fill="var(--chv-tent-stripe)" />
			<path
				d={`M0-${Math.round(height * 0.42)}l-8 ${Math.round(height * 0.42)}h16z`}
				fill="var(--chv-ink)"
				opacity="0.55"
			/>
			<path
				d={`M0-${height}v-14`}
				stroke="var(--chv-wood-dark)"
				strokeWidth="2"
			/>
			<path d={`M1-${height + 14}l14 4-14 5z`} fill="var(--chv-red)" />
		</g>
	);
}

/** A flame, drawn around its foot. */
export function Fire({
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
			<ellipse cx="0" cy="-12" fill="var(--chv-fire-glow)" rx="22" ry="18" />
			<path
				d="M-9 0c-5-10 4-14 3-25 8 6 6 12 9 16 2-4 2-7 1-10 7 7 8 13 4 19z"
				fill="var(--chv-fire)"
			/>
			<path d="M-4 0c-2-6 2-8 3-13 4 4 6 8 3 13z" fill="var(--chv-fire-core)" />
		</g>
	);
}

/** A thatched cottage of the far village. */
export function Cottage({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill="var(--chv-village)" height="16" width="26" x="-13" y="-16" />
			<path d="M-17-15l17-14 17 14z" fill="var(--chv-village-roof)" />
			<rect fill="var(--chv-glow)" height="5" width="4" x="-7" y="-11" />
		</g>
	);
}

/** A torch on the battlements; its halo shows at night. */
export function Torch({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle
				className="game-pulse"
				cy="-14"
				fill="var(--chv-torch-halo)"
				r="12"
			/>
			<path d="M0 0v-12" stroke="var(--chv-wood-dark)" strokeWidth="2.5" />
			<path d="M-3-12c-2-5 2-7 3-12 3 4 5 8 3 12z" fill="var(--chv-torch)" />
		</g>
	);
}
