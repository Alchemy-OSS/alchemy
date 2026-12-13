/**
 * Pieces of the VEIN scene (scenes/vein.tsx): a seeded scatter for stars,
 * conifer tree lines, a fuel pump gone to vines, an old pickup, the leaning
 * pole sign, a water tower, a pine, a birch, a fern and a tuft of grass.
 * Colours are `--vn-*` variables.
 */

/** Park and Miller's generator: exact in doubles, the same in every engine. */
function random(seed: number) {
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	return () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
}

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
export function stars(count: number, seed: number, top: number, end: number) {
	const next = random(seed);
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.7 : 1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (end - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

/** The ragged top of a conifer forest across the scene, standing on `base`. */
export function treeline(
	base: number,
	low: number,
	high: number,
	seed: number
) {
	const next = random(seed);
	const peaks = Array.from({ length: 116 }, (_, index) => {
		const x = index * 14;
		const h = Math.round(low + next() * (high - low));
		return `L${x + 7} ${base - h}L${x + 14} ${base - Math.round(h * 0.3)}`;
	}).join("");
	return `M0 440V${base}${peaks}V440z`;
}

/** A fuel pump gone to rust, its hose hanging, a vine climbing its side. */
export function Pump({ tilt = 0, x }: { tilt?: number; x: number }) {
	return (
		<g transform={`translate(${x} 310) rotate(${tilt})`}>
			<rect fill="var(--vn-pump)" height="52" width="30" x="-15" y="-52" />
			<rect fill="var(--vn-pump-dark)" height="52" width="8" x="7" y="-52" />
			<rect
				fill="var(--vn-pump-top)"
				height="13"
				rx="2"
				width="36"
				x="-18"
				y="-64"
			/>
			<rect fill="var(--vn-screen)" height="11" width="18" x="-10" y="-46" />
			<path
				d="M-15-20h9v8h-9zM2-6h13v6H2zM-4-62h10v5H-4z"
				fill="var(--vn-rust)"
			/>
			<path d="M-10-29h14" stroke="var(--vn-pump-dark)" strokeWidth="3" />
			<path
				d="M15-38q16 6 9 34"
				fill="none"
				stroke="var(--vn-hose)"
				strokeWidth="3"
			/>
			<rect fill="var(--vn-hose)" height="12" width="6" x="15" y="-42" />
			<path
				d="M-13 0q9-10-1-20t3-22q5-6 2-16"
				fill="none"
				stroke="var(--vn-vine)"
				strokeLinecap="round"
				strokeWidth="2.5"
			/>
			<path
				d="M-12-8l-7-4 7-1zM-5-24l7-5-1 8zM-12-36l-7-3 6-3zM-9-52l6-4v7z"
				fill="var(--vn-leaf)"
			/>
		</g>
	);
}

/** An old pickup left on the verge: flat tyres, rust, a broken side window. */
export function Pickup({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle cx="32" cy="-12" fill="var(--vn-hollow)" r="15" />
			<circle cx="134" cy="-12" fill="var(--vn-hollow)" r="15" />
			<path
				d="M0-12V-38h72V-60h36l14 22h36l6 8v18h-14a16 16 0 0 0-32 0H48a16 16 0 0 0-32 0z"
				fill="var(--vn-truck)"
			/>
			<path
				d="M0-12v-10h164v10h-14a16 16 0 0 0-32 0H48a16 16 0 0 0-32 0z"
				fill="var(--vn-truck-dark)"
			/>
			<path d="M78-56h26l11 16H78z" fill="var(--vn-glass)" />
			<path d="M84-56h10l-6 9z" fill="var(--vn-hollow)" />
			<path
				d="M10-32h18v10H10zM58-38h10v8H58zM128-36h16v8h-16zM96-24h12v6H96z"
				fill="var(--vn-rust)"
			/>
			<path
				d="M72-38v24M110-38v22M0-38h72"
				stroke="var(--vn-truck-dark)"
				strokeWidth="2"
			/>
			<rect fill="var(--vn-rust-dark)" height="7" width="10" x="160" y="-22" />
			<ellipse cx="32" cy="-5" fill="var(--vn-tire)" rx="14" ry="6" />
			<ellipse cx="134" cy="-5" fill="var(--vn-tire)" rx="14" ry="6" />
		</g>
	);
}

/** The pole sign by the road, leaning, its panels long since blank. */
export function PoleSign() {
	return (
		<g transform="rotate(6 1180 330)">
			<rect
				fill="var(--vn-sign-frame)"
				height="190"
				width="8"
				x="1176"
				y="140"
			/>
			<rect
				fill="var(--vn-sign-frame)"
				height="58"
				rx="3"
				width="106"
				x="1127"
				y="114"
			/>
			<rect fill="var(--vn-sign)" height="46" width="94" x="1133" y="120" />
			<rect fill="var(--vn-stripe)" height="7" width="94" x="1133" y="146" />
			<path d="M1196 120h31v20l-14 3-6-9z" fill="var(--vn-hollow)" />
			<rect
				fill="var(--vn-sign-frame)"
				height="42"
				width="90"
				x="1135"
				y="178"
			/>
			<path
				d="M1141 184h78v8h-78zM1141 198h78v8h-78z"
				fill="var(--vn-sign-dark)"
			/>
			<path
				d="M1150 166v20M1210 166l2 16M1160 206v10"
				stroke="var(--vn-rust)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<path
				d="M1180 330q-8-20 2-36t-4-36q8-14 0-30"
				fill="none"
				stroke="var(--vn-vine)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<path
				d="M1178 310l-8-4 8-2zM1184 284l8-4-1 8zM1176 254l-8-3 7-4zM1182 232l7-5v8z"
				fill="var(--vn-leaf)"
			/>
		</g>
	);
}

/** A steel water tank on four legs, above the trees across the road. */
export function WaterTower({ x }: { x: number }) {
	return (
		<g transform={`translate(${x} 0)`}>
			<path
				d="M-22 300l8-86M22 300l-8-86M-18 262l34-30M18 262l-34-30M-17 236h34"
				fill="none"
				stroke="var(--vn-tower-dark)"
				strokeWidth="4"
			/>
			<rect
				fill="var(--vn-tower)"
				height="46"
				rx="4"
				width="58"
				x="-29"
				y="168"
			/>
			<rect fill="var(--vn-tower-dark)" height="46" width="14" x="13" y="168" />
			<path d="M-33 170l33-20 33 20z" fill="var(--vn-tower-dark)" />
			<path
				d="M-29 190h58M-16 192v18M-2 192v12M10 192v20"
				stroke="var(--vn-rust)"
				strokeWidth="2.5"
			/>
			<path d="M-6 150v-8" stroke="var(--vn-tower-dark)" strokeWidth="2" />
		</g>
	);
}

/** A dark spruce on the road side, its lit half towards the open sky. */
export function Pine({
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
			<rect fill="var(--vn-pole)" height="20" width="7" x="-3.5" y="-18" />
			<path
				d="M0-150l16 34h-8l20 34h-9l24 40h-9l26 42h-120l26-42h-9l24-40h-9l20-34h-8z"
				fill="var(--vn-pine-near)"
			/>
			<path
				d="M0-150l16 34h-8l20 34h-9l24 40h-9l26 42h-60z"
				fill="var(--vn-pine-near-light)"
			/>
		</g>
	);
}

const BIRCH_MARKS = [0.12, 0.26, 0.38, 0.5, 0.62, 0.74, 0.86];

/** A white birch with dark marks and a loose crown. */
export function Birch({
	height,
	x,
	y,
}: {
	height: number;
	x: number;
	y: number;
}) {
	const top = y - height;
	const marks = BIRCH_MARKS.map(
		(share, index) =>
			`M${x - 4 + (index % 2) * 3} ${Math.round(y - height * share)}h${index % 2 ? 4 : 5}`
	).join("");
	return (
		<g>
			<path
				d={`M${x} ${top + 50}l-22-18M${x} ${top + 34}l18-16`}
				stroke="var(--vn-birch)"
				strokeWidth="3"
			/>
			<path
				d={`M${x - 5} ${y}l3-${height}h4l3 ${height}z`}
				fill="var(--vn-birch)"
			/>
			<path d={marks} stroke="var(--vn-birch-mark)" strokeWidth="2.5" />
			<g fill="var(--vn-birch-leaf-dark)">
				<circle cx={x - 22} cy={top + 30} r="15" />
				<circle cx={x + 20} cy={top + 18} r="16" />
				<circle cx={x + 4} cy={top + 46} r="13" />
			</g>
			<g fill="var(--vn-birch-leaf)">
				<circle cx={x - 10} cy={top + 10} r="15" />
				<circle cx={x + 12} cy={top - 2} r="13" />
				<circle cx={x - 26} cy={top + 22} r="10" />
				<circle cx={x + 26} cy={top + 30} r="10" />
			</g>
		</g>
	);
}

/** A fern unrolled at the edge of the road. */
export function Fern({ flip, x, y }: { flip?: boolean; x: number; y: number }) {
	return (
		<path
			d="M0 0q-6-22-26-30M0 0q-2-26-8-40M0 0q4-24 20-34M0 0q10-14 32-16M0 0q-14-8-34-6"
			fill="none"
			stroke="var(--vn-fern)"
			strokeLinecap="round"
			strokeWidth="4"
			transform={`translate(${x} ${y}) scale(${flip ? -1 : 1} 1)`}
		/>
	);
}

/** A tuft of long grass. */
export function Tuft({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<path
			d="M-9 0l-2-12 5 7 1-15 4 13 3-17 3 16 4-12 1 10 5-8-3 18z"
			fill={fill}
			transform={`translate(${x} ${y})`}
		/>
	);
}
