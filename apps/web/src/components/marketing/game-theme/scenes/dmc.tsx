import { crenels, RuneStone, spikes, Torch } from "./dmc-parts";

/**
 * The backdrop of the Deathmatch Classic page: an original flat illustration
 * of a brown stone keep in the mountains. A gatehouse in the middle of its
 * curtain wall holds a glowing portal arch between two torches, a moat of
 * lava runs along the foot of the wall under a stone bridge, and rune stones
 * stand on the near bank. Colours are CSS variables (`--dmc-*` in
 * themes/dmc.css): a stormy day, and a night lit violet by the portal.
 */

const STARS = Array.from({ length: 34 }, (_, index) => ({
	r: index % 4 === 0 ? 1.5 : 1,
	x: (index * 457 + 37) % 1600,
	y: 8 + ((index * 167) % 180),
}));

const COURSES = [258, 290, 322]
	.flatMap((y, row) =>
		Array.from(
			{ length: 21 },
			(_, index) => `M${index * 80 + (row % 2) * 40} ${y}h56`
		)
	)
	.join("");
const SLITS = [
	[120, 268],
	[200, 268],
	[440, 268],
	[540, 268],
	[1040, 268],
	[1140, 268],
	[1420, 268],
	[1520, 268],
	[292, 236],
	[1297, 200],
]
	.map(([x, y]) => `M${x} ${y}h7v24h-7z`)
	.join("");
const KEEP_WINDOWS =
	"M700 184v-30a10 10 0 0 1 20 0v30zM790 184v-30a10 10 0 0 1 20 0v30zM880 184v-30a10 10 0 0 1 20 0v30z";
const LAVA_WAVE = `M0 354c40-5 80 5 120 0${"s80 5 120 0".repeat(13)}`;
const EMBERS = [
	[260, 330],
	[420, 318],
	[610, 326],
	[1000, 320],
	[1180, 330],
	[1380, 316],
];

export function DmcScene() {
	return (
		<>
			{/* Stars and a bank of storm cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--dmc-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<path
					d="M1000 64c20-26 60-30 84-10 24-24 70-22 90 4 30-14 70-4 80 22 26-4 50 10 52 30H990c-14-14-10-34 10-46z"
					fill="var(--dmc-cloud)"
				/>
				<path
					d="M1340 150c14-18 44-22 62-6 20-16 52-12 64 8 24-6 46 6 48 26h-184c-6-12-2-22 10-28z"
					fill="var(--dmc-cloud)"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1120" cy="72" fill="var(--dmc-moon-halo)" r="52" />
					<circle cx="1120" cy="72" fill="var(--dmc-moon)" r="26" />
					<g fill="var(--dmc-moon-mark)">
						<circle cx="1112" cy="66" r="5" />
						<circle cx="1128" cy="80" r="6" />
					</g>
				</g>

				{/* The mountains, far and near. */}
				<path
					d="M0 440V240l80-26 60 16 80-26 80 22 80-18 80 20 80-22 60 14 80-50 60 26 80-46 80 36 80-46 80 40 80-50 80 40 80-50 80 40 80-50 80 40 60-20V440z"
					fill="var(--dmc-peak-far)"
				/>
				<path
					d="M1000 440V214l70-40 50 30 80-60 60 40 70-50 70 60 60-30 80 40 60-20V440z"
					fill="var(--dmc-peak)"
				/>

				{/* The keep, its turrets and their tall windows. */}
				<rect
					fill="var(--dmc-stone-dark)"
					height="140"
					width="320"
					x="640"
					y="104"
				/>
				<path d={crenels(640, 960, 104)} fill="var(--dmc-stone-dark)" />
				<path
					d="M612 240V80h60v160zM928 240V80h60v160z"
					fill="var(--dmc-stone)"
				/>
				<path
					d="M606 80l36-50 36 50zM922 80l36-50 36 50z"
					fill="var(--dmc-roof)"
				/>
				<path
					d={KEEP_WINDOWS}
					fill="var(--dmc-window-halo)"
					stroke="var(--dmc-window-halo)"
					strokeLinejoin="round"
					strokeWidth="14"
				/>
				<path d={KEEP_WINDOWS} fill="var(--dmc-window)" />

				{/* The curtain wall, its towers and the gatehouse. */}
				<path d="M0 344V232h1600v112z" fill="var(--dmc-stone)" />
				<path
					d={crenels(0, 690, 232) + crenels(910, 1600, 232)}
					fill="var(--dmc-stone)"
				/>
				<rect
					fill="var(--dmc-stone-light)"
					height="134"
					width="90"
					x="250"
					y="210"
				/>
				<path d={crenels(250, 340, 210)} fill="var(--dmc-stone-light)" />
				<rect
					fill="var(--dmc-stone-light)"
					height="174"
					width="100"
					x="1250"
					y="170"
				/>
				<path d="M1240 170l60-62 60 62z" fill="var(--dmc-roof)" />
				<rect
					fill="var(--dmc-stone-light)"
					height="148"
					width="220"
					x="690"
					y="196"
				/>
				<path d={crenels(690, 910, 196)} fill="var(--dmc-stone-light)" />
				<path d={COURSES} stroke="var(--dmc-stone-dark)" strokeWidth="3" />
				<path d={SLITS} fill="var(--dmc-slit)" />

				{/* The portal, its rings turning slowly in and out of view. */}
				<circle cx="800" cy="282" fill="var(--dmc-portal-halo)" r="116" />
				<path
					d="M728 344V272a72 72 0 0 1 144 0v72z"
					fill="var(--dmc-stone-dark)"
				/>
				<path d="M744 344V276a56 56 0 0 1 112 0v68z" fill="var(--dmc-portal)" />
				<g
					className="game-pulse"
					fill="none"
					stroke="var(--dmc-portal-ring)"
					strokeWidth="4"
				>
					<ellipse cx="800" cy="296" rx="42" ry="40" />
					<ellipse cx="800" cy="298" rx="28" ry="27" />
					<ellipse cx="800" cy="300" rx="14" ry="13" />
				</g>
				<circle cx="800" cy="300" fill="var(--dmc-portal-core)" r="7" />
				<Torch x={712} y={266} />
				<Torch x={888} y={266} />

				{/* The lava moat, its embers, and the bridge over it. */}
				<rect fill="var(--dmc-lava-glow)" height="24" width="1600" y="322" />
				<rect fill="var(--dmc-lava)" height="34" width="1600" y="344" />
				<path
					d={LAVA_WAVE}
					fill="none"
					stroke="var(--dmc-lava-light)"
					strokeWidth="4"
				/>
				<g className="game-drift" fill="var(--dmc-ember)">
					{EMBERS.map(([x, y]) => (
						<circle cx={x} cy={y} key={x} r="2.5" />
					))}
				</g>
				<path d="M726 344h148l26 34H700z" fill="var(--dmc-stone)" />
				<path
					d="M726 344L700 378M874 344l26 34"
					stroke="var(--dmc-stone-dark)"
					strokeWidth="5"
				/>

				{/* The near bank with its rune stones and spikes. */}
				<path
					d="M0 440V376c200-4 400 4 600 2h400c200-2 400 2 600-2V440z"
					fill="var(--dmc-ground)"
				/>
				<RuneStone height={62} mark="M21-48v30M12-40l9 8 9-8" x={430} />
				<RuneStone height={54} mark="M14-44l14 10-14 10M28-44v20" x={560} />
				<RuneStone height={58} mark="M21-48l-9 12h18l-9 12v8" x={1000} />
				<RuneStone height={70} mark="M12-34l9-14 9 14-9 14z" x={1140} />
				<path
					d="M0 440V420c160-6 320 2 480 0s320-4 480 0 320 4 480 0 120-2 160 0V440z"
					fill="var(--dmc-front)"
				/>
				<path
					d={spikes(0, 250, 424) + spikes(1350, 1600, 424)}
					fill="var(--dmc-iron)"
				/>
			</svg>
		</>
	);
}
