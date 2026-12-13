import { Casemate, Craft, Hedgehog, Pillbox, Stake } from "./dod-parts";

/**
 * The backdrop of the Day of Defeat page: an original flat illustration of a
 * Normandy shore seen from the water. A grassy bluff runs across the picture
 * with a casemate and pillboxes set into it, a gully and a village with a
 * broken steeple behind; below it the shingle, a line of wire and the beach
 * obstacles, then the grey sea with two landing craft heading in. Colours are
 * CSS variables (`--dod-*` in themes/dod.css): an overcast morning, and the
 * hour before dawn with the slits lit and a flare over the beach.
 */

const STARS = Array.from({ length: 36 }, (_, index) => ({
	r: index % 5 === 0 ? 1.5 : 1,
	x: (index * 433 + 61) % 1600,
	y: 8 + ((index * 151) % 190),
}));

const BLUFF = [
	[0, 262],
	[70, 256],
	[150, 250],
	[230, 246],
	[300, 240],
	[360, 246],
	[420, 264],
	[470, 272],
	[520, 262],
	[580, 242],
	[660, 228],
	[760, 222],
	[880, 220],
	[980, 226],
	[1080, 232],
	[1180, 228],
	[1280, 236],
	[1380, 232],
	[1480, 240],
	[1600, 236],
];

function bluff(drop: number) {
	const top = BLUFF.map(([x, y]) => `L${x} ${y + drop}`).join("");
	return `M0 440${top}V440z`;
}

function coils(from: number, to: number) {
	const count = Math.floor((to - from) / 13);
	return Array.from({ length: count }, (_, index) => {
		const x = from + index * 13;
		return `M${x - 6} 298a6 6 0 1 0 12 0a6 6 0 1 0-12 0`;
	}).join("");
}

const WIRE = coils(40, 360) + coils(540, 1260) + coils(1340, 1580);
const HEDGEHOGS = [
	[160, 312, 10],
	[320, 322, 12],
	[560, 318, 12],
	[650, 328, 13],
	[760, 312, 10],
	[880, 330, 14],
	[1000, 318, 11],
	[1180, 326, 13],
	[1300, 314, 10],
	[1460, 322, 12],
];
const STAKES = [
	[400, 310],
	[600, 312],
	[930, 316],
	[1060, 330],
	[1240, 308],
	[1520, 312],
];

export function DodScene() {
	return (
		<>
			{/* Stars, low cloud and a flare hanging over the beach. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--dod-star)">
					{STARS.map(({ r, x, y }) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<path
					d="M760 150h260M820 166h160M1240 70h240M1300 86h120M620 196h140"
					stroke="var(--dod-cloud)"
					strokeLinecap="round"
					strokeWidth="12"
				/>
				<path
					d="M880 250c10-60 30-120 48-172"
					fill="none"
					stroke="var(--dod-flare-trail)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<g className="game-pulse">
					<circle cx="930" cy="70" fill="var(--dod-flare-halo)" r="46" />
					<circle cx="930" cy="70" fill="var(--dod-flare)" r="6" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<g className="game-hero-only">
					<circle cx="1180" cy="120" fill="var(--dod-sun-halo)" r="60" />
					<circle cx="1180" cy="120" fill="var(--dod-sun)" r="30" />
					<g fill="var(--dod-sun-mark)">
						<circle cx="1170" cy="112" r="5" />
						<circle cx="1190" cy="128" r="6" />
					</g>
				</g>

				{/* The fields inland, and the village with its broken steeple. */}
				<path
					d="M0 440V214l120-6 140 4 140-8 140 4 140-8 140 4 140-8 140 6 140-6 140 8 120-6 100 6V440z"
					fill="var(--dod-ridge)"
				/>
				<path
					d="M1300 206v-12l10-8 10 8v12zM1330 206v-12h22v12zM1380 206v-18h30v18zM1410 206v-46l5-6 4 5 5-12 5 9 5-4v54zM1462 204v-14l12-9 12 9v14z"
					fill="var(--dod-village)"
				/>

				{/* The bluff, its grass, a gully, a trench and the guns. */}
				<path d={bluff(0)} fill="var(--dod-grass)" />
				<path d={bluff(10)} fill="var(--dod-bluff)" />
				<path
					d="M420 276l30 22M520 274l-24 24M640 250l-20 30M1010 246l16 32M1330 250l-12 30"
					stroke="var(--dod-bluff-dark)"
					strokeLinecap="round"
					strokeWidth="6"
				/>
				<path
					d="M600 246l20 4 24-4 22 4 24-4M940 238l22 4 24-4 22 4 24-4"
					fill="none"
					stroke="var(--dod-bluff-dark)"
					strokeLinejoin="round"
					strokeWidth="4"
				/>
				<Pillbox x={250} y={270} />
				<Casemate x={744} y={232} />
				<Pillbox x={1110} y={262} />

				{/* The shingle, the wire and the beach obstacles. */}
				<path
					d="M0 440V290c200-6 400 4 600-2s500-6 700 0 240 4 300 2V440z"
					fill="var(--dod-sand)"
				/>
				<path
					d="M0 292c200-6 400 4 600-2s500-6 700 0 240 4 300 2"
					fill="none"
					stroke="var(--dod-shingle)"
					strokeWidth="8"
				/>
				<path
					d="M0 440V316c260-4 520 4 800 0s540-4 800 0V440z"
					fill="var(--dod-sand-wet)"
				/>
				<path d={WIRE} fill="none" stroke="var(--dod-wire)" strokeWidth="2" />
				{STAKES.map(([x, y]) => (
					<Stake key={x} x={x} y={y} />
				))}
				{HEDGEHOGS.map(([x, y, size]) => (
					<Hedgehog key={x} size={size} stroke="var(--dod-steel)" x={x} y={y} />
				))}

				{/* The sea, its surf and two landing craft running in. */}
				<path
					d="M0 440V336c180 4 360-4 540 0s380 4 560 0 340-4 500 0V440z"
					fill="var(--dod-sea)"
				/>
				<path
					d="M0 337c180 4 360-4 540 0s380 4 560 0 340-4 500 0"
					fill="none"
					stroke="var(--dod-foam)"
					strokeWidth="4"
				/>
				<g className="game-drift">
					<path
						d="M60 356h90M260 372h60M420 360h70M700 380h80M840 362h60M1160 372h90M1330 358h70M1480 380h70M200 396h80M980 398h60"
						stroke="var(--dod-wave)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
				</g>
				<Craft flip={false} scale={0.7} x={560} y={372} />
				<Craft flip scale={1.2} x={1080} y={416} />

				{/* Up front: the swell and two obstacles in the shallows. */}
				<path
					d="M0 440V420c140-6 280 4 420 0s300-6 440-2 300 6 440 2 200-4 300-2V440z"
					fill="var(--dod-sea-dark)"
				/>
				<Hedgehog size={30} stroke="var(--dod-front)" x={150} y={436} />
				<Hedgehog size={24} stroke="var(--dod-front)" x={1450} y={432} />
			</svg>
		</>
	);
}
