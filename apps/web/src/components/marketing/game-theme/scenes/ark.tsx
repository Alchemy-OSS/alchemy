import {
	Fern,
	Flyer,
	Grazer,
	Hut,
	Obelisk,
	Palisade,
	Palm,
	SupplyDrop,
	stars,
} from "./ark-parts";

/**
 * The backdrop of the ARK page: an original flat illustration of a tropical
 * island shore. A smoking volcano and a snow-capped peak rise over the
 * jungle, three obelisks hang in the air sending beams of light up, a
 * long-necked grazer wades in the azure shallows, and on the beach stand a
 * thatched hut on stilts behind a palisade and a supply crate under its beam.
 * Colours are CSS variables (`--ark-*` in themes/ark.css): a bright tropical
 * morning, and a warm night when the obelisks and the hut glow.
 */

const HORIZON = 276;

const HIGH_STARS = stars(60, 11, 8, 430);
const LOW_STARS = stars(30, 29, 16, 230);

/** Round crowns of the jungle canopy behind the beach: x, y and radius. */
const CANOPY: [number, number, number][] = [
	[-10, 282, 46],
	[58, 268, 50],
	[132, 286, 40],
	[196, 274, 46],
	[262, 290, 36],
	[318, 284, 40],
	[384, 296, 32],
	[448, 300, 28],
	[1290, 300, 30],
	[1352, 286, 40],
	[1424, 272, 48],
	[1494, 282, 44],
	[1566, 266, 52],
];
const CANOPY_LIGHT: [number, number, number][] = [
	[48, 256, 26],
	[188, 262, 22],
	[310, 274, 18],
	[1416, 258, 24],
	[1556, 252, 26],
];

const NEAR_FERNS: [number, number, boolean][] = [
	[372, 384, false],
	[520, 380, true],
	[1036, 384, false],
	[1188, 386, true],
	[1404, 380, false],
];

export function ArkScene() {
	return (
		<>
			{/* Stars, high cloud and the flyers, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--ark-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--ark-cloud)">
					<rect height="12" rx="6" width="220" x="1000" y="70" />
					<rect height="8" rx="4" width="120" x="1060" y="88" />
					<rect height="10" rx="5" width="180" x="1340" y="150" />
					<rect height="7" rx="3.5" width="90" x="1300" y="166" />
				</g>
				<g className="game-drift">
					<Flyer x={1176} y={118} />
					<Flyer scale={0.7} x={1226} y={138} />
					<Flyer scale={0.55} x={1144} y={150} />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, cloud and the sun or the moon. */}
				<g fill="var(--ark-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g className="game-hero-only">
					<circle cx="1250" cy="146" fill="var(--ark-halo)" r="96" />
					<circle cx="1250" cy="146" fill="var(--ark-sun)" r="52" />
				</g>
				<g fill="var(--ark-cloud)">
					<rect height="10" rx="5" width="200" x="620" y="226" />
					<rect height="7" rx="3.5" width="110" x="680" y="240" />
					<rect height="9" rx="4.5" width="170" x="1120" y="210" />
				</g>

				{/* The volcano, smoking, and the snow peak beyond it. */}
				<path
					d="M1180 276l90-118 26-8 22 4 24-30 30 22 34-6 70 70 64 30 60 36z"
					fill="var(--ark-peak-far)"
				/>
				<path
					d="M1324 124l30 22 34-6 30 30-30-8-22 18-22-14-26 12-20-10z"
					fill="var(--ark-snow)"
				/>
				<path
					d="M860 276l120-90q20-20 40-4l12 10 18-8 128 92z"
					fill="var(--ark-peak)"
				/>
				<path
					d="M992 180l28-2 12 10-6 20-16-10-16 12z"
					fill="var(--ark-rock)"
				/>
				<path
					d="M1016 182l8 22-6 18 10 20"
					fill="none"
					stroke="var(--ark-lava)"
					strokeLinecap="round"
					strokeWidth="4"
				/>
				<g className="game-drift" fill="var(--ark-smoke)">
					<circle cx="1012" cy="160" r="12" />
					<circle cx="1026" cy="136" r="16" />
					<circle cx="1052" cy="112" r="20" />
					<circle cx="1090" cy="94" r="16" />
				</g>

				{/* Low green hills on the left. */}
				<path
					d="M0 276v-46l70-14 80 10 70-22 90 16 80 4 90 22 90 8 80 22z"
					fill="var(--ark-hill-far)"
				/>
				<path
					d="M380 276l60-26 70 4 60-18 80 14 70 6 90 20z"
					fill="var(--ark-hill)"
				/>

				{/* The obelisks, hanging over the island. */}
				<g className="game-pulse">
					<Obelisk scale={0.6} tone="red" x={662} y={200} />
					<Obelisk scale={0.9} tone="blue" x={826} y={170} />
					<Obelisk scale={0.62} tone="green" x={1488} y={150} />
				</g>

				{/* The sea, with light lying on it. */}
				<rect fill="var(--ark-sea)" height="80" width="1600" y={HORIZON} />
				<rect fill="var(--ark-sea-light)" height="5" width="1600" y={HORIZON} />
				<rect fill="var(--ark-shallow)" height="30" width="1600" y="320" />
				<path
					d="M300 292h40M420 304h28M560 290h46M700 298h30M1180 292h36M1330 302h50M1460 290h30"
					stroke="var(--ark-sea-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M1200 286h100M1220 296h64M1196 306h110M1230 316h40"
					stroke="var(--ark-glint)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* A rocky islet with a palm. */}
				<path
					d="M1090 300l12-30 26-12 30 8 14 22 6 12z"
					fill="var(--ark-rock)"
				/>
				<path d="M1128 258l30 8 14 22-24-10z" fill="var(--ark-rock-light)" />
				<Palm scale={0.55} x={1140} y={264} />

				{/* The grazer in the shallows, ripples round its legs. */}
				<Grazer x={984} y={330} />
				<path
					d="M930 330h28M968 332h34M1010 330h30M1038 334h24"
					stroke="var(--ark-foam)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* The jungle behind the beach. */}
				<g fill="var(--ark-jungle)">
					{CANOPY.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
					<path d="M0 350V280h480l30 70zM1280 350l20-60h300v60z" />
				</g>
				<g fill="var(--ark-jungle-light)">
					{CANOPY_LIGHT.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={x} r={r} />
					))}
				</g>
				<path
					d="M90 350l6-50M210 350l4-40M330 350l-4-36M1380 350l4-44M1500 350l-6-40"
					stroke="var(--ark-trunk-dark)"
					strokeWidth="6"
				/>

				{/* The beach. */}
				<path
					d="M0 440V346l120-6 160 8 180-4 160 6 200-4 180 6 200-6 180 4 220-6V440z"
					fill="var(--ark-foam)"
				/>
				<path
					d="M0 440V352l120-6 160 8 180-4 160 6 200-4 180 6 200-6 180 4 220-6V440z"
					fill="var(--ark-sand)"
				/>
				<path
					d="M60 372h40M240 380h60M760 384h50M900 376h40M1240 380h46M1500 372h40"
					stroke="var(--ark-sand-dark)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* Palms along the sand. */}
				<Palm scale={1.1} x={470} y={362} />
				<Palm flip scale={0.9} x={560} y={358} />
				<Palm flip scale={1.2} x={1270} y={364} />
				<Palm scale={0.85} x={1330} y={360} />

				{/* The camp: a palisade, the hut on stilts and its fire. */}
				<Palisade count={6} x={584} y={372} />
				<Hut x={720} y={372} />
				<g>
					<circle cx="830" cy="368" fill="var(--ark-fire-glow)" r="38" />
					<g className="game-drift" fill="var(--ark-smoke)">
						<circle cx="832" cy="338" r="5" />
						<circle cx="838" cy="320" r="7" />
						<circle cx="848" cy="300" r="9" />
					</g>
					<path
						d="M814 378l32-10M846 378l-32-10"
						stroke="var(--ark-wood-dark)"
						strokeLinecap="round"
						strokeWidth="5"
					/>
					<path
						d="M822 374c-4-10 4-14 4-24 8 6 6 12 8 16 2-4 2-8 2-10 6 6 8 12 4 18z"
						fill="var(--ark-fire)"
					/>
					<path
						d="M827 374c-2-6 2-8 3-12 4 4 5 8 3 12z"
						fill="var(--ark-fire-core)"
					/>
					<path
						d="M808 382l4-5 6 1 2 4zM840 382l3-5 7 1 3 4z"
						fill="var(--ark-rock)"
					/>
				</g>

				{/* A supply crate landed on the beach. */}
				<SupplyDrop x={1120} y={384} />

				{/* Ferns and stones on the sand. */}
				{NEAR_FERNS.map(([x, y, flip]) => (
					<Fern
						fill="var(--ark-fern)"
						flip={flip}
						key={x}
						scale={0.7}
						x={x}
						y={y}
					/>
				))}
				<g fill="var(--ark-rock)">
					<path d="M270 396l8-16 20-6 16 8 6 14z" />
					<path d="M930 398l6-12 16-4 12 6 4 10z" />
					<path d="M1450 396l8-14 18-4 14 8 4 10z" />
				</g>

				{/* Up front: dark leaves and the edge of the sand. */}
				<g fill="var(--ark-front)">
					<path d="M0 440V410l120-4 160 6 200-6 220 4 200-4 220 6 200-4 240 4 240-2V440z" />
				</g>
				<Fern fill="var(--ark-front)" scale={1.5} x={60} y={420} />
				<Fern fill="var(--ark-front)" flip scale={1.1} x={210} y={420} />
				<Fern fill="var(--ark-front)" scale={1.2} x={1430} y={420} />
				<Fern fill="var(--ark-front)" flip scale={1.6} x={1560} y={420} />
			</svg>
		</>
	);
}
