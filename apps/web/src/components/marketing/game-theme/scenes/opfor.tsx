/**
 * The backdrop of the Half-Life: Opposing Force page: an original flat
 * illustration of a marine camp on the desert edge of the research facility.
 * Two tiltrotors hover over the canyon, the facility's hangars, dish and water
 * tower sit behind a perimeter fence, and in the camp stand a command tent and
 * a smaller one, supply boxes, a field radio, a camouflage net, a cargo truck
 * and a guyed antenna mast, with coils of wire up front. Colours are CSS
 * variables (`--opfor-*` in themes/opfor.css): a dusty afternoon, and at night
 * the green of night-vision goggles with the tents lit from inside.
 */

import {
	AmmoBox,
	AntennaMast,
	CamoNet,
	Jerrycan,
	Tent,
	Tiltrotor,
	Truck,
} from "./opfor-parts";

const STARS = Array.from({ length: 52 }, (_, index) => {
	const x = (index * 173 + 29) % 1600;
	const y = 10 + ((index * 61) % 220);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Fence posts and their mesh, along the perimeter. */
const FENCE_POSTS = Array.from(
	{ length: 33 },
	(_, index) => `M${index * 50} 336v-44l8-8`
).join("");
const FENCE_MESH = Array.from({ length: 134 }, (_, index) => {
	const x = index * 12;
	return `M${x} 336l36-36M${x + 36} 336l-36-36`;
}).join("");

/** Coils of razor wire across the front. */
const WIRE = Array.from({ length: 34 }, (_, index) => {
	const x = index * 48;
	return `M${x} 404a24 18 0 1 1 48 0a24 18 0 1 1-48 0`;
}).join("");

const SAGE: [number, number][] = [
	[30, 412],
	[210, 418],
	[470, 414],
	[860, 418],
	[1120, 414],
	[1350, 418],
	[1560, 412],
];

export function OpforScene() {
	return (
		<>
			{/* Stars and dust in the high air, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--opfor-star)" />
				<g fill="var(--opfor-dust)">
					<rect height="10" rx="5" width="320" x="980" y="70" />
					<rect height="8" rx="4" width="200" x="1300" y="132" />
					<rect height="8" rx="4" width="240" x="760" y="182" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* A hazy sun or a moon over the canyon. */}
				<g className="game-hero-only">
					<circle cx="1250" cy="196" fill="var(--opfor-halo)" r="96" />
					<circle cx="1250" cy="196" fill="var(--opfor-sun)" r="56" />
				</g>
				<g fill="var(--opfor-dust)">
					<rect height="8" rx="4" width="260" x="1120" y="214" />
					<rect height="6" rx="3" width="180" x="320" y="232" />
				</g>

				{/* Mesas with banded rock, far and nearer. */}
				<path
					d="M0 300V252l60-6 30-24h120l20 30h80l40-20 60 4 30 18h120l30-48h140l24 44h96l30-64h160l26 60h80l20-30h130l30 34h94l30-54h110l40 34V300z"
					fill="var(--opfor-mesa-far)"
				/>
				<path
					d="M590 222h140M884 200h160M1170 230h130M1454 210h110M100 236h100"
					stroke="var(--opfor-mesa-band)"
					strokeWidth="5"
				/>
				<path
					d="M0 312V276l120-8 80 10 140-14 70 12 160-6 120 10 140-12 130 14 150-10 90 8 160-12 90 8 150-4V312z"
					fill="var(--opfor-mesa)"
				/>

				{/* The facility beyond the fence: hangars, a dish, a water tower. */}
				<g fill="var(--opfor-facility)">
					<path d="M960 300v-26q40-22 80 0v26zM1050 300v-20q30-16 60 0v20zM1130 300v-30h70v30z" />
					<path d="M1220 300v-10l14-34 14 34v10z" />
					<path d="M1256 262h40v-20h-40zM1260 300l6-38h3l-6 38zM1292 300l-6-38h-3l6 38z" />
				</g>
				<path
					d="M1210 248q24 6 48-14"
					fill="none"
					stroke="var(--opfor-facility)"
					strokeWidth="6"
				/>
				<circle
					className="game-pulse"
					cx="1276"
					cy="238"
					fill="var(--opfor-beacon)"
					r="3"
				/>

				{/* The tiltrotors. */}
				<Tiltrotor scale={0.42} x={1360} y={112} />
				<g className="game-drift">
					<Tiltrotor x={820} y={150} />
				</g>

				{/* The perimeter fence. */}
				<path
					d={FENCE_MESH}
					opacity="0.45"
					stroke="var(--opfor-fence)"
					strokeWidth="1.2"
				/>
				<path
					d={`${FENCE_POSTS}M0 300h1600M0 290h1600`}
					fill="none"
					stroke="var(--opfor-fence)"
					strokeWidth="3"
				/>

				{/* The landing zone. */}
				<path
					d="M0 440V336l160-4 200 6 180-4 220 4 200-4 200 6 220-4 220 2V440z"
					fill="var(--opfor-ground)"
				/>
				<path
					d="M560 352h300l60 30H500zM1040 344l140 2-40 14zM120 346l130 4-60 10z"
					fill="var(--opfor-ground-light)"
				/>

				<AntennaMast x={1480} />
				<CamoNet x={240} />
				<AmmoBox x={300} y={372} />
				<AmmoBox scale={0.85} x={350} y={372} />
				<Jerrycan x={404} y={372} />

				{/* The command tent and its field radio. */}
				<Tent x={668} />
				<Tent scale={0.72} x={1330} />
				<g>
					<path d="M770 374v-30h28v30z" fill="var(--opfor-olive-dark)" />
					<path d="M774 352h20v6h-20z" fill="var(--opfor-olive)" />
					<path d="M792 344l14-72" stroke="var(--opfor-gun)" strokeWidth="2" />
					<path d="M777 347h4v4h-4z" fill="var(--opfor-beacon)" />
				</g>

				{/* Supplies by the truck. */}
				<AmmoBox x={860} y={378} />
				<AmmoBox x={906} y={378} />
				<AmmoBox scale={0.9} x={880} y={354} />
				<Jerrycan x={958} y={378} />
				<Jerrycan x={982} y={380} />
				<Truck x={1060} />

				{/* A flare burning on the ground. */}
				<g>
					<circle cx="1010" cy="396" fill="var(--opfor-flare-halo)" r="34" />
					<path
						d="M1004 398l12-4"
						stroke="var(--opfor-flare)"
						strokeWidth="4"
					/>
					<g className="game-drift" fill="var(--opfor-smoke)">
						<circle cx="1018" cy="380" r="6" />
						<circle cx="1026" cy="362" r="9" />
						<circle cx="1038" cy="340" r="12" />
					</g>
				</g>

				{/* Up front: rock, sage and coils of wire. */}
				<g fill="var(--opfor-front)">
					<path d="M0 440V414l140-6 160 8 180-6 160 6 180-4 160 6 180-6 140 4 160-4 140 4V440z" />
					<path d="M90 414l16-24 30-6 22 14 8 16zM1240 414l12-18 26-4 18 10 6 12zM620 414l8-12 22-4 14 8 4 8z" />
				</g>
				{SAGE.map(([x, y]) => (
					<path
						d="M-18 0q-4-14 6-16 2-10 12-8 10-4 14 6 10 2 8 18z"
						fill="var(--opfor-sage)"
						key={x}
						transform={`translate(${x} ${y})`}
					/>
				))}
				<path
					d={WIRE}
					fill="none"
					opacity="0.8"
					stroke="var(--opfor-wire)"
					strokeWidth="1.6"
				/>
				<path
					d="M520 420v-34M520 388h46v-22h-46z"
					fill="var(--opfor-sign)"
					stroke="var(--opfor-front)"
					strokeWidth="4"
				/>
			</svg>
		</>
	);
}
