import { Heli, Minaret, MudHouse, PowerLine, Wreck } from "./insurgency-parts";

/**
 * The backdrop of the Insurgency page: an original flat illustration of a
 * mountain village. Flat-roofed mud-brick houses climb a slope in terraces
 * under bare ranges, a minaret stands among them, power lines sag across the
 * valley, a column of smoke rises from the far side and two helicopters cross
 * the haze. A compound wall with a painted gate, rubble and a burnt-out car
 * hold the front. Colours are CSS variables (`--ins-*` in
 * themes/insurgency.css): a dusty grey afternoon, and a night when a few
 * windows are lit and the fire glows under the smoke.
 */

const STARS = Array.from({ length: 40 }, (_, index) => ({
	r: index % 5 === 0 ? 1.5 : 1,
	x: (index * 353 + 47) % 1600,
	y: 8 + ((index * 139) % 200),
}));

/** Houses as [x, top, width, height], drawn from the top of the slope down. */
const HOUSES = [
	[820, 186, 70, 40],
	[888, 178, 60, 48],
	[946, 190, 74, 38],
	[704, 228, 80, 44],
	[782, 222, 66, 42],
	[1012, 222, 72, 42],
	[1082, 234, 80, 40],
	[602, 264, 76, 42],
	[676, 268, 62, 38],
	[850, 236, 96, 52],
	[1150, 258, 72, 40],
	[1220, 270, 86, 38],
	[520, 296, 68, 40],
	[740, 282, 82, 48],
	[956, 278, 74, 46],
	[1036, 284, 68, 42],
	[1300, 292, 72, 36],
	[430, 318, 70, 36],
];

/** The smoke column: puffs that overlap, widen and lean as they climb. */
const SMOKE = Array.from({ length: 10 }, (_, t) => [
	Math.round(1172 + t * 9 + t * t * 0.7),
	236 - t * 17,
	14 + t * 3.4,
]);

const RUBBLE =
	"M300 404l14-12 18 4 10 8zM360 406l8-8 16 2 6 6zM870 408l10-14 22 2 12 12zM1440 406l12-10 20 2 8 8zM960 410l6-6 12 2 4 4z";

export function InsurgencyScene() {
	return (
		<>
			{/* Stars, the hazy sun and two helicopters, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--ins-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<circle cx="1380" cy="90" fill="var(--ins-sun-halo)" r="70" />
				<circle cx="1380" cy="90" fill="var(--ins-sun)" r="30" />
				<g className="game-drift">
					<Heli s={1} x={1000} y={100} />
					<Heli s={0.72} x={1120} y={132} />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Two bare ranges, snow on the far peaks. */}
				<path
					d="M0 440V240L100 226L180 236L280 214L360 224L460 200L540 212L620 170L680 186L780 120L840 140L930 96L1000 126L1070 104L1160 146L1240 124L1330 160L1420 150L1520 178L1600 172V440z"
					fill="var(--ins-range-far)"
				/>
				<path
					d="M756 136L780 120L802 134l-10 4-12-6-10 6zM906 110L930 96L954 108l-10 4-12-6-12 6zM1050 111L1070 104L1090 113l-8 3-10-5-10 4zM1220 130L1240 124L1262 133l-8 3-10-5-10 4z"
					fill="var(--ins-snow)"
				/>
				<path
					d="M0 440V266l110-24 90 14 120-36 100 20 110-44 90 26 120-30 100 18 120-46 100 34 120-16 110 38 120-12 90 22 100-8V440z"
					fill="var(--ins-range)"
				/>

				{/* The village slope: a minaret, houses in terraces, the smoke. */}
				<path
					d="M0 440V340c200-10 360-32 500-62s250-86 400-98 200 24 300 52 260 72 400 84V440z"
					fill="var(--ins-slope)"
				/>
				<Minaret x={1000} y={92} />
				{HOUSES.map(([x, y, w, h], index) => (
					<MudHouse h={h} key={x} lit={index % 4 === 1} w={w} x={x} y={y} />
				))}
				<path
					d="M500 330h200l20-6h160l30 8h200l40-6h180"
					fill="none"
					stroke="var(--ins-terrace)"
					strokeWidth="6"
				/>
				<circle
					className="game-pulse"
					cx="1170"
					cy="252"
					fill="var(--ins-fire-halo)"
					r="26"
				/>
				<path d="M1156 258l8-18 6 10 6-14 8 22z" fill="var(--ins-fire)" />
				<g className="game-drift" fill="var(--ins-smoke)">
					{SMOKE.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={y} r={r} />
					))}
				</g>

				{/* Power lines across the valley. */}
				<PowerLine
					poles={[
						[240, 270],
						[560, 256],
						[880, 262],
						[1260, 258],
						[1580, 268],
					]}
				/>

				{/* The compound wall, its painted gate, the dusty road. */}
				<path
					d="M0 400v-50l60-2 4-6h70l6 6h180l4 4h300V400zM860 400v-48h200l6-4h120l4 4h200l6-6h80l4 6h120v48z"
					fill="var(--ins-wall)"
				/>
				<path
					d="M0 360h624M860 362h740"
					stroke="var(--ins-wall-shade)"
					strokeWidth="4"
				/>
				<path
					d="M624 400v-66h16v66zM844 400v-66h16v66z"
					fill="var(--ins-wall-shade)"
				/>
				<path d="M640 400v-58h204v58z" fill="var(--ins-gate)" />
				<path
					d="M660 400v-50M684 400v-50M708 400v-50M732 400v-50M752 400v-58M772 400v-50M796 400v-50M820 400v-50M640 362h204"
					stroke="var(--ins-gate-dark)"
					strokeWidth="3"
				/>
				<path d="M0 400h1600v40H0z" fill="var(--ins-road)" />
				<path
					d="M40 420h120M300 428h200M700 418h160M1000 430h180M1360 420h140"
					stroke="var(--ins-road-dark)"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* Up front: rubble, a burnt-out car, a dry tree and a pole. */}
				<path d={RUBBLE} fill="var(--ins-rubble)" />
				<Wreck x={1150} y={420} />
				<path
					d="M96 440V330M96 360l-30-30M96 344l26-34M70 332l-14 4M120 312l12-8"
					stroke="var(--ins-front)"
					strokeLinecap="round"
					strokeWidth="7"
				/>
				<path
					d="M0 440v-14c60-8 120-8 200-2s160 6 220 16zM1360 440c60-14 140-20 240-16v16z"
					fill="var(--ins-front)"
				/>
				<path
					d="M1524 440V300M1498 308h52"
					stroke="var(--ins-front)"
					strokeWidth="7"
				/>
			</svg>
		</>
	);
}
