import {
	Airship,
	blob,
	Campfire,
	Cottage,
	steps,
	Totem,
	Tower,
	Tree,
	v,
} from "./veloren-parts";

/**
 * The backdrop of the Veloren page: an original flat illustration of a
 * voxel fantasy valley. A stone airship dock rises in the middle of a small
 * town with an airship moored to it; red-roofed cottages and a campfire sit
 * on stepped grass terraces, giant round trees and a waterfall cliff stand
 * either side, and jagged snow-capped mountains fill the horizon. Every
 * shape is snapped to a block grid. Colours are CSS variables (`--veloren-*`
 * in themes/veloren.css): a bright summer day, and a blue night with the
 * windows, the lanterns and the fire lit.
 */

const ridge = (x: number, slope: number, peaks: number[][]) =>
	Math.min(...peaks.map(([px, py]) => py + Math.abs(x - px) * slope));
const snap = (value: number) => Math.round(value / 12) * 12;

const FAR_PEAKS = [
	[160, 216],
	[420, 200],
	[760, 150],
	[1060, 96],
	[1380, 136],
];
const MID_PEAKS = [
	[80, 252],
	[560, 240],
	[980, 222],
	[1300, 210],
	[1560, 244],
];
const HILL_PEAKS = [
	[200, 300],
	[700, 298],
	[1200, 290],
	[1500, 304],
];
const FAR_TOPS = Array.from({ length: 80 }, (_, index) => {
	const top = ridge(index * 20 + 10, 0.62, FAR_PEAKS) + ((index * 7) % 3) * 6;
	return Math.min(snap(top), 288);
});
const SNOW = FAR_TOPS.map((top, index) =>
	top < 216 ? `M${index * 20} ${top}h20v${top < 168 ? 24 : 12}h-20z` : ""
).join("");
const MID_TOPS = Array.from({ length: 67 }, (_, index) =>
	Math.min(snap(ridge(index * 24 + 12, 0.5, MID_PEAKS)), 324)
);
const HILL_TOPS = Array.from({ length: 54 }, (_, index) =>
	Math.min(Math.round(ridge(index * 30 + 15, 0.22, HILL_PEAKS) / 6) * 6, 348)
);
const FAR_TREES = [60, 150, 470, 1080, 1440, 1500]
	.map((x, index) => blob(x, 304 - (index % 2) * 8, 26, 20, 8))
	.join("");
const CLIFF = [300, 272, 252, 236, 228, 228, 232, 228, 236, 248, 268];
const FOAM =
	"M570 240h4v20h-4zM582 252h4v28h-4zM574 292h4v24h-4zM584 310h4v22h-4zM556 336h48v8h-48z";
const T1 = Array.from({ length: 40 }, (_, index) => 354 + (index % 3) * 4);
const T2 = Array.from({ length: 40 }, (_, index) =>
	index > 20 && index < 24 ? 392 : 384 + ((index * 5) % 4) * 4
);
const T3 = Array.from({ length: 40 }, (_, index) =>
	index > 15 && index < 26 ? 426 : 414 + ((index * 3) % 3) * 6
);
const FLOWERS = [70, 130, 210, 380, 450, 1140, 1230, 1330, 1410, 1480]
	.map((x) => `M${x} ${T3[Math.floor(x / 40)] - 6}h6v6h-6z`)
	.join("");
const STARS = Array.from({ length: 34 }, (_, index) => {
	const x = 620 + ((index * 151) % 960);
	const y = 8 + ((index * 53) % 150);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

export function VelorenScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill={v("star")} />
				<path d={blob(1450, 78, 60, 60, 12)} fill={v("sun-halo")} />
				<path d="M1424 52h52v52h-52z" fill={v("sun")} />
				<g className="game-drift" fill={v("cloud")}>
					<path d={blob(760, 64, 84, 18, 12)} />
					<path d={blob(1230, 40, 60, 12, 12)} />
					<path d={blob(1320, 150, 72, 18, 12)} />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Snow-capped peaks, a nearer range and the green hills. */}
				<path d={steps(0, 20, 330, FAR_TOPS)} fill={v("mountain-far")} />
				<path d={SNOW} fill={v("snow")} />
				<path d={steps(0, 24, 340, MID_TOPS)} fill={v("mountain-mid")} />
				<path d={steps(0, 30, 360, HILL_TOPS)} fill={v("hill")} />
				<path d={FAR_TREES} fill={v("tree-far")} />

				{/* The waterfall cliff and its pool. */}
				<path d={steps(470, 16, 360, CLIFF)} fill={v("cliff")} />
				<path
					d="M470 360v-60h16v60zM614 360v-112h32v112z"
					fill={v("cliff-shade")}
				/>
				<path d="M566 236h24v108h-24zM540 344h80v12h-80z" fill={v("water")} />
				<path d={FOAM} fill={v("foam")} />

				{/* Giant trees, the first terrace and the town. */}
				<path d={steps(0, 40, 440, T1)} fill={v("grass")} />
				<Tree base={366} cy={252} rx={96} ry={60} x={330} />
				<Tree base={366} cy={216} rx={108} ry={72} x={1300} />
				<path
					d="M724 372v-56h4v56zM948 372v-56h4v56zM728 318h10v4h-10zM952 318h10v4h-10z"
					fill={v("timber")}
				/>
				<circle cx="738" cy="332" fill={v("lantern-glow")} r="24" />
				<circle cx="962" cy="332" fill={v("lantern-glow")} r="24" />
				<path d="M732 322h12v16h-12zM956 322h12v16h-12z" fill={v("lantern")} />
				<Cottage w={96} x={590} />
				<Cottage w={112} x={1000} />
				<Tower />
				<Airship />

				{/* The second terrace with the path, campfire and totem. */}
				<path d={steps(0, 40, 440, T2)} fill={v("grass-near")} />
				<path
					d={steps(
						0,
						40,
						440,
						T2.map((top) => top + 10)
					)}
					fill={v("earth")}
				/>
				<path d="M780 372h40v12h-40zM772 384h56v8h-56z" fill={v("path")} />
				<Campfire />
				<Totem />

				{/* The front terrace, flowers and a bush framing the left. */}
				<path d={steps(0, 40, 440, T3)} fill={v("grass-front")} />
				<path
					d={steps(
						0,
						40,
						440,
						T3.map((top) => top + 10)
					)}
					fill={v("earth-front")}
				/>
				<path d={FLOWERS} fill={v("flower")} />
				<g className="game-hero-only">
					<path d={blob(40, 420, 96, 48, 12)} fill={v("frame-leaf")} />
				</g>
				<path d="M1540 440V250h40v190z" fill={v("frame")} />
				<path d={blob(1574, 236, 100, 60, 12)} fill={v("frame-leaf")} />
			</svg>
		</>
	);
}
