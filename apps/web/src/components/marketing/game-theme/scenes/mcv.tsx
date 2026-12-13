import { fronds, Huey, Hut, Palm } from "./mcv-parts";

/** Night stars, kept right of the page title. */
const STARS = Array.from({ length: 36 }, (_, index) => ({
	r: index % 5 === 0 ? 1.6 : 1,
	x: 600 + ((index * 271 + 40) % 1000),
	y: 10 + ((index * index * 29 + index * 61) % 170),
}));

/** Low cloud streaks drawn across the sun. */
const SUN_BARS = [
	[668, 196, 250, 7],
	[708, 222, 196, 6],
	[640, 248, 320, 8],
] as const;

/** Treeline canopy, as rounded bumps of 40 units each. */
const CANOPY = Array.from(
	{ length: 40 },
	(_, index) => `q20 -${10 + ((index * index * 7 + index * 3) % 13)} 40 0`,
).join("");

/** Palms standing above the far treeline: x, height, lean. */
const FAR_PALMS = [
	[250, 52, 8],
	[300, 40, -6],
	[680, 46, 6],
	[940, 54, -8],
	[990, 40, 6],
	[1240, 50, -6],
	[1500, 58, 8],
] as const;

/** The burning edge of the forest, far right. */
const BILLOW = [
	[1312, 262, 18],
	[1340, 248, 25],
	[1374, 240, 30],
	[1408, 248, 25],
	[1436, 260, 18],
	[1360, 226, 18],
	[1394, 222, 16],
] as const;

/** Paddy rows, nearer rows taller: y, height, cell width, dike width. */
const PADDY_ROWS = [
	[290, 8, 70, 4],
	[302, 12, 100, 5],
	[320, 18, 140, 6],
	[344, 26, 190, 7],
	[376, 38, 250, 8],
] as const;

const PADDIES = PADDY_ROWS.flatMap(([y, h, w, gap], row) => {
	const start = -((row * 53) % w);
	const count = Math.ceil((1600 - start) / (w + gap));
	return Array.from({ length: count }, (_, index) => {
		const x = start + index * (w + gap);
		const planted = (index + row) % 3 === 0;
		const rows = planted && row > 1 ? Math.floor(w / 12) : 0;
		const rice = Array.from(
			{ length: rows },
			(_, tick) => `M${x + 6 + tick * 12} ${y + h - 2}v-${Math.round(h * 0.5)}`,
		).join("");
		return { h, planted, rice, w, x, y };
	});
});

/** Sun glints on the river: y, width. */
const GLINTS = [
	[292, 40],
	[302, 62],
	[314, 86],
	[328, 112],
	[344, 92],
	[362, 144],
	[384, 122],
	[408, 176],
] as const;

/** Palms on the banks: x, base, height, lean, scale. */
const PALMS = [
	[180, 304, 70, 8, 0.7],
	[520, 334, 118, -18, 1],
	[566, 330, 92, 14, 0.85],
	[1100, 324, 170, 22, 1.1],
	[1214, 352, 150, -16, 1],
	[1272, 348, 112, 18, 0.9],
	[1490, 334, 160, -24, 1.1],
] as const;

/** Reed blades on the near banks. */
const REEDS = [24, 70, 132, 196, 262, 1350, 1410, 1468, 1520, 1576];

export function McvScene() {
	return (
		<>
			<svg
				aria-hidden="true"
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				{STARS.map((star) => (
					<circle
						cx={star.x}
						cy={star.y}
						fill="var(--mcv-star)"
						key={`${star.x}-${star.y}`}
						r={star.r}
					/>
				))}
				<path
					d="M760 132h300a8 8 0 0 1 0 16H760a8 8 0 0 1 0-16zM1180 168h260a7 7 0 0 1 0 14h-260a7 7 0 0 1 0-14zM940 186h170a6 6 0 0 1 0 12H940a6 6 0 0 1 0-12z"
					fill="var(--mcv-cloud)"
				/>
				<g className="game-drift">
					<Huey s={0.8} x={1170} y={86} />
					<Huey s={0.62} x={1290} y={116} />
					<Huey s={0.52} x={1380} y={70} />
				</g>
			</svg>
			<svg
				aria-hidden="true"
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<circle cx="800" cy="240" fill="var(--mcv-sun-glow)" r="250" />
				<circle
					className="game-pulse"
					cx="800"
					cy="240"
					fill="var(--mcv-sun-halo)"
					r="168"
				/>
				<circle cx="800" cy="240" fill="var(--mcv-sun)" r="114" />
				{SUN_BARS.map(([x, y, w, h]) => (
					<rect
						fill="var(--mcv-haze)"
						height={h}
						key={y}
						rx={h / 2}
						width={w}
						x={x}
						y={y}
					/>
				))}
				{BILLOW.map(([x, y, size]) => (
					<circle
						cx={x}
						cy={y}
						fill="var(--mcv-napalm-smoke)"
						key={`${x}-${y}`}
						r={size}
					/>
				))}
				<circle
					cx="1374"
					cy="268"
					fill="var(--mcv-napalm-halo)"
					r="64"
				/>
				<path
					d="M1318 276c4-18 20-26 34-20 6-16 32-20 42-4 14-8 36 0 38 24z"
					fill="var(--mcv-napalm)"
				/>
				<path d={`M0 440V280${CANOPY}V440z`} fill="var(--mcv-jungle-far)" />
				{FAR_PALMS.map(([x, h, lean]) => (
					<Palm
						h={h}
						key={x}
						leaf="--mcv-jungle-far"
						lean={lean}
						s={0.5}
						trunk="--mcv-jungle-far"
						x={x}
						y={276}
					/>
				))}
				<path
					d="M0 440V286Q800 278 1600 288V440z"
					fill="var(--mcv-bank)"
				/>
				{PADDIES.map((cell) => (
					<g key={`${cell.x}-${cell.y}`}>
						<rect
							fill={
								cell.planted ? "var(--mcv-paddy-green)" : "var(--mcv-paddy)"
							}
							height={cell.h}
							rx="2"
							width={cell.w}
							x={cell.x}
							y={cell.y}
						/>
						{cell.rice ? (
							<path d={cell.rice} stroke="var(--mcv-rice)" strokeWidth="2" />
						) : null}
					</g>
				))}
				<path
					d="M770 286C720 302 604 318 564 340S470 400 360 440H1420C1300 410 1110 380 1050 344S880 302 836 286z"
					fill="var(--mcv-water)"
				/>
				{GLINTS.map(([y, w], index) => (
					<rect
						fill="var(--mcv-glint)"
						height={3 + index * 0.4}
						key={y}
						rx="2"
						width={w}
						x={Math.round(800 + (y - 290) * 0.3 - w / 2)}
						y={y}
					/>
				))}
				<Hut lit={false} s={0.6} x={360} y={304} />
				<Hut lit s={1} x={596} y={322} />
				<Hut lit={false} s={0.9} x={1036} y={320} />
				<Hut lit s={1.15} x={1150} y={352} />
				{PALMS.map(([x, y, h, lean, s]) => (
					<Palm
						h={h}
						key={x}
						leaf="--mcv-palm"
						lean={lean}
						s={s}
						trunk="--mcv-trunk"
						x={x}
						y={y}
					/>
				))}
				<path
					d="M856 372q48 12 104 0l-10 10q-42 8-84 0zM884 372q22-22 44 0z"
					fill="var(--mcv-boat)"
				/>
				<path d="M950 374l22-44" stroke="var(--mcv-boat)" strokeWidth="2.5" />
				<path
					d="M0 440V402c120-8 250-4 340 14l50 24zM1600 440V394c-120-6-230 0-310 20l-70 26z"
					fill="var(--mcv-front)"
				/>
				{REEDS.map((x, index) => (
					<path
						d={`M${x} 440l${index % 2 === 0 ? 6 : -6} -${36 + ((index * 17) % 22)}l6 ${36 + ((index * 17) % 22)}z`}
						fill="var(--mcv-front-light)"
						key={x}
					/>
				))}
				<path d={fronds(70, 426, 2.2)} fill="var(--mcv-front)" />
				<path d={fronds(1540, 420, 2.4)} fill="var(--mcv-front)" />
			</svg>
		</>
	);
}
