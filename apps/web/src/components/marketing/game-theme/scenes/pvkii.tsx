import { Castle, Galleon, Longship } from "./pvkii-parts";

/**
 * The backdrop of the Pirates, Vikings and Knights II page: an original flat
 * illustration of a tropical cove where the three sides meet. The knights'
 * castle holds the headland, the pirates' galleon lies at anchor and the
 * vikings' longship is run up on the sand, and on the beach between them sits
 * the booty: an open chest of gold, with powder kegs, a cannon, a sword in the
 * sand and a parrot on its perch. Colours are CSS variables (`--pk-*` in
 * themes/pvkii.css): a golden afternoon, and a moonlit night of torches.
 */

const STARS = Array.from({ length: 42 }, (_, index) => {
	const x = (index * 181) % 1600;
	const y = 10 + ((index * 59) % 160);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const GULL = "M-14-4q7-6 14 2 7-8 14-2-7-2-14 6-7-8-14-6z";
const GULLS: [number, number][] = [
	[980, 70],
	[1030, 96],
	[1360, 60],
	[1410, 84],
];

const COINS: [number, number][] = [
	[818, 398],
	[836, 404],
	[900, 400],
	[914, 406],
	[792, 410],
	[930, 412],
];

const FOAM =
	"M440 372q30-6 60 0t60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0 60 0";
const GLINTS =
	"M980 312h120M1004 322h72M1020 332h40M660 318h50M1180 316h60M1380 330h50M520 340h40";
const TUFTS =
	"M70 440l6-26 4 26zM84 440l10-30 2 30zM1480 440l6-28 4 28zM1494 440l10-22 2 22zM620 440l4-18 4 18z";

/** A palm: a curved trunk and a crown of fronds. */
function Palm({ top, x }: { top: [number, number]; x: number }) {
	const [cx, cy] = top;
	return (
		<g>
			<path
				d={`M${x - 8} 380Q${x} ${(cy + 380) / 2} ${cx - 4} ${cy}h8Q${x + 10} ${(cy + 380) / 2} ${x + 8} 380z`}
				fill="var(--pk-trunk)"
			/>
			<g fill="var(--pk-palm)">
				<path d={`M${cx} ${cy}q-40-22-78 4 40-12 78 0z`} />
				<path d={`M${cx} ${cy}q36-26 80 0-42-14-80 0z`} />
				<path d={`M${cx} ${cy}q-24-34-56-34 30 8 56 34z`} />
				<path d={`M${cx} ${cy}q20-36 58-30-34 4-58 30z`} />
			</g>
			<g fill="var(--pk-palm-dark)">
				<path d={`M${cx} ${cy}q-36 4-58 40 26-30 58-40z`} />
				<path d={`M${cx} ${cy}q40 2 62 38-28-30-62-38z`} />
			</g>
			<circle cx={cx - 4} cy={cy + 4} fill="var(--pk-chest-dark)" r="5" />
			<circle cx={cx + 5} cy={cy + 6} fill="var(--pk-chest-dark)" r="5" />
		</g>
	);
}

/** Stars at night, clouds and gulls by day. */
function Sky() {
	return (
		<svg
			aria-hidden
			className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
			preserveAspectRatio="xMidYMin slice"
			viewBox="0 0 1600 440"
		>
			<path d={STARS} fill="var(--pk-star)" />
			<g fill="var(--pk-cloud)">
				<rect height="22" rx="11" width="220" x="840" y="120" />
				<rect height="18" rx="9" width="120" x="900" y="104" />
				<rect height="20" rx="10" width="260" x="1280" y="150" />
				<rect height="16" rx="8" width="140" x="1340" y="136" />
			</g>
			<g className="game-drift" fill="var(--pk-gull)">
				{GULLS.map(([x, y]) => (
					<path d={GULL} key={x} transform={`translate(${x} ${y})`} />
				))}
			</g>
		</svg>
	);
}

/** The booty: an open chest of gold, kegs, a cannon, a sword and a parrot. */
function Booty() {
	return (
		<g>
			<circle
				className="game-pulse"
				cx="864"
				cy="386"
				fill="var(--pk-coin-glow)"
				r="54"
			/>
			<path d="M818 360l8-34h76l8 34z" fill="var(--pk-chest-dark)" />
			<path d="M824 352l6-22h68l6 22z" fill="var(--pk-chest)" />
			<path d="M822 360q42-26 84 0z" fill="var(--pk-coin)" />
			<path d="M816 396v-36h96v36z" fill="var(--pk-chest)" />
			<path
				d="M816 372h96M836 360v36M892 360v36"
				stroke="var(--pk-gold)"
				strokeWidth="4"
			/>
			<path d="M858 374h12v12h-12z" fill="var(--pk-iron)" />
			<g fill="var(--pk-coin)">
				{COINS.map(([x, y]) => (
					<ellipse cx={x} cy={y} key={`${x}-${y}`} rx="6" ry="3" />
				))}
			</g>

			<g fill="var(--pk-hull)">
				<rect height="34" rx="6" width="28" x="946" y="366" />
				<rect height="30" rx="6" width="26" x="978" y="370" />
				<rect height="28" rx="6" width="24" x="960" y="340" />
			</g>
			<path
				d="M946 376h28M946 390h28M978 380h26M978 392h26M960 350h24M960 360h24"
				stroke="var(--pk-iron)"
				strokeWidth="2.5"
			/>

			<path d="M648 372l84-18 4 14-84 16z" fill="var(--pk-iron)" />
			<path d="M640 370h14v16h-14z" fill="var(--pk-iron)" />
			<path d="M672 376h56l6 18h-66z" fill="var(--pk-hull-dark)" />
			<circle cx="686" cy="396" fill="var(--pk-hull)" r="10" />
			<circle cx="722" cy="396" fill="var(--pk-hull)" r="10" />
			<g fill="var(--pk-iron)">
				<circle cx="752" cy="396" r="7" />
				<circle cx="766" cy="400" r="7" />
				<circle cx="759" cy="388" r="7" />
			</g>

			<path d="M1026 404l-2-76h6l-2 76z" fill="var(--pk-cream)" />
			<path d="M1012 328h30v5h-30zM1024 310h6v18h-6z" fill="var(--pk-gold)" />
			<circle cx="1027" cy="308" fill="var(--pk-gold)" r="4" />

			<path d="M1066 404v-84h5v84zM1052 320h34v4h-34z" fill="var(--pk-mast)" />
			<path
				d="M1072 320q-4-16 4-26 10-6 14 4l8 2-8 4q2 10-4 16z"
				fill="var(--pk-parrot)"
			/>
			<path d="M1074 318l-10 24 14-18z" fill="var(--pk-parrot-wing)" />
			<path d="M1080 304q4-6 8-2l-4 4z" fill="var(--pk-cream)" />
		</g>
	);
}

export function PvkiiScene() {
	return (
		<>
			<Sky />
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sun going down over the water, or the moon. */}
				<circle cx="1040" cy="252" fill="var(--pk-halo)" r="140" />
				<circle cx="1040" cy="252" fill="var(--pk-sun)" r="58" />

				{/* Islands on the horizon, the sea and its glints. */}
				<path
					d="M1180 300l70-46 30 10 40-38 50 44 60 8 70 22zM1490 300q50-30 110-24v24z"
					fill="var(--pk-isle-far)"
				/>
				<path d="M560 300q40-26 100-20t50 20z" fill="var(--pk-isle-far)" />
				<rect fill="var(--pk-sea)" height="80" width="1600" y="300" />
				<rect fill="var(--pk-sea-light)" height="14" width="1600" y="300" />
				<path
					d={GLINTS}
					stroke="var(--pk-glint)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M1250 300l30-24 24 10 30-20 40 34z"
					fill="var(--pk-isle)"
				/>

				<Castle />
				<Galleon />

				{/* The beach, foam along the waterline. */}
				<path
					d="M440 440V372q300-20 600-14t560 6V440z"
					fill="var(--pk-sand)"
				/>
				<g className="game-drift">
					<path
						d={FOAM}
						fill="none"
						stroke="var(--pk-foam)"
						strokeLinecap="round"
						strokeWidth="4"
						transform="translate(0 -12)"
					/>
				</g>
				<path
					d="M440 386q300-18 600-12t560 6"
					fill="none"
					stroke="var(--pk-sand-light)"
					strokeWidth="6"
				/>

				<Longship />
				<Palm top={[566, 226]} x={520} />
				<Palm top={[1486, 190]} x={1530} />
				<Booty />

				{/* Up front: dunes, rocks, an anchor half buried and beach grass. */}
				<path
					d="M0 440v-36q160-24 340-6t300 4 320-6 340 4 300-10v50z"
					fill="var(--pk-sand-dark)"
				/>
				<path
					d="M0 440v-58l40-10 50 14 30 30 10 24zM1530 440l12-36 30-12 28 6v42z"
					fill="var(--pk-front)"
				/>
				<path
					d="M326 420v-38M312 388h28M306 418q20 16 40 0"
					fill="none"
					stroke="var(--pk-iron)"
					strokeLinecap="round"
					strokeWidth="6"
				/>
				<circle
					cx="326"
					cy="376"
					fill="none"
					r="7"
					stroke="var(--pk-iron)"
					strokeWidth="4"
				/>
				<path d={TUFTS} fill="var(--pk-grass)" />
			</svg>
		</>
	);
}
