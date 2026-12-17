/**
 * The backdrop of the Pre-Fortress 2 page: an original flat illustration of a
 * military compound in the grim, realistic look of the early concept art,
 * long before the cartoon. A plant smokes under the mountains and a radio mast
 * blinks; a ribbed hangar, a bunker behind sandbags and a watchtower stand
 * inside a barbed-wire fence. Up front an armoured car rolls along the dirt
 * track past rusted drums, a dropped grenade and scattered caltrops. Colours
 * are CSS variables (`--pf2-*` in themes/pf2.css): a hazy khaki day, and an
 * olive-black night with the slits lit and the searchlight on.
 */

import {
	ArmouredCar,
	Bunker,
	caltrop,
	Grenade,
	Hangar,
	Mast,
	Plant,
	sandbags,
	Watchtower,
} from "./pf2-parts";

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = (index * 173 + 89) % 1600;
	const y = 14 + ((index * 59) % 190);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const RIDGE_FAR =
	"M0 300L80 250L150 270L240 220L330 258L420 230L520 262L600 236L700 268L790 226L880 252L980 214L1080 248L1180 222L1280 256L1380 230L1480 262L1560 240L1600 252V340H0z";
const RIDGE =
	"M0 340V318L120 300L260 318L400 296L560 322L720 304L880 320L1040 300L1200 318L1360 298L1500 316L1600 306V340z";

/** Fence posts every 64, with three strands and a barbed top. */
const FENCE_POSTS = Array.from(
	{ length: 26 },
	(_, index) => `M${index * 64} 380v-42h4v42z`
).join("");
const BARBS = Array.from(
	{ length: 80 },
	(_, index) => `M${index * 20 + 6} 336l4 4m0-4l-4 4`
).join("");

const CALTROPS = [
	[260, 412],
	[318, 420],
	[372, 408],
	[640, 418],
	[702, 410],
	[1420, 422],
]
	.map(([x, y]) => caltrop(x, y))
	.join("");

const DRUMS = [470, 504, 487];
const DRUM_RIBS = "M470 406h30M470 420h30M504 406h30M504 420h30";

export function Pf2Scene() {
	return (
		<>
			{/* Stars, a sun behind the haze, cloud and a transport plane. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--pf2-star)" />
				<circle cx="1220" cy="100" fill="var(--pf2-sun-halo)" r="70" />
				<circle cx="1220" cy="100" fill="var(--pf2-sun)" r="34" />
				<g fill="var(--pf2-cloud)">
					<rect height="12" rx="6" width="420" x="760" y="122" />
					<rect height="10" rx="5" width="260" x="1060" y="146" />
					<rect height="12" rx="6" width="300" x="1300" y="60" />
				</g>
				<g className="game-drift game-hero-only" fill="var(--pf2-plane)">
					<path d="M900 64h96l18 4-18 5h-96l-8-4zM904 64l-10-16h8l14 16zM930 68h48v3h-48z" />
					<path d="M944 64h6v-4h-6zM968 64h6v-4h-6z" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Mountains, the plant and the mast in the haze. */}
				<path d={RIDGE_FAR} fill="var(--pf2-ridge-far)" />
				<Plant />
				<Mast />
				<path d={RIDGE} fill="var(--pf2-ridge)" />
				<rect fill="var(--pf2-haze)" height="44" width="1600" y="296" />

				{/* The compound: ground, hangar, bunker and watchtower. */}
				<path d="M0 336h1600v104H0z" fill="var(--pf2-ground)" />
				<path d="M0 352h1600v8H0z" fill="var(--pf2-ground-dark)" />
				<g fill="var(--pf2-lit-halo)">
					<ellipse cx="240" cy="358" rx="90" ry="10" />
					<ellipse cx="768" cy="358" rx="110" ry="10" />
				</g>
				<Hangar />
				<Bunker />
				<Watchtower x={1400} />

				{/* The fence round it, posts, strands and barbs. */}
				<path d={FENCE_POSTS} fill="var(--pf2-fence)" />
				<path
					d="M0 346h1600M0 360h1600M0 372h1600"
					opacity="0.7"
					stroke="var(--pf2-fence)"
					strokeWidth="1.5"
				/>
				<path d={BARBS} stroke="var(--pf2-fence)" strokeWidth="1.5" />

				{/* The dirt track and the armoured car on it. */}
				<path
					d="M0 386q400-10 800 0t800 0v30q-400-10-800 0T0 416z"
					fill="var(--pf2-road)"
				/>
				<path
					d="M0 398q400-10 800 0t800 0M0 408q400-10 800 0t800 0"
					fill="none"
					stroke="var(--pf2-rut)"
					strokeWidth="2"
				/>
				<ArmouredCar x={1120} y={410} />

				{/* Up front: sandbags, rusted drums, caltrops and a grenade. */}
				<path d={sandbags(20, 440, 7)} fill="var(--pf2-sandbag)" />
				<path d={sandbags(32, 420, 6)} fill="var(--pf2-sandbag-dark)" />
				{DRUMS.map((x, index) => (
					<rect
						fill="var(--pf2-rust)"
						height="40"
						key={x}
						rx="3"
						width="30"
						x={x}
						y={index === 2 ? 356 : 396}
					/>
				))}
				<path d={DRUM_RIBS} stroke="var(--pf2-front)" strokeWidth="2" />
				<path d={CALTROPS} fill="var(--pf2-caltrop)" />
				<Grenade x={600} y={432} />
				<path d="M1600 440v-36l-60-12-70 18-40 30z" fill="var(--pf2-front)" />
			</svg>
		</>
	);
}
