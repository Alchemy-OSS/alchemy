import { Chapel, Foxhole, pines, Tank, Trunks } from "./doi-parts";

/**
 * The backdrop of the Day of Infamy page: an original flat illustration of a
 * forest in the Ardennes in deep snow. Rows of pines fade into the fog, a
 * small stone chapel stands roofless in a clearing, a knocked-out tank sits
 * in the snow beside it, shell-stripped trunks rise through the picture and
 * foxholes with log roofs hold the front behind a line of wire. Colours are
 * CSS variables (`--doi-*` in themes/doi.css): a white overcast day with snow
 * falling, and a blue winter night with candles in the chapel and a fire in a
 * foxhole.
 */

const FLAKES = Array.from({ length: 90 }, (_, index) => ({
	r: index % 3 === 0 ? 2.4 : 1.6,
	x: (index * 263 + 31) % 1600,
	y: 6 + ((index * index * 37 + index * 113) % 330),
}));

const STARS = Array.from({ length: 26 }, (_, index) => ({
	x: (index * 421 + 87) % 1600,
	y: 10 + ((index * 97) % 150),
}));

/** Far pines as [x, base, height]: low at the left, taller to the right. */
const FAR = Array.from({ length: 44 }, (_, index) => {
	const x = index * 37 + 10;
	const left = x < 620;
	const h = (left ? 34 : 62) + ((index * 29) % (left ? 24 : 58));
	return [x, 252 + ((index * 7) % 10), h];
});

const MID = [
	[60, 300, 70],
	[150, 296, 84],
	[250, 302, 64],
	[560, 300, 92],
	[610, 304, 130],
	[930, 300, 150],
	[1000, 296, 120],
	[1260, 300, 170],
	[1340, 298, 140],
	[1440, 302, 180],
	[1540, 298, 150],
];

const TRUNKS = [
	[118, 258, 16],
	[330, 280, 14],
	[470, 240, 18],
	[612, 150, 20],
	[948, 24, 18],
	[1240, -20, 24],
	[1392, 70, 16],
	[1520, 6, 22],
];

const WIRE = Array.from({ length: 9 }, (_, index) => 560 + index * 56);

export function DoiScene() {
	return (
		<>
			{/* Falling snow, stars between the clouds, a pale sun or moon. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--doi-star)">
					{STARS.map(({ x, y }) => (
						<circle cx={x} cy={y} key={x} r="1.2" />
					))}
				</g>
				<circle cx="1220" cy="96" fill="var(--doi-sun-halo)" r="62" />
				<circle cx="1220" cy="96" fill="var(--doi-sun)" r="26" />
				<g className="game-drift" fill="var(--doi-flake)">
					{FLAKES.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far forest, sinking into fog. */}
				<path d={pines(FAR)} fill="var(--doi-pine-far)" />
				<path d="M0 230h1600v70H0z" fill="var(--doi-fog)" />
				<path
					d="M0 440V276c180-10 380-14 560-6s420 10 620 0 300-8 420-2V440z"
					fill="var(--doi-snow-far)"
				/>
				<path d={pines(MID)} fill="var(--doi-pine)" />

				{/* The clearing: the chapel and the tank. */}
				<path
					d="M0 440V318c220-16 440-22 700-20s520 14 900 0V440z"
					fill="var(--doi-snow)"
				/>
				<path
					d="M120 330c120-6 260-6 380 0M760 316c160-4 300 0 420 8M1260 322c100-4 200-2 300 4"
					fill="none"
					stroke="var(--doi-snow-shade)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<Chapel x={664} y={190} />
				<path d="M650 312c80-8 180-8 270 0z" fill="var(--doi-snow)" />
				<Tank x={1006} y={340} />
				<path d="M990 342c60-10 160-12 240 0z" fill="var(--doi-snow)" />

				{/* Shell-stripped trunks through the picture. */}
				<Trunks list={TRUNKS} />

				{/* The wire, the near drift and two foxholes. */}
				<path
					d={WIRE.map((x) => `M${x} 384v-30`).join("")}
					stroke="var(--doi-log)"
					strokeWidth="4"
				/>
				<path
					d="M560 360c28 8 28 8 56 0s28 8 56 0 28 8 56 0 28 8 56 0 28 8 56 0 28 8 56 0 28 8 56 0 28 8 56 0M560 372h448"
					fill="none"
					stroke="var(--doi-wire)"
					strokeWidth="2"
				/>
				<path
					d="M0 440V392c180-12 360-14 560-8s440 12 640 2 280-8 400-4V440z"
					fill="var(--doi-snow-front)"
				/>
				<Foxhole x={300} y={414} />
				<Foxhole x={1300} y={420} />
				<path
					d="M60 440v-20h48v20zM1520 440v-24h56v24z"
					fill="var(--doi-log)"
				/>
				<path
					d="M56 420h56M1516 416h64"
					stroke="var(--doi-snow)"
					strokeLinecap="round"
					strokeWidth="6"
				/>
			</svg>
		</>
	);
}
