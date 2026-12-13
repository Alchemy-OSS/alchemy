import {
	Birch,
	Fern,
	Pickup,
	Pine,
	PoleSign,
	Pump,
	stars,
	Tuft,
	treeline,
	WaterTower,
} from "./vein-parts";

/**
 * The backdrop of the VEIN page: an original flat illustration of a forest
 * road in upstate New York, long after the end. A gas station stands
 * abandoned at the roadside: its canopy sags and sheds panels, vines climb
 * the pumps, the store is boarded up and its pole sign leans, blank. Power
 * lines run off through the spruce, a water tower stands above the trees and
 * an old pickup rusts on the verge. Colours are CSS variables (`--vn-*` in
 * themes/vein.css): an overcast grey day, and a night where one lamp under
 * the canopy still flickers.
 */

const HIGH_STARS = stars(54, 11, 8, 300);
const LOW_STARS = stars(26, 29, 14, 200);
const FAR_FOREST = treeline(266, 8, 24, 3);
const MID_FOREST = treeline(302, 20, 52, 9);

const POLES: [number, number][] = [
	[90, 222],
	[360, 212],
	[1240, 200],
	[1500, 210],
];
const WIRES =
	"M90 226Q225 246 360 216Q800 262 1240 204Q1370 228 1500 214M90 236Q225 256 360 226Q800 272 1240 214Q1370 238 1500 224";

const DOOR_RIBS = Array.from({ length: 8 }, (_, index) => 258 + index * 6)
	.map((y) => `M1036 ${y}h82`)
	.join("");
const DASHES = Array.from({ length: 20 }, (_, index) => 18 + index * 82)
	.filter((_, index) => index % 6 !== 4)
	.map((x) => `M${x} 386h42`)
	.join("");

const LOT_TUFTS: [number, number][] = [
	[560, 336],
	[656, 318],
	[692, 318],
	[760, 318],
	[792, 320],
	[1000, 334],
	[1150, 352],
	[470, 356],
];
const FRONT_TUFTS = [
	60, 170, 290, 420, 520, 640, 760, 900, 1010, 1120, 1260, 1360, 1480, 1570,
];

export function VeinScene() {
	return (
		<>
			{/* Stars, low cloud and crows, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--vn-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--vn-cloud)">
					<rect height="22" rx="11" width="420" x="900" y="70" />
					<rect height="14" rx="7" width="260" x="1220" y="120" />
					<rect height="16" rx="8" width="300" x="980" y="170" />
				</g>
				<path
					d="M1180 140q8-6 14 0q6-6 14 0M1236 118q6-5 11 0q5-5 11 0M1290 154q5-4 9 0q4-4 9 0"
					fill="none"
					stroke="var(--vn-crow)"
					strokeLinecap="round"
					strokeWidth="2.5"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, a pale disc behind the cloud deck. */}
				<g fill="var(--vn-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<circle cx="1010" cy="126" fill="var(--vn-halo)" r="64" />
				<circle cx="1010" cy="126" fill="var(--vn-moon)" r="26" />
				<g fill="var(--vn-cloud)">
					<rect height="18" rx="9" width="360" x="760" y="132" />
					<rect height="12" rx="6" width="200" x="1040" y="112" />
					<rect height="14" rx="7" width="300" x="380" y="206" />
					<rect height="16" rx="8" width="340" x="1180" y="190" />
				</g>
				<g fill="var(--vn-cloud-dark)">
					<rect height="10" rx="5" width="260" x="820" y="150" />
					<rect height="10" rx="5" width="220" x="1260" y="206" />
				</g>

				{/* Low hills, the far forest and a bank of mist. */}
				<path
					d="M0 300V244l120-14 160 10 200-16 180 8 220-20 200 12 180-16 200 14 140-8v86z"
					fill="var(--vn-ridge-far)"
				/>
				<path d={FAR_FOREST} fill="var(--vn-pine-far)" />
				<g className="game-drift" fill="var(--vn-fog)">
					<rect height="16" rx="8" width="520" x="140" y="256" />
					<rect height="14" rx="7" width="600" x="900" y="262" />
				</g>

				{/* The water tower, and the spruce along the road. */}
				<WaterTower x={1350} />
				<path d={MID_FOREST} fill="var(--vn-pine)" />
				<rect fill="var(--vn-ground)" height="140" width="1600" y="300" />

				{/* Power lines running off through the trees. */}
				<g fill="var(--vn-pole)">
					{POLES.map(([x, top]) => (
						<g key={x}>
							<rect height={306 - top} width="6" x={x - 3} y={top} />
							<rect height="4" width="34" x={x - 17} y={top + 6} />
						</g>
					))}
				</g>
				<path d={WIRES} fill="none" stroke="var(--vn-wire)" strokeWidth="1.5" />

				{/* Spruce saplings on the verge. */}
				<Pine scale={0.55} x={232} y={306} />
				<Pine scale={0.62} x={498} y={308} />
				<Pine scale={0.5} x={1290} y={306} />
				<Pine scale={0.6} x={1440} y={308} />

				{/* The forecourt: cracked concrete, oil stains and weeds. */}
				<path d="M440 318H1200l60 44H380z" fill="var(--vn-lot)" />
				<path
					d="M520 330l30 8 20-4M760 340l-24 14M980 326l26 10 14-6M1120 344l30 10M640 352l20-8"
					fill="none"
					stroke="var(--vn-lot-dark)"
					strokeWidth="2"
				/>
				<g fill="var(--vn-stain)">
					<ellipse cx="720" cy="338" rx="44" ry="5" />
					<ellipse cx="930" cy="346" rx="30" ry="4" />
				</g>
				<ellipse
					cx="704"
					cy="326"
					fill="var(--vn-light-pool)"
					rx="150"
					ry="16"
				/>

				{/* The store: boarded window, a door ajar, a rusted roll door. */}
				<rect fill="var(--vn-roof)" height="12" width="288" x="852" y="222" />
				<rect fill="var(--vn-frame)" height="14" width="30" x="1060" y="208" />
				<rect fill="var(--vn-wall)" height="84" width="270" x="860" y="234" />
				<rect
					fill="var(--vn-wall-dark)"
					height="84"
					width="24"
					x="1106"
					y="234"
				/>
				<rect fill="var(--vn-stripe)" height="11" width="270" x="860" y="238" />
				<rect fill="var(--vn-glass)" height="46" width="104" x="878" y="258" />
				<path
					d="M904 258v46M930 258v46M956 258v46"
					stroke="var(--vn-wall-dark)"
					strokeWidth="3"
				/>
				<path
					d="M874 262l112 22v9L874 271zM876 292l108-20v9l-108 20z"
					fill="var(--vn-board)"
				/>
				<rect
					fill="var(--vn-board-dark)"
					height="40"
					width="22"
					x="932"
					y="262"
				/>
				<rect fill="var(--vn-hollow)" height="56" width="28" x="994" y="262" />
				<path d="M994 262l14 4v48l-14 4z" fill="var(--vn-door)" />
				<rect fill="var(--vn-hollow)" height="66" width="82" x="1036" y="252" />
				<rect fill="var(--vn-door)" height="50" width="82" x="1036" y="252" />
				<path d={DOOR_RIBS} stroke="var(--vn-door-dark)" strokeWidth="2" />
				<path
					d="M1060 270h14v32h-10zM1096 286h10v16h-10z"
					fill="var(--vn-rust)"
				/>
				<g fill="var(--vn-moss)">
					<ellipse cx="900" cy="223" rx="34" ry="5" />
					<ellipse cx="1110" cy="223" rx="24" ry="4" />
				</g>
				<path
					d="M870 234q6 18-2 34q8 14 2 30M1124 234q-4 22 4 40M1030 234q3 10-2 18"
					fill="none"
					stroke="var(--vn-vine)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M872 250l-7-3 7-3zM866 278l7-4v8zM1126 256l-7-2 6-5zM1032 248l6-3-1 7z"
					fill="var(--vn-leaf)"
				/>

				{/* Tyres and drums by the store. */}
				<g fill="var(--vn-tire)">
					<rect height="10" rx="4" width="30" x="828" y="308" />
					<rect height="10" rx="4" width="30" x="830" y="298" />
					<rect height="10" rx="4" width="30" x="826" y="288" />
				</g>
				<rect
					fill="var(--vn-drum)"
					height="28"
					rx="3"
					width="20"
					x="1134"
					y="292"
				/>
				<rect
					fill="var(--vn-rust)"
					height="28"
					rx="3"
					width="20"
					x="1156"
					y="296"
				/>

				{/* The canopy, sagging and missing panels, over the pumps. */}
				<g fill="var(--vn-column)">
					<rect height="98" width="14" x="594" y="222" />
					<rect height="100" width="14" x="834" y="218" />
				</g>
				<path d="M524 228L916 218v9L524 237z" fill="var(--vn-canopy-under)" />
				<path d="M520 206L920 196V218L520 228z" fill="var(--vn-canopy)" />
				<path d="M520 215L920 205V211L520 221z" fill="var(--vn-stripe)" />
				<path d="M742 201l42-1v20l-42 1z" fill="var(--vn-canopy-under)" />
				<path
					d="M752 201v20M764 201v20M776 200v20"
					stroke="var(--vn-frame)"
					strokeWidth="2"
				/>
				<path d="M786 219l26-1 4 38-20 2z" fill="var(--vn-canopy)" />
				<g fill="var(--vn-moss)">
					<ellipse cx="560" cy="205" rx="24" ry="5" />
					<ellipse cx="690" cy="201" rx="32" ry="5" />
					<ellipse cx="866" cy="197" rx="20" ry="4" />
				</g>
				<path
					d="M560 227q-4 16 2 30q-6 12 0 26M640 225q4 12-2 22M900 219q-5 18 2 34q-4 10 1 22"
					fill="none"
					stroke="var(--vn-vine)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M558 244l-7-3 7-3zM562 268l7-4v8zM642 240l7-2-5 6zM898 238l-7-2 6-5zM903 262l6-3-1 7z"
					fill="var(--vn-leaf)"
				/>

				{/* The one lamp that still works, and a dead one. */}
				<rect fill="var(--vn-frame)" height="5" width="32" x="684" y="225" />
				<rect fill="var(--vn-frame)" height="5" width="28" x="862" y="220" />
				<g className="game-pulse">
					<path d="M688 230h24l72 88H616z" fill="var(--vn-light-halo)" />
					<rect fill="var(--vn-light)" height="4" width="24" x="688" y="229" />
				</g>

				{/* The pump islands. */}
				<g fill="var(--vn-column)">
					<rect height="10" width="52" x="644" y="308" />
					<rect height="10" width="52" x="746" y="308" />
				</g>
				<Pump x={670} />
				<Pump tilt={5} x={772} />
				<g fill="var(--vn-pump-top)">
					<rect height="16" width="6" x="636" y="302" />
					<rect height="16" width="6" x="700" y="302" />
					<rect height="16" width="6" x="806" y="302" />
				</g>

				<PoleSign />
				<Pickup x={300} y={338} />

				{LOT_TUFTS.map(([x, y]) => (
					<Tuft fill="var(--vn-grass-light)" key={x} x={x} y={y} />
				))}

				{/* The road, its lines worn away in places. */}
				<rect fill="var(--vn-grass)" height="6" width="1600" y="358" />
				<rect fill="var(--vn-road)" height="48" width="1600" y="362" />
				<path
					d="M0 368H1600"
					opacity="0.5"
					stroke="var(--vn-road-line)"
					strokeWidth="2"
				/>
				<path d={DASHES} stroke="var(--vn-road-line)" strokeWidth="4" />
				<path
					d="M240 374l20 8 30-2M700 398l26-6 18 6M1180 372l-14 10 20 8M1420 396l30-4"
					fill="none"
					stroke="var(--vn-road-dark)"
					strokeWidth="2"
				/>
				<g fill="var(--vn-road-dark)">
					<rect height="12" width="70" x="520" y="392" />
					<rect height="10" width="50" x="1300" y="368" />
				</g>

				{/* The near verge, with spruce and birch at the sides. */}
				<path
					d="M0 440V406l120-4 180 6 200-4 200 4 200-2 200 4 200-4 300 2V440z"
					fill="var(--vn-grass)"
				/>
				<Pine scale={1.2} x={36} y={414} />
				<Birch height={190} x={128} y={416} />
				<Birch height={260} x={1448} y={414} />
				<Pine scale={1.6} x={1530} y={418} />
				<Pine scale={1.15} x={1592} y={414} />
				<Fern x={220} y={416} />
				<Fern flip x={566} y={420} />
				<Fern x={1040} y={418} />
				<Fern flip x={1376} y={416} />

				{/* Up front: dark grass and stones. */}
				<g fill="var(--vn-front)">
					<path d="M0 440V422l130-4 160 6 170-6 160 4 150-4 180 6 160-6 150 4 170-4 170 4V440z" />
					<path d="M300 424l10-14 22-4 14 8 6 10zM1200 424l12-16 26-4 16 10 6 10z" />
				</g>
				{FRONT_TUFTS.map((x) => (
					<Tuft fill="var(--vn-front)" key={x} x={x} y={424} />
				))}
			</svg>
		</>
	);
}
