/**
 * Parts of the Multi Theft Auto scene: the downtown skyline, palms, a
 * muscle car in side view, the race checkpoint and a parked lowrider.
 * Colours are `--mta-*` variables.
 */

export const v = (name: string) => `var(--mta-${name})`;

/** Downtown towers as [x, width, top, shade]. */
const TOWERS: [number, number, number, string][] = [
	[560, 46, 196, "c"],
	[604, 52, 150, "b"],
	[660, 70, 118, "a"],
	[738, 54, 96, "c"],
	[870, 60, 132, "b"],
	[936, 84, 162, "a"],
	[1026, 48, 186, "c"],
	[1080, 64, 210, "b"],
];

/** Lit windows in rows down each tower; only some rows, so it looks lived in. */
const WINDOWS = TOWERS.map(([x, width, top], tower) => {
	let d = "";
	for (let y = top + 14; y < 300; y += 14) {
		if ((y + tower * 7) % 3 !== 0) {
			d += `M${x + 6} ${y}h${width - 12}v4h-${width - 12}z`;
		}
	}
	return d;
}).join("");

export function Skyline() {
	return (
		<g>
			{TOWERS.map(([x, width, top, shade]) => (
				<path
					d={`M${x} 304V${top}h${width}V304z`}
					fill={v(`tower-${shade}`)}
					key={x}
				/>
			))}
			{/* The crowned tower at the heart of downtown. */}
			<path
				d="M796 304V96q0-10 8-16l18-14 18 14q8 6 8 16v208z"
				fill={v("tower-a")}
			/>
			<path d="M800 92h44v10h-44zM818 66v-26h8v26z" fill={v("tower-c")} />
			<path d={WINDOWS} fill={v("window")} />
			<path
				d="M804 112h36v4h-36zM804 140h36v4h-36zM804 168h36v4h-36zM804 196h36v4h-36zM804 224h36v4h-36z"
				fill={v("window")}
			/>
			<circle cx="822" cy="38" fill={v("mast-light")} r="4" />
		</g>
	);
}

const LEAF = "M0 0q30-20 70 2q-36-8-70 6z";
const LEAF_ANGLES = [-170, -140, -110, -80, -50, -20, 10];

/** A fan palm: a thin curved trunk and a tuft of drooping leaves. */
export function Palm({
	fill,
	h,
	lean,
	x,
}: {
	fill: string;
	h: number;
	lean: number;
	x: number;
}) {
	const tx = x + lean;
	const ty = 440 - h;
	return (
		<g>
			<path
				d={`M${x} 440Q${x - lean * 0.2} ${440 - h / 2} ${tx} ${ty}`}
				fill="none"
				stroke={fill}
				strokeWidth="7"
			/>
			<g fill={fill} transform={`translate(${tx} ${ty})`}>
				{LEAF_ANGLES.map((angle) => (
					<path d={LEAF} key={angle} transform={`rotate(${angle})`} />
				))}
			</g>
		</g>
	);
}

/** A muscle car in side view, nose to the right, wheels at the baseline. */
export function MuscleCar({ transform }: { transform: string }) {
	return (
		<g transform={transform}>
			<path
				d="M0 0v-18l12-6 30-4 24-18h54l26 18 36 4 10 8v16z"
				fill={v("car")}
			/>
			<path d="M72-30l14-12h30l18 12z" fill={v("car-glass")} />
			<path d="M4-14h184v5h-184z" fill={v("chrome")} />
			<circle cx="40" cy="0" fill={v("tyre")} r="15" />
			<circle cx="152" cy="0" fill={v("tyre")} r="15" />
			<circle cx="40" cy="0" fill={v("rim")} r="6" />
			<circle cx="152" cy="0" fill={v("rim")} r="6" />
		</g>
	);
}

/** The race checkpoint: a glowing column on the road and its arrow. */
export function Checkpoint() {
	return (
		<g>
			<path
				className="game-pulse"
				d="M952 392V256a46 12 0 0 1 92 0v136a46 12 0 0 1-92 0z"
				fill={v("checkpoint")}
			/>
			<ellipse
				cx="998"
				cy="392"
				fill="none"
				rx="46"
				ry="12"
				stroke={v("checkpoint-ring")}
				strokeWidth="5"
			/>
			<path d="M974 200h34v-16l34 30-34 30v-16h-34z" fill={v("arrow")} />
		</g>
	);
}

/** A long, low lowrider parked at the kerb, on wire wheels. */
export function Lowrider() {
	return (
		<g>
			<path
				d="M1160 424v-18l44-8 34-22h96l34 22 76 6 12 8v12z"
				fill={v("lowrider")}
			/>
			<path
				d="M1246 398l20-16h40v16zM1316 398v-16h22l20 16z"
				fill={v("car-glass")}
			/>
			<path d="M1164 410h288v5h-288z" fill={v("chrome")} />
			<circle cx="1214" cy="424" fill={v("tyre")} r="15" />
			<circle cx="1400" cy="424" fill={v("tyre")} r="15" />
			<circle cx="1214" cy="424" fill={v("chrome")} r="9" />
			<circle cx="1400" cy="424" fill={v("chrome")} r="9" />
		</g>
	);
}
