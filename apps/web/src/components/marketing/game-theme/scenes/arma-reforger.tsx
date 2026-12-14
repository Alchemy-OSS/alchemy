import {
	Carrier,
	Church,
	House,
	Mast,
	Pine,
	pineRow,
} from "./arma-reforger-parts";

/**
 * The backdrop of the Arma Reforger page: an original flat illustration of
 * the Everon countryside in 1989. Blue ranges with a castle ruin on the
 * highest peak stand behind a pine ridge; a village of lime-washed houses
 * with tiled roofs gathers round its church on the slope, a lattice radio
 * mast rises beside it, and an eight-wheeled armoured carrier comes down the
 * dirt road past the fields, fences and round bales. Colours are CSS
 * variables (`--arma-reforger-*` in themes/arma-reforger.css): a warm late
 * afternoon, and a night with the windows and the mast beacon lit.
 */

const STARS = Array.from({ length: 36 }, (_, index) => ({
	r: index % 6 === 0 ? 1.6 : 1,
	x: (index * 389 + 61) % 1600,
	y: 10 + ((index * 151) % 190),
}));

/** The pine ridge behind the village, as [x, y] points of its crest. */
const RIDGE: [number, number][] = [
	[0, 282],
	[240, 268],
	[400, 256],
	[620, 238],
	[760, 244],
	[960, 232],
	[1120, 246],
	[1360, 236],
	[1600, 252],
];

/** Village houses as [x, eaves, width, height], back row first. */
const HOUSES = [
	[620, 270, 54, 28],
	[690, 262, 50, 32],
	[910, 258, 60, 34],
	[984, 266, 48, 30],
	[580, 292, 62, 30],
	[656, 296, 58, 30],
	[890, 300, 66, 30],
	[972, 296, 56, 32],
	[1100, 290, 60, 28],
];

const BALES = [
	[1130, 366],
	[1176, 370],
	[1250, 362],
	[1420, 368],
];

export function ArmaReforgerScene() {
	return (
		<>
			{/* Stars, the low sun or the moon and slow clouds, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--arma-reforger-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle cx="1380" cy="96" fill="var(--arma-reforger-sun-halo)" r="64" />
				<circle cx="1380" cy="96" fill="var(--arma-reforger-sun)" r="26" />
				<g className="game-drift" fill="var(--arma-reforger-cloud)">
					<path d="M820 120c10-22 50-26 66-8 14-14 46-10 54 10 20 0 30 18 14 26H826c-18-4-20-20-6-28z" />
					<path d="M1110 64c8-16 38-18 50-6 12-10 36-6 40 8 16 2 20 14 8 20h-96c-12-4-12-16-2-22z" />
					<path d="M1440 150c8-14 32-16 42-4 10-8 30-4 34 8 12 2 14 12 4 16h-82c-10-4-8-14 2-20z" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far range and the castle ruin on its highest peak. */}
				<path
					d="M0 440V250L120 236L240 244L380 214L520 226L640 196L760 206L880 170L980 184L1100 150L1180 128L1240 116L1300 130L1400 160L1500 176L1600 170V440z"
					fill="var(--arma-reforger-mountain)"
				/>
				<path
					d="M1212 122v-22h8v-8h8v8h8v22zM1242 118v-36l7-5 7 5v36zM1262 124v-14h10v-6h6v20z"
					fill="var(--arma-reforger-ruin)"
				/>

				{/* The pine ridge. */}
				<path
					d="M0 440V282L240 268L400 256L620 238L760 244L960 232L1120 246L1360 236L1600 252V440z"
					fill="var(--arma-reforger-hill-far)"
				/>
				<path d={pineRow(RIDGE, 18, 16)} fill="var(--arma-reforger-pine-far)" />

				{/* The village slope, its fields, the church and the mast. */}
				<path
					d="M0 440V322C200 302 380 298 560 302S820 282 980 288S1300 300 1600 298V440z"
					fill="var(--arma-reforger-field-far)"
				/>
				<path
					d="M120 318l140-10 30 14-150 12zM330 314l120-8 40 12-130 10zM1180 302l150-2 30 12-160 4zM1400 304l150 0 20 10-150 4z"
					fill="var(--arma-reforger-field-strip)"
				/>
				<Mast base={300} top={66} x={1060} />
				{HOUSES.slice(0, 4).map(([x, y, w, h], index) => (
					<House h={h} key={x} lit={index % 2 === 0} w={w} x={x} y={y} />
				))}
				<Church />
				{HOUSES.slice(4).map(([x, y, w, h], index) => (
					<House h={h} key={x} lit={index % 2 === 1} w={w} x={x} y={y} />
				))}

				{/* The near meadow, the dirt road and the carrier on it. */}
				<path
					d="M0 440V354C240 342 460 348 700 344S1180 338 1600 350V440z"
					fill="var(--arma-reforger-meadow)"
				/>
				<path
					d="M380 440C460 404 560 374 700 360S900 342 1010 340l12 6C900 350 790 366 712 378S540 412 480 440z"
					fill="var(--arma-reforger-road)"
				/>
				<path
					d="M392 440C470 406 566 378 702 366M1012 346C900 352 790 368 714 380"
					fill="none"
					stroke="var(--arma-reforger-road-edge)"
					strokeWidth="3"
				/>
				<Carrier x={600} y={396} />
				<path
					d="M0 372l460-20M0 386l460-20M20 392v-34M110 388v-34M200 384v-34M290 380v-34M380 376v-34"
					stroke="var(--arma-reforger-fence)"
					strokeWidth="4"
				/>
				{BALES.map(([cx, cy]) => (
					<g key={cx}>
						<circle cx={cx} cy={cy} fill="var(--arma-reforger-bale)" r="18" />
						<circle
							cx={cx}
							cy={cy}
							fill="none"
							r="9"
							stroke="var(--arma-reforger-bale-line)"
							strokeWidth="3"
						/>
					</g>
				))}

				{/* Up front: a blank road sign, pines at the edges, the long grass. */}
				<path
					d="M1040 440v-64"
					stroke="var(--arma-reforger-sign-post)"
					strokeWidth="5"
				/>
				<path d="M1018 362h44v22h-44z" fill="var(--arma-reforger-sign)" />
				<path
					d="M0 440v-26c80-10 160-6 240 4s120 14 180 22zM1220 440c80-24 220-34 380-30v30z"
					fill="var(--arma-reforger-front)"
				/>
				<Pine base={440} h={210} x={64} />
				<Pine base={440} h={150} x={170} />
				<Pine base={440} h={230} x={1500} />
				<Pine base={440} h={160} x={1390} />
			</svg>
		</>
	);
}
