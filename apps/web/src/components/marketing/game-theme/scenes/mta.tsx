import {
	Checkpoint,
	Lowrider,
	MuscleCar,
	Palm,
	Skyline,
	v,
} from "./mta-parts";

/**
 * The backdrop of the Multi Theft Auto page: an original flat illustration
 * of a sun-baked West Coast city with a race on. A muscle car leaps off a
 * ramp toward a glowing race checkpoint on the boulevard; downtown towers
 * rise behind an elevated freeway full of traffic, purple hills and a radio
 * mast lie beyond, palms line the street, a stunt plane loops overhead and a
 * lowrider waits at the kerb. Colours are CSS variables (`--mta-*` in
 * themes/mta.css): a hazy golden afternoon, and a magenta dusk with the
 * city, the freeway and the street lamps lit.
 */

const STARS = Array.from({ length: 30 }, (_, index) => {
	const x = 620 + ((index * 163) % 960);
	const y = 8 + ((index * 59) % 120);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const HILLS =
	"M0 304V236Q160 196 300 220T600 206T900 226T1200 194T1600 222V304z";
const PILLARS = Array.from(
	{ length: 14 },
	(_, index) => `M${40 + index * 120} 360v-46h16v46z`
).join("");
const SHOPS =
	"M0 362v-30h150v-8h90v38zM300 362v-24h120v24zM660 362v-34h140v34zM980 362v-26h110v-8h60v34zM1250 362v-30h130v30z";
const TRAFFIC = [70, 230, 420, 610, 1130, 1290, 1480]
	.map((x) => `M${x} 302v-8l8-2 6-6h18l6 6 10 2v8z`)
	.join("");
const TRAFFIC_LIGHTS = [70, 230, 420, 610, 1130, 1290, 1480]
	.map((x) => `M${x} 296h4v3h-4zM${x + 44} 296h4v3h-4z`)
	.join("");
const FENCE = Array.from({ length: 16 }, (_, index) => {
	const x = 40 + index * 24;
	return `M${x} 318l42 42M${x + 42} 318l-42 42`;
}).join("");
const DASHES = Array.from(
	{ length: 20 },
	(_, index) => `M${index * 84} 410h44v4h-44z`
).join("");

export function MtaScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill={v("star")} />
				<circle cx="1210" cy="170" fill={v("sun-halo")} r="104" />
				<circle cx="1210" cy="170" fill={v("sun")} r="62" />
				<g fill={v("cloud")}>
					<rect height="8" rx="4" width="320" x="660" y="96" />
					<rect height="6" rx="3" width="200" x="1180" y="70" />
					<rect height="8" rx="4" width="260" x="1260" y="140" />
				</g>
				<g className="game-drift" fill={v("plane")}>
					<path d="M1040 58h46l8-6h6l-4 10h-56zM1060 50h10l6 16h-10zM1046 54l-6-8h5l6 8z" />
					<path d="M1110 62h70v3h-70z" opacity="0.6" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The hills and the radio mast. */}
				<path d={HILLS} fill={v("hill")} />
				<path
					d="M1380 214l14-96h4l14 96zM1386 180h20M1383 200h26"
					fill="none"
					stroke={v("mast")}
					strokeWidth="3"
				/>
				<circle cx="1396" cy="116" fill={v("mast-light")} r="4" />

				{/* Downtown, then the freeway on its pillars with traffic. */}
				<Skyline />
				<path d="M0 362V304h1600v58z" fill={v("lot")} />
				<path d={SHOPS} fill={v("shop")} />
				<path d={PILLARS} fill={v("pillar")} />
				<path d="M0 314h1600v-12h-1600z" fill={v("freeway")} />
				<path d="M0 318h1600v-4h-1600z" fill={v("freeway-shadow")} />
				<path d={TRAFFIC} fill={v("traffic")} />
				<path d={TRAFFIC_LIGHTS} fill={v("traffic-light")} />

				{/* Far palms, the chain-link fence and the pavement. */}
				<Palm fill={v("palm-far")} h={190} lean={10} x={470} />
				<Palm fill={v("palm-far")} h={230} lean={-8} x={1120} />
				<Palm fill={v("palm-far")} h={170} lean={6} x={1520} />
				<path
					d={FENCE}
					fill="none"
					stroke={v("fence")}
					strokeWidth="2"
				/>
				<path d="M40 362v-46h4v46zM232 362v-46h4v46zM424 362v-46h4v46z" fill={v("fence")} />
				<path d="M0 380h1600v-20h-1600z" fill={v("sidewalk")} />
				<path d="M0 440h1600v-60h-1600z" fill={v("road")} />
				<path d={DASHES} fill={v("road-line")} />

				{/* The stunt: the ramp, the car in the air and the checkpoint. */}
				<path d="M540 392l150-58v58z" fill={v("ramp")} />
				<path
					d="M570 392l18-7v7zM612 392l18-7v7zM654 392l18-7v7zM540 392h150v6h-150z"
					fill={v("ramp-stripe")}
				/>
				<path
					d="M620 270h70M600 290h80M640 310h50"
					stroke={v("speed")}
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<MuscleCar transform="translate(720 282) rotate(-10)" />
				<Checkpoint />
				<MuscleCar transform="translate(330 414) scale(0.9)" />

				{/* Up front: palms, a street lamp, a hydrant and the lowrider. */}
				<g className="game-hero-only">
					<Palm fill={v("palm")} h={210} lean={18} x={120} />
				</g>
				<Palm fill={v("palm")} h={330} lean={-24} x={1560} />
				<path d="M1108 380V206h6v174zM1114 206h40v6h-40z" fill={v("pole")} />
				<path d="M1144 212h28v8h-28z" fill={v("lamp")} />
				<ellipse cx="1158" cy="250" fill={v("lamp-halo")} rx="44" ry="40" />
				<path d="M1078 380v-22h14v22zM1074 362h22v6h-22z" fill={v("hydrant")} />
				<Lowrider />
			</svg>
		</>
	);
}
