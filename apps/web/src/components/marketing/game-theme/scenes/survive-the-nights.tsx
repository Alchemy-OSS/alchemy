import {
	forest,
	Pickup,
	PowerStation,
	pine,
	pineSnow,
	Shambler,
	Trailer,
	v,
	Yard,
} from "./survive-the-nights-parts";

/**
 * The backdrop of the Survive the Nights page: an original flat illustration
 * of a winter clearing. A snowed-in trailer stands in the middle of a pine
 * forest with its yard made ready: a boarded window, a generator, a
 * floodlight on a wooden pole, a woodpile, a burning barrel and an old
 * pickup by a frozen lake. Across the ice a power station and its pylons
 * stand under red warning lights, and after dark figures shamble out of the
 * trees. Colours are CSS variables (`--survive-the-nights-*` in
 * themes/survive-the-nights.css): an overcast snowy day, and a blue-black
 * night lit by the floodlight, the windows and the fire.
 */

const STARS = Array.from({ length: 26 }, (_, index) => {
	const x = 620 + ((index * 149) % 960);
	const y = 8 + ((index * 47) % 120);
	return `M${x} ${y}h2v2h-2z`;
}).join("");
const RIDGE =
	"M0 300V262Q120 236 260 248T520 238T800 252T1100 232T1360 246T1600 236V300z";
const FAR_PINES = forest(0, 1640, 26, 304, 54, false);
const MID_LEFT = forest(-20, 560, 38, 330, 120, false);
const MID_LEFT_SNOW = forest(-20, 560, 38, 330, 120, true);
const MID_RIGHT = forest(1380, 1640, 40, 312, 92, false);
const CRACKS =
	"M900 314l40 6 30-4M1060 322l50-8 40 6M1240 312l36 8M1380 326l60-8 30 4";
const FLAKES = Array.from({ length: 70 }, (_, index) => {
	const x = (index * 233) % 1600;
	const y = 10 + ((index * 97) % 400);
	return `M${x} ${y}h${index % 3 === 0 ? 4 : 3}v${index % 3 === 0 ? 4 : 3}h${index % 3 === 0 ? -4 : -3}z`;
}).join("");
const TRACKS = Array.from({ length: 9 }, (_, index) => {
	const x = 700 + index * 16 - index * index;
	const y = 372 + index * 7;
	return `M${x + (index % 2) * 10} ${y}h6v3h-6z`;
}).join("");

export function SurviveTheNightsScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill={v("star")} />
				<circle cx="1390" cy="92" fill={v("sun-halo")} r="70" />
				<circle cx="1390" cy="92" fill={v("sun")} r="34" />
				<g fill={v("cloud")}>
					<rect height="26" rx="13" width="420" x="700" y="40" />
					<rect height="20" rx="10" width="300" x="1240" y="128" />
					<rect height="18" rx="9" width="260" x="880" y="150" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far ridge, its pines, the power station and the ice. */}
				<path d={RIDGE} fill={v("ridge")} />
				<path d={FAR_PINES} fill={v("pine-far")} />
				<PowerStation />
				<path d="M0 340V300h1600v40z" fill={v("snow-far")} />
				<path d="M880 334q-20-18 30-30h690v30z" fill={v("ice")} />
				<path
					d="M960 310h120v3h-120zM1200 318h160v3h-160z"
					fill={v("ice-shine")}
				/>
				<path
					d={CRACKS}
					fill="none"
					stroke={v("ice-crack")}
					strokeWidth="2"
				/>

				{/* The tree lines either side and the shamblers leaving them. */}
				<path d={MID_RIGHT} fill={v("pine-mid")} />
				<path d={MID_LEFT} fill={v("pine-mid")} />
				<path d={MID_LEFT_SNOW} fill={v("pine-snow")} />
				<path
					d="M0 440V336q200-10 420 2t440-4q300-6 740 6v100z"
					fill={v("snow")}
				/>
				<Shambler base={346} x={250} />
				<Shambler base={344} x={300} />
				<Shambler base={340} x={1440} />

				{/* The barricade, the yard and the trailer. */}
				<path
					d="M330 372v-44h6v44zM404 372v-44h6v44zM324 340l92 10v8l-92-10zM324 360l92-16v8l-92 16z"
					fill={v("plank")}
				/>
				<Yard />
				<Trailer />
				<Pickup />

				{/* Snow banks, tracks, falling snow and dark pines framing. */}
				<path
					d="M0 440V404q120-24 260-8t260 10q140 6 260-8t300 6q200 10 520-12v48z"
					fill={v("snow-shade")}
				/>
				<path
					d="M0 440V414q140-20 300-6t300 8q200 4 380-6t340 4q160 6 280-10v36z"
					fill={v("snow-near")}
				/>
				<path d={TRACKS} fill={v("snow-shade")} />
				<path className="game-drift" d={FLAKES} fill={v("snowflake")} />
				<g className="game-hero-only" fill={v("frame")}>
					<path d={pine(40, 450, 300)} />
					<path d={pine(126, 450, 210)} />
				</g>
				<path d={pine(1492, 450, 230)} fill={v("frame")} />
				<path d={pine(1566, 450, 300)} fill={v("frame")} />
				<path
					d={`${pineSnow(1492, 450, 230)}${pineSnow(1566, 450, 300)}`}
					fill={v("pine-snow")}
				/>
			</svg>
		</>
	);
}
