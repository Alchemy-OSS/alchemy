import { Campanile, Church, Fountain, Ruin, sandbags } from "./dods-parts";

/**
 * The backdrop of the Day of Defeat: Source page: an original flat
 * illustration of the square of an Italian hill town under the Alps. A
 * Romanesque church with a rose window and a tall bell tower with a corner
 * shot away face the square, shelled stone houses with bare brick line it, a
 * fountain still stands in the middle and a sandbagged gun nest holds one
 * corner, with snow peaks behind. Colours are CSS variables (`--dds-*` in
 * themes/dods.css): a clear, sunlit noon, and a moonlit night with a fire in
 * the ruins.
 */

const STARS = Array.from({ length: 34 }, (_, index) => ({
	r: index % 4 === 0 ? 1.5 : 1,
	x: (index * 457 + 29) % 1600,
	y: 8 + ((index * index * 23 + index * 71) % 170),
}));

const RUINS = [
	{ h: 110, lit: false, w: 150, x: 0 },
	{ h: 132, lit: true, w: 140, x: 150 },
	{ h: 100, lit: false, w: 170, x: 290 },
	{ h: 150, lit: false, w: 170, x: 460 },
	{ h: 190, lit: true, w: 160, x: 960 },
	{ h: 156, lit: false, w: 150, x: 1120 },
	{ h: 200, lit: false, w: 170, x: 1270 },
	{ h: 146, lit: true, w: 160, x: 1440 },
];

const SMOKE = Array.from({ length: 8 }, (_, t) => [
	Math.round(1196 + t * 8 + t * t * 0.8),
	176 - t * 16,
	10 + t * 3,
]);

export function DodsScene() {
	return (
		<>
			{/* Stars, thin cloud and the sun or moon, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--dds-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle cx="1330" cy="70" fill="var(--dds-sun-halo)" r="56" />
				<circle cx="1330" cy="70" fill="var(--dds-sun)" r="24" />
				<path
					d="M760 90h180M800 104h90M1060 150h220M1110 164h110"
					stroke="var(--dds-cloud)"
					strokeLinecap="round"
					strokeWidth="8"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The Alps, their snowfields, and the green foothills. */}
				<path
					d="M0 440V236L140 222L260 230L380 206L500 214L600 180L700 130L820 70L900 112L960 96L1060 40L1160 104L1220 92L1300 80L1380 126L1480 120L1600 160V440z"
					fill="var(--dds-alp)"
				/>
				<path
					d="M740 110L820 70L877 100L860 106L840 98L820 112L796 102L770 114zM989 80L1060 40L1129 84L1108 80L1090 92L1068 78L1044 90L1020 80L1004 90zM1240 89L1300 80L1345 106L1326 102L1310 112L1290 98L1268 104z"
					fill="var(--dds-snow)"
				/>
				<path
					d="M0 440V262L160 246L320 254L460 236L600 244L760 214L900 230L1040 204L1180 222L1320 200L1460 226L1600 212V440z"
					fill="var(--dds-hill)"
				/>
				<path
					d="M240 252h40v-14l20-10 20 10v14zM1000 214h30v-12l16-8 16 8v12h20v-8h30v8zM1350 210h40v-12l18-8 18 8v12z"
					fill="var(--dds-far)"
				/>

				{/* The square: the houses, the church and its tower. */}
				<path d="M0 440V330h1600v110z" fill="var(--dds-paving)" />
				{RUINS.map((ruin) => (
					<Ruin key={ruin.x} {...ruin} />
				))}
				<Church x={640} y={180} />
				<Campanile x={880} y={40} />
				<path d="M630 340h240v-8H630z" fill="var(--dds-stone-shade)" />
				<circle
					className="game-pulse"
					cx="1210"
					cy="190"
					fill="var(--dds-fire-halo)"
					r="30"
				/>
				<path
					d="M1196 196l6-16 5 8 5-14 5 12 5-6 4 16z"
					fill="var(--dds-fire)"
				/>
				<g className="game-drift" fill="var(--dds-smoke)">
					{SMOKE.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={y} r={r} />
					))}
				</g>

				{/* Paving, the fountain and the sandbagged gun nest. */}
				<path
					d="M0 352h1600M0 372h1600M0 398h1600M0 428h1600"
					stroke="var(--dds-paving-line)"
					strokeWidth="3"
				/>
				<path
					d="M120 340l-40 100M400 340l-30 100M680 340l-10 100M940 340l10 100M1200 340l30 100M1480 340l40 100"
					stroke="var(--dds-paving-line)"
					strokeWidth="3"
				/>
				<Fountain x={584} y={380} />
				<path d={sandbags(950, 384, 6, 3)} fill="var(--dds-bag)" />
				<path
					d="M1056 352l-64-6M1030 356l-10 24M1030 356l14 22"
					stroke="var(--dds-steel)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<path d="M1022 344h22v14h-22z" fill="var(--dds-steel)" />
				<path d="M1110 396h50v-30h-50z" fill="var(--dds-crate)" />
				<path d="M1110 380h50" stroke="var(--dds-crate-dark)" strokeWidth="3" />

				{/* Up front: rubble, a fallen column and sandbag walls. */}
				<path
					d="M200 440c10-30 40-44 80-40 30 2 50 20 60 40zM760 440c20-20 60-24 90-10l20 10zM1250 440c14-22 50-30 84-18l26 18z"
					fill="var(--dds-rubble)"
				/>
				<path d="M380 430l120-22 6 18-120 22z" fill="var(--dds-stone-light)" />
				<path d={sandbags(0, 426, 6, 2)} fill="var(--dds-bag-front)" />
				<path d={sandbags(1390, 426, 8, 3)} fill="var(--dds-bag-front)" />
			</svg>
		</>
	);
}
