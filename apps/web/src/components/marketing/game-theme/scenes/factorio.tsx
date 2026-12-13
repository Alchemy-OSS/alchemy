import {
	Assembler,
	DeadTree,
	Furnace,
	Inserter,
	Lamp,
	Locomotive,
	Ore,
	Pole,
	Rock,
	Spawner,
	stars,
	Turret,
	Wagon,
} from "./factorio-parts";

/**
 * The backdrop of the Factorio page: an original flat illustration of a
 * production line on a dry, rocky plain, seen from the side. A row of stone
 * furnaces is fed by grabber arms from a ground belt full of plates, a brick
 * chimney smokes over them, and a train rolls past on the embankment behind.
 * Steam engines power the line from the left; assembling machines, a tank and
 * a lab follow, and a turret wall faces the native nests on the far cliffs.
 * Colours are CSS variables (`--fct-*` in themes/factorio.css): a smoggy
 * desert day, and a night lit by furnaces, lamps and windows.
 */

const GROUND = 336;
const RAIL = 280;
const BELT = 356;

const HIGH_STARS = stars(56, 11, 8, 430);
const LOW_STARS = stars(30, 29, 16, 220);

const POLES = [120, 470, 930, 1320, 1560];
const WIRES = POLES.slice(1)
	.map((to, index) => {
		const from = POLES[index] ?? 0;
		const mid = (from + to) / 2;
		return `M${from - 12} 242Q${mid - 12} 262 ${to - 12} 242M${from + 12} 242Q${mid + 12} 262 ${to + 12} 242`;
	})
	.join("");

const SLEEPERS = Array.from(
	{ length: 100 },
	(_, index) => `M${index * 16 + 2} ${RAIL + 1}h9v4h-9z`,
).join("");
const CHEVRONS = Array.from(
	{ length: 100 },
	(_, index) => `M${index * 16 + 4} ${BELT + 2}l5 3-5 3`,
).join("");
const ITEMS = Array.from({ length: 37 }, (_, index) => ({
	kind: index % 3,
	x: 10 + index * 44,
}));
const ITEM_FILL = ["var(--fct-iron)", "var(--fct-copper)", "var(--fct-gear)"];
const WALL_JOINTS = Array.from(
	{ length: 13 },
	(_, index) => `M${1360 + index * 20} 316v20`,
).join("");

export function FactorioScene() {
	return (
		<>
			{/* Stars and streaks of smog, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--fct-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--fct-smog)">
					<rect height="9" rx="4.5" width="280" x="1000" y="84" />
					<rect height="6" rx="3" width="150" x="1090" y="100" />
					<rect height="8" rx="4" width="210" x="1340" y="150" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, a hazy sun or the moon, bands of smog. */}
				<g fill="var(--fct-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<circle cx="1230" cy="168" fill="var(--fct-halo)" r="66" />
				<circle cx="1230" cy="168" fill="var(--fct-sun)" r="42" />
				<g fill="var(--fct-sun-mark)">
					<circle cx="1216" cy="156" r="7" />
					<circle cx="1242" cy="176" r="9" />
					<circle cx="1238" cy="150" r="4" />
				</g>
				<g fill="var(--fct-smog)">
					<rect height="10" rx="5" width="320" x="620" y="214" />
					<rect height="7" rx="3.5" width="180" x="700" y="230" />
					<rect height="9" rx="4.5" width="260" x="1060" y="226" />
					<rect height="7" rx="3.5" width="200" x="300" y="240" />
				</g>

				{/* Far cliffs in layered ledges, and the nests of the natives. */}
				<path
					d="M0 300V262l60-6 40-18 70 4 30 16 90-2 50-20 80 6 40 18 110 0 40-14 90 4 60 22 120-6 50-26 100 6 40 18 110-4 60-20 90 8 30 14 140 0V300z"
					fill="var(--fct-cliff-far)"
				/>
				<path
					d="M100 238l70 4 30 16-40-4zM440 236l80 6 40 18-60-6zM930 254l50-26 100 6-60 4zM1240 252l60-20 90 8-50 2z"
					fill="var(--fct-cliff-top)"
				/>
				<path
					d="M0 304V280l90-4 30-12h120l30 14 100 2 40 10 110 4v10zM1600 304v-34l-70-6-40-12h-110l-30 14-110 4-30 10-80 4v20z"
					fill="var(--fct-cliff)"
				/>
				<path
					d="M120 264h120l30 14-150-4zM1490 252h-110l-30 14 140-4z"
					fill="var(--fct-cliff-top)"
				/>
				<ellipse
					cx="1480"
					cy="262"
					fill="var(--fct-creep)"
					rx="120"
					ry="9"
				/>
				<Spawner scale={0.55} x={1420} y={264} />
				<Spawner scale={0.75} x={1520} y={262} />
				<DeadTree scale={0.7} stroke="var(--fct-tree-far)" x={64} y={276} />
				<DeadTree
					flip
					scale={0.55}
					stroke="var(--fct-tree-far)"
					x={196}
					y={264}
				/>
				<DeadTree scale={0.6} stroke="var(--fct-tree-far)" x={1300} y={270} />

				{/* The embankment, the rail, a signal and the train. */}
				<rect
					fill="var(--fct-bank)"
					height="24"
					width="1600"
					y={RAIL - 2}
				/>
				<path d={SLEEPERS} fill="var(--fct-sleeper)" />
				<path d={`M0 ${RAIL}h1600`} stroke="var(--fct-rail)" strokeWidth="3" />
				<path
					d={`M1188 ${RAIL}v-34`}
					stroke="var(--fct-steel-dark)"
					strokeWidth="3"
				/>
				<rect
					fill="var(--fct-steel-dark)"
					height="16"
					rx="3"
					width="10"
					x="1183"
					y={RAIL - 48}
				/>
				<circle cx="1188" cy={RAIL - 44} fill="var(--fct-signal)" r="3" />
				<Locomotive x={540} y={RAIL} />
				<Wagon x={666} y={RAIL} />
				<Wagon x={772} y={RAIL} />
				<Wagon fluid x={878} y={RAIL} />

				{/* The plain the factory stands on. */}
				<path
					d="M0 440V338l200-4 240 2 300-2 260 2 300-4 300 4V440z"
					fill="var(--fct-ground)"
				/>

				{/* Lattice poles and their copper wires. */}
				{POLES.map((x) => (
					<Pole key={x} x={x} y={GROUND} />
				))}
				<path d={WIRES} fill="none" stroke="var(--fct-wire)" strokeWidth="1.5" />

				{/* The power block: a pond, a pump, a boiler and two steam engines. */}
				<path d="M0 354V338h140l12 8-8 8z" fill="var(--fct-water)" />
				<path
					d="M14 344h40M70 348h30"
					stroke="var(--fct-water-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path d="M112 340v-16h18v16z" fill="var(--fct-steel)" />
				<path d="M130 330h58" stroke="var(--fct-steel)" strokeWidth="6" />
				<g>
					<rect
						fill="var(--fct-boiler)"
						height="30"
						rx="10"
						width="64"
						x="186"
						y="298"
					/>
					<path d="M190 328v8M244 328v8" stroke="var(--fct-ink)" strokeWidth="4" />
					<rect
						fill="var(--fct-hollow)"
						height="12"
						width="20"
						x="194"
						y="308"
					/>
					<rect fill="var(--fct-fire)" height="6" width="16" x="196" y="312" />
					<path d="M232 298v-20h10v20z" fill="var(--fct-steel-dark)" />
					<g fill="var(--fct-smoke)">
						<circle cx="238" cy="268" r="7" />
						<circle cx="248" cy="254" r="9" />
					</g>
				</g>
				{[262, 360].map((x) => (
					<g key={x}>
						<path
							d={`M${x - 12} 316h12`}
							stroke="var(--fct-steel)"
							strokeWidth="6"
						/>
						<rect
							fill="var(--fct-steel)"
							height="24"
							rx="12"
							width="70"
							x={x}
							y="304"
						/>
						<path
							d={`M${x + 20} 304v24M${x + 44} 304v24`}
							stroke="var(--fct-steel-dark)"
							strokeWidth="2"
						/>
						<circle
							cx={x + 82}
							cy="318"
							fill="var(--fct-steel-dark)"
							r="17"
						/>
						<path
							d={`M${x + 70} 318h24M${x + 82} 306v24`}
							stroke="var(--fct-steel)"
							strokeWidth="3"
						/>
					</g>
				))}

				{/* The stone-paved floor of the line. */}
				<path d="M150 350l10-14h1180l12 14z" fill="var(--fct-floor)" />
				<path
					d="M160 343h1186M240 336v14M400 336v14M560 336v14M720 336v14M880 336v14M1040 336v14M1200 336v14"
					stroke="var(--fct-floor-line)"
					strokeWidth="1.5"
				/>

				{/* The chimney over the smelting row, and its smoke. */}
				<g>
					<path d="M806 336l8-186h26l8 186z" fill="var(--fct-brick)" />
					<path d="M827 150h13l8 186h-21z" fill="var(--fct-brick-dark)" />
					<path
						d="M810 300h36M812 250h32M813 200h29"
						stroke="var(--fct-brick-dark)"
						strokeWidth="4"
					/>
					<rect
						fill="var(--fct-steel-dark)"
						height="8"
						width="34"
						x="810"
						y="144"
					/>
					<g className="game-drift" fill="var(--fct-smoke)">
						<circle cx="828" cy="128" r="12" />
						<circle cx="846" cy="104" r="17" />
						<circle cx="874" cy="80" r="21" />
						<circle cx="912" cy="60" r="18" />
					</g>
				</g>

				{/* The smelting row: three stone furnaces. */}
				<Furnace x={600} y={GROUND} />
				<Furnace x={670} y={GROUND} />
				<Furnace x={740} y={GROUND} />

				{/* Assembling machines, a fluid tank and a lab. */}
				<Assembler x={1010} y={GROUND} />
				<Assembler x={1100} y={GROUND} />
				<path d="M1148 312h26" stroke="var(--fct-steel)" strokeWidth="6" />
				<g>
					<rect
						fill="var(--fct-steel)"
						height="46"
						width="56"
						x="1172"
						y="290"
					/>
					<path d="M1172 290a28 12 0 0 1 56 0z" fill="var(--fct-steel)" />
					<path d="M1212 290h16v46h-16z" fill="var(--fct-steel-dark)" />
					<path
						d="M1172 304h56M1172 322h56"
						stroke="var(--fct-steel-dark)"
						strokeWidth="2"
					/>
				</g>
				<g>
					<circle cx="1280" cy="306" fill="var(--fct-lab-halo)" r="22" />
					<path d="M1252 336v-22h56v22z" fill="var(--fct-machine)" />
					<path d="M1256 314a24 22 0 0 1 48 0z" fill="var(--fct-steel-dark)" />
					<ellipse
						cx="1280"
						cy="306"
						fill="var(--fct-lab)"
						rx="10"
						ry="7"
					/>
					<path d="M1262 326h36" stroke="var(--fct-machine-dark)" strokeWidth="3" />
				</g>

				{/* The turret wall facing the nests. */}
				<path d="M1346 336v-20h254v20z" fill="var(--fct-wall)" />
				<path
					d={`${WALL_JOINTS}M1346 326h254`}
					stroke="var(--fct-wall-dark)"
					strokeWidth="1.5"
				/>
				<rect
					fill="var(--fct-wall-dark)"
					height="4"
					width="254"
					x="1346"
					y="316"
				/>
				<Turret x={1392} y={316} />
				<Turret x={1476} y={316} />
				<Turret x={1560} y={316} />

				{/* Grabber arms between the belt and the machines. */}
				<Inserter x={196} y={352} />
				<Inserter x={590} y={352} />
				<Inserter x={660} y={352} />
				<Inserter x={730} y={352} />
				<Inserter x={994} y={352} />
				<Inserter x={1084} y={352} />

				{/* The belt along the front, loaded with plates and gears. */}
				<rect fill="var(--fct-belt-side)" height="8" width="1600" y={BELT + 9} />
				<rect fill="var(--fct-belt)" height="10" width="1600" y={BELT} />
				<path
					d={CHEVRONS}
					fill="none"
					stroke="var(--fct-belt-dark)"
					strokeWidth="2"
				/>
				{ITEMS.map(({ kind, x }) =>
					kind === 2 ? (
						<circle
							cx={x + 5}
							cy={BELT + 4}
							fill={ITEM_FILL[kind]}
							key={x}
							r="4.5"
						/>
					) : (
						<rect
							fill={ITEM_FILL[kind]}
							height="5"
							key={x}
							width="13"
							x={x}
							y={BELT + 1}
						/>
					),
				)}

				{/* Lamps along the line. */}
				<Lamp x={330} y={392} />
				<Lamp x={520} y={392} />
				<Lamp x={880} y={392} />
				<Lamp x={1180} y={392} />

				{/* The near field: ore patches, a mining drill, rocks. */}
				<Ore fill="var(--fct-iron-ore)" x={120} y={400} />
				<Ore fill="var(--fct-iron-ore)" x={250} y={406} />
				<Ore fill="var(--fct-copper-ore)" x={1400} y={400} />
				<Ore fill="var(--fct-copper-ore)" x={1510} y={406} />
				<g>
					<path d="M156 404v-30h50v30z" fill="var(--fct-machine-dark)" />
					<path d="M156 374h50v6h-50z" fill="var(--fct-accent)" />
					<path d="M176 404l5 10 5-10z" fill="var(--fct-ink)" />
					<path d="M206 384l16-12" stroke="var(--fct-steel)" strokeWidth="5" />
				</g>
				<Rock x={470} y={404} />
				<Rock scale={0.8} x={760} y={408} />
				<Rock scale={1.1} x={1250} y={406} />

				{/* Up front: dark ground and dead trees. */}
				<g fill="var(--fct-front)">
					<path d="M0 440V416l140-4 160 5 180-6 170 4 160-5 200 6 180-4 170 5 240-3V440z" />
					<path d="M300 418l12-18 26-6 18 10 8 14zM1080 418l10-14 22-4 14 8 6 10z" />
				</g>
				<DeadTree scale={1.3} stroke="var(--fct-tree)" x={34} y={420} />
				<DeadTree
					flip
					scale={1.4}
					stroke="var(--fct-tree)"
					x={1574}
					y={418}
				/>
			</svg>
		</>
	);
}
