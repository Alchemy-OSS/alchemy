/**
 * The backdrop of the Rust page: an original flat illustration of a windswept
 * island coast. A wrecked freighter lies in front of the low sun, a radio
 * tower and a cracked sphere tank rust on the shore, and in the middle stands
 * a base patched together from stone, wood and sheet metal. Colours are CSS
 * variables (`--ru-*` in themes/rust.css) for golden hour and for moonrise.
 */

const HORIZON = 268;

/** Repeatable scatter of stars, so the server and the browser draw the same sky. */
function scatter(count: number, seed: number, top: number, bottom: number) {
	// Park and Miller's generator: exact in doubles, the same in every engine.
	const modulus = 2_147_483_647;
	let state = (seed * 16_807) % modulus;
	const next = () => {
		state = (state * 48_271) % modulus;
		return (state - 1) / (modulus - 1);
	};
	return Array.from({ length: count }, () => {
		const r = next() < 0.25 ? 1.8 : 1.1;
		const x = Math.round(next() * 1600);
		const y = Math.round(top + next() * (bottom - top));
		return { key: `${x}-${y}`, r, x, y };
	});
}

const HIGH_STARS = scatter(64, 7, 8, 430);
const LOW_STARS = scatter(34, 23, 16, 236);

/** The radio tower: two legs that close in towards the top, braced in zigzag. */
const MAST_X = 932;
const MAST_TOP = 94;
const MAST_FOOT = 346;
const MAST_STEP = 36;
const mastHalf = (y: number) =>
	Math.round((4 + ((y - MAST_TOP) / (MAST_FOOT - MAST_TOP)) * 17) * 10) / 10;
const MAST_BRACES = Array.from({ length: 7 }, (_, index) => {
	const low = MAST_FOOT - index * MAST_STEP;
	const high = low - MAST_STEP;
	const wide = mastHalf(low);
	const narrow = mastHalf(high);
	return `M${MAST_X - wide} ${low}L${MAST_X + narrow} ${high}M${MAST_X + wide} ${low}L${MAST_X - narrow} ${high}M${MAST_X - narrow} ${high}h${narrow * 2}`;
}).join("");

const PLANKS = Array.from({ length: 12 }, (_, index) => 733 + index * 13);
const RIBS = Array.from({ length: 19 }, (_, index) => 728 + index * 8);
const BLADES = [0, 120, 240];

const NEAR_TUFTS: [number, number][] = [
	[268, 374],
	[444, 372],
	[528, 386],
	[598, 370],
	[946, 372],
	[1062, 390],
	[1196, 380],
	[1352, 372],
	[1416, 388],
];
const FRONT_TUFTS = [
	22, 136, 196, 304, 362, 474, 612, 700, 902, 1014, 1084, 1214, 1332, 1474,
	1562,
];

/** A wind-bent pine, drawn around the foot of its trunk. The lit side faces the sun. */
function Pine({
	flip,
	scale = 1,
	x,
	y,
}: {
	flip?: boolean;
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g
			transform={`translate(${x} ${y}) scale(${flip ? -scale : scale} ${scale})`}
		>
			<rect fill="var(--ru-wood-dark)" height="24" width="8" x="-4" y="-22" />
			<path
				d="M4-126l18 36h-9l22 32h-10l23 38h-96l25-38h-10l22-32h-9z"
				fill="var(--ru-pine)"
			/>
			<path
				d="M4-126l18 36h-9l22 32h-10l23 38h-46l6-38-4-32z"
				fill="var(--ru-pine-light)"
			/>
		</g>
	);
}

/** What is left of a felled tree. */
function Stump({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path d="M-12 0l4-16h16l4 16z" fill="var(--ru-wood-dark)" />
			<ellipse cx="0" cy="-16" fill="var(--ru-wood-light)" rx="8" ry="3" />
		</g>
	);
}

/** A boulder with a few glints of ore in it. */
function Boulder({
	scale = 1,
	x,
	y,
}: {
	scale?: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${x} ${y}) scale(${scale})`}>
			<path d="M-28 0l5-17 15-12 19 3 13 13 5 13z" fill="var(--ru-rock)" />
			<path d="M-8-29l19 3-9 11-17-2z" fill="var(--ru-rock-light)" />
			<path
				d="M-15-9l4-5 4 5-4 5zM7-13l3-4 3 4-3 4zM15-4l3-3 3 3-3 3z"
				fill="var(--ru-ore)"
			/>
		</g>
	);
}

/** An oil drum with two hoops. */
function Barrel({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect fill={fill} height="30" rx="3" width="22" x="-11" y="-30" />
			<rect
				fill="var(--ru-ink)"
				height="30"
				opacity="0.22"
				width="7"
				x="4"
				y="-30"
			/>
			<path
				d="M-11-21h22M-11-9h22"
				opacity="0.55"
				stroke="var(--ru-ink)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** A log with crossed, sharpened stakes. */
function Barricade({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<path
				d="M4 0l10-25M14 0L4-25M22 0l10-25M32 0L22-25M40 0l10-25M50 0L40-25"
				stroke="var(--ru-wood-dark)"
				strokeWidth="3"
			/>
			<path
				d="M-2-10h58"
				stroke="var(--ru-wood)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
		</g>
	);
}

/** A tuft of dry grass. */
function Tuft({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<path
			d="M-8 0l-3-10 5 6 1-13 4 12 3-16 3 15 4-11 1 9 5-7-3 15z"
			fill={fill}
			transform={`translate(${x} ${y})`}
		/>
	);
}

/** A firing slit with light behind it, around its middle. */
function Slit({ x, y }: { x: number; y: number }) {
	return (
		<g>
			<ellipse cx={x} cy={y} fill="var(--ru-glow-halo)" rx="24" ry="13" />
			<rect fill="var(--ru-ink)" height="12" width="26" x={x - 13} y={y - 6} />
			<rect fill="var(--ru-glow)" height="6" width="20" x={x - 10} y={y - 3} />
		</g>
	);
}

export function WastelandScene() {
	return (
		<>
			{/* Stars and high cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--ru-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--ru-cloud)">
					<rect height="7" rx="3.5" width="230" x="1010" y="96" />
					<rect height="5" rx="2.5" width="120" x="1080" y="110" />
					<rect height="7" rx="3.5" width="190" x="1320" y="188" />
					<rect height="5" rx="2.5" width="90" x="1290" y="202" />
					<rect height="6" rx="3" width="150" x="820" y="246" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, bars of cloud, and the sun or the moon. */}
				<g fill="var(--ru-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--ru-cloud)">
					<rect height="8" rx="4" width="190" x="250" y="200" />
					<rect height="6" rx="3" width="96" x="310" y="214" />
					<rect height="8" rx="4" width="210" x="1030" y="182" />
					<rect height="6" rx="3" width="120" x="1120" y="196" />
					<rect height="7" rx="3.5" width="170" x="1340" y="160" />
					<rect height="6" rx="3" width="130" x="440" y="238" />
				</g>
				<circle cx="640" cy="256" fill="var(--ru-halo)" r="98" />
				<circle cx="640" cy="256" fill="var(--ru-sun)" r="66" />
				<g fill="var(--ru-sun-mark)">
					<circle cx="616" cy="226" r="9" />
					<circle cx="658" cy="212" r="6" />
					<circle cx="668" cy="238" r="11" />
					<circle cx="632" cy="244" r="5" />
				</g>

				{/* Bare hills across the bay, and a headland. */}
				<path
					d="M0 268V190l46-12 50 14 36-32 60 6 50 38 56 4 44 30 70 8 64 22z"
					fill="var(--ru-hill-far)"
				/>
				<path
					d="M0 268V232l60-16 70 12 54-18 80 22 60 6 70 30z"
					fill="var(--ru-hill)"
				/>
				<path
					d="M1600 268V214l-40-10-50 16-40 4-36 26-50 18z"
					fill="var(--ru-hill-far)"
				/>

				{/* An oil rig on the horizon. */}
				<g transform={`translate(1048 ${HORIZON})`}>
					<path
						d="M-24 2v-30M-8 2v-30M8 2v-30M24 2v-30M-24-4l16-22M24-4L8-26M-30-48l-22-14M22-50l22-18"
						fill="none"
						stroke="var(--ru-wreck)"
						strokeWidth="3"
					/>
					<path
						d="M-32-36h64v8h-64zM-28-50h22v14h-22zM-2-46h14v10H-2zM14-36l7-40 7 40z"
						fill="var(--ru-wreck)"
					/>
					<circle cx="-54" cy="-65" fill="var(--ru-fire)" r="4" />
				</g>

				{/* The wreck of a freighter, bow in the air, across the sun. */}
				<g transform="translate(548 278) rotate(-3) scale(0.9)">
					<path d="M0 10l-10-32h132l8-10h52l14 42z" fill="var(--ru-wreck)" />
					<path
						d="M2-50h34v28H2zM6-60h22v10H6zM12-76h10v16H12z"
						fill="var(--ru-wreck)"
					/>
					<path d="M-3-1h197l2 7H-1z" fill="var(--ru-rust)" />
					<path
						d="M30-60v-18M70-22v-32l26 16M112-22v-32l26 16"
						fill="none"
						stroke="var(--ru-wreck)"
						strokeWidth="3"
					/>
					<rect fill="var(--ru-rust)" height="8" width="18" x="44" y="-30" />
					<rect
						fill="var(--ru-wreck-light)"
						height="8"
						width="20"
						x="84"
						y="-30"
					/>
					<rect fill="var(--ru-rust)" height="8" width="14" x="86" y="-38" />
					<rect
						fill="var(--ru-wreck-light)"
						height="5"
						width="26"
						x="6"
						y="-44"
					/>
				</g>

				{/* The sea, with the light lying on it. */}
				<rect fill="var(--ru-sea)" height="90" width="1600" y={HORIZON} />
				<rect fill="var(--ru-sea-light)" height="5" width="1600" y={HORIZON} />
				<path
					d="M430 290h34M486 304h22M770 286h30M880 298h44M960 284h36M1080 300h48M1240 288h36M1300 306h50M1420 292h40M1500 304h30"
					stroke="var(--ru-sea-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M592 284h96M612 293h56M584 302h108M616 311h46M598 320h82M624 328h32"
					stroke="var(--ru-glint)"
					strokeLinecap="round"
					strokeWidth="3"
				/>

				{/* The shore, with a line of surf. */}
				<path
					d="M0 440V297l80-10 90 12 100 22 120 6 110 6 120-4 100 4 140-2 120 6 130-4 140 4 150-6 100-10 100-14V440z"
					fill="var(--ru-foam)"
				/>
				<path
					d="M0 440V300l80-10 90 12 100 22 120 6 110 6 120-4 100 4 140-2 120 6 130-4 140 4 150-6 100-10 100-14V440z"
					fill="var(--ru-land)"
				/>

				{/* A leaning pylon with slack cables. */}
				<g fill="none" stroke="var(--ru-mast)">
					<path
						d="M196 330l15-170M234 330l-15-170M188 198h54M196 178h38"
						strokeWidth="3"
					/>
					<path
						d="M199 300l30-34M231 300l-30-34M202 266l24-34M228 266l-24-34M205 232h20M201 266h28M199 300h32"
						strokeWidth="1.5"
					/>
					<path
						d="M188 198Q96 236 0 208M196 178Q100 214 0 186"
						strokeWidth="1.2"
					/>
				</g>

				{/* A rusted water tower and its pipe. */}
				<g>
					<path
						d="M306 340l8-88M354 340l-8-88M309 312l40-34M351 312l-40-34M312 278h36"
						fill="none"
						stroke="var(--ru-rust-dark)"
						strokeWidth="4"
					/>
					<rect
						fill="var(--ru-rust)"
						height="60"
						rx="3"
						width="62"
						x="299"
						y="194"
					/>
					<rect
						fill="var(--ru-rust-light)"
						height="60"
						width="14"
						x="344"
						y="194"
					/>
					<path
						d="M299 212h62M299 238h62"
						stroke="var(--ru-rust-dark)"
						strokeWidth="2"
					/>
					<path
						d="M312 238v14h4v-14zM330 212v10h4v-10z"
						fill="var(--ru-rust-dark)"
					/>
					<path d="M292 196l38-20 38 20z" fill="var(--ru-rust-dark)" />
					<path
						d="M361 240h15v80h112M402 320v16M452 320v16"
						fill="none"
						stroke="var(--ru-rust-dark)"
						strokeWidth="5"
					/>
					<rect fill="var(--ru-rust)" height="14" width="6" x="486" y="313" />
				</g>

				{/* The radio tower, with a beacon. */}
				<g fill="none" stroke="var(--ru-mast)">
					<path
						d={`M${MAST_X} 166L${MAST_X - 64} 346M${MAST_X} 166L${MAST_X + 64} 346`}
						opacity="0.5"
						strokeWidth="1"
					/>
					<path
						d={`M${MAST_X - 21} ${MAST_FOOT}L${MAST_X - 4} ${MAST_TOP}M${MAST_X + 21} ${MAST_FOOT}L${MAST_X + 4} ${MAST_TOP}`}
						strokeWidth="3"
					/>
					<path d={MAST_BRACES} strokeWidth="1.5" />
				</g>
				<rect
					fill="var(--ru-mast)"
					height="4"
					width="30"
					x={MAST_X - 15}
					y="200"
				/>
				<circle cx={MAST_X + 13} cy="188" fill="var(--ru-concrete)" r="7" />
				<circle cx={MAST_X - 11} cy="152" fill="var(--ru-concrete)" r="5" />
				<g className="game-pulse">
					<circle cx={MAST_X} cy="88" fill="var(--ru-beacon-halo)" r="13" />
					<circle cx={MAST_X} cy="88" fill="var(--ru-beacon)" r="5" />
				</g>

				{/* A cracked sphere tank on its legs. */}
				<g>
					<path
						d="M1129 250v98M1221 250v98M1153 286v62M1197 286v62"
						stroke="var(--ru-concrete-dark)"
						strokeWidth="5"
					/>
					<path
						d="M1129 304l24 42M1221 304l-24 42M1153 318h44"
						fill="none"
						stroke="var(--ru-concrete-dark)"
						strokeWidth="2"
					/>
					<circle cx="1175" cy="246" fill="var(--ru-tank)" r="52" />
					<path
						d="M1175 194a52 52 0 0 1 0 104a26 52 0 0 0 0-104z"
						fill="var(--ru-tank-shade)"
					/>
					<path
						d="M1123 246a52 11 0 0 0 104 0"
						fill="none"
						stroke="var(--ru-rust)"
						strokeWidth="4"
					/>
					<path
						d="M1140 256v18M1151 258v9M1168 258v25M1190 258v11M1205 256v19"
						stroke="var(--ru-rust)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
					<path d="M1147 216l15-8 9 10-10 13-13-4z" fill="var(--ru-hollow)" />
					<path
						d="M1162 208l-6-12M1171 218l14-4 9-16M1161 231l4 12"
						fill="none"
						stroke="var(--ru-hollow)"
						strokeWidth="2"
					/>
					<path
						d="M1165 190v-9h20v9"
						fill="none"
						stroke="var(--ru-concrete-dark)"
						strokeWidth="2"
					/>
					<rect
						fill="var(--ru-concrete-dark)"
						height="6"
						width="28"
						x="1161"
						y="189"
					/>
					<path
						d="M1221 328h46v20"
						fill="none"
						stroke="var(--ru-metal-dark)"
						strokeWidth="5"
					/>
				</g>

				{/* The shell of a concrete works, and its chimney. */}
				<g>
					<path
						d="M1288 350V230h40v-16h56l6 14 18 4 4 22 20 8 6 88z"
						fill="var(--ru-concrete)"
					/>
					<path
						d="M1384 214l6 14 18 4 4 22 20 8 6 88h-54z"
						fill="var(--ru-concrete-dark)"
					/>
					<path d="M1288 236h96v9h-96z" fill="var(--ru-rust)" />
					<path
						d="M1300 256h16v22h-16zM1326 256h16v22h-16zM1352 256h16v22h-16zM1300 296h16v22h-16zM1326 296h16v22h-16zM1352 302h20v48h-20zM1396 270h14v20h-14zM1396 306h14v20h-14z"
						fill="var(--ru-hollow)"
					/>
					<path
						d="M1392 228v-13M1402 231l4-13M1418 256l7-11M1296 230v-10"
						fill="none"
						stroke="var(--ru-rust-dark)"
						strokeWidth="2"
					/>
					<path
						d="M1458 346l5-216 5-6 5 8 6-10 4 8 5 216z"
						fill="var(--ru-concrete)"
					/>
					<path
						d="M1477 124l2-2 4 8 5 216h-9z"
						fill="var(--ru-concrete-dark)"
					/>
					<path
						d="M1462 152h22v12h-22zM1461 190h24v12h-24z"
						fill="var(--ru-rust)"
					/>
				</g>

				{/* Small pines on the shore. */}
				<Pine scale={0.85} x={506} y={358} />
				<Pine scale={0.6} x={420} y={352} />
				<Pine flip scale={0.7} x={1076} y={356} />
				<Pine flip scale={0.62} x={1262} y={358} />

				{/* The yard. */}
				<path
					d="M0 440V352l70-8 110 6 120 10 130-4 110 2 140-4h240l140 2 120 6 130-6 120-4 100-10 70-4V440z"
					fill="var(--ru-ground)"
				/>
				<path d="M784 364h36l26 44h-88z" fill="var(--ru-path)" />
				<ellipse
					cx="800"
					cy="364"
					fill="var(--ru-ink)"
					opacity="0.28"
					rx="112"
					ry="6"
				/>

				{/* The base: stone below, wood above it, sheet metal on top. */}
				<g>
					{/* A lean-to with a storage box. */}
					<rect
						fill="var(--ru-wood-dark)"
						height="48"
						width="4"
						x="688"
						y="316"
					/>
					<rect fill="var(--ru-wood)" height="22" width="24" x="694" y="342" />
					<path
						d="M694 342h24v22h-24zM694 342l24 22"
						fill="none"
						stroke="var(--ru-wood-dark)"
						strokeWidth="2"
					/>
					<path d="M680 320l44-18v8l-44 18z" fill="var(--ru-rust)" />

					{/* The furnace pipe. */}
					<path
						d="M878 322h12v-62"
						fill="none"
						stroke="var(--ru-metal-dark)"
						strokeWidth="4"
					/>
					<rect
						fill="var(--ru-metal-dark)"
						height="5"
						width="12"
						x="884"
						y="255"
					/>

					{/* Stone footing and steps. */}
					<rect
						fill="var(--ru-stone)"
						height="20"
						width="172"
						x="714"
						y="344"
					/>
					<path
						d="M738 344h26v10h-26zM852 354h22v10h-22z"
						fill="var(--ru-stone-light)"
					/>
					<path
						d="M714 354h172M738 344v10M764 344v10M846 344v10M870 344v10M726 354v10M750 354v10M852 354v10M874 354v10"
						stroke="var(--ru-stone-dark)"
						strokeWidth="2"
					/>
					<path
						d="M772 366v-10h6v-10h48v10h6v10z"
						fill="var(--ru-stone-light)"
					/>
					<path d="M772 356h60" stroke="var(--ru-stone-dark)" strokeWidth="2" />

					{/* Ground floor of planks, with the door. */}
					<rect fill="var(--ru-wood)" height="60" width="160" x="720" y="284" />
					<rect
						fill="var(--ru-wood-light)"
						height="60"
						width="13"
						x="759"
						y="284"
					/>
					<path
						d={PLANKS.map((x) => `M${x} 284v60`).join("")}
						opacity="0.6"
						stroke="var(--ru-wood-dark)"
						strokeWidth="1.5"
					/>
					<rect fill="var(--ru-metal)" height="26" width="30" x="840" y="318" />
					<path
						d="M840 318h30v26h-30z"
						fill="none"
						stroke="var(--ru-metal-dark)"
						strokeWidth="2"
					/>
					<rect fill="var(--ru-ink)" height="48" width="48" x="778" y="296" />
					<rect fill="var(--ru-metal)" height="44" width="40" x="782" y="300" />
					<path d="M782 300h16l-7 11h-9z" fill="var(--ru-rust)" />
					<path
						d="M782 312h40M782 332h40"
						stroke="var(--ru-metal-dark)"
						strokeWidth="5"
					/>
					<path
						d="M802 300v44"
						stroke="var(--ru-metal-dark)"
						strokeWidth="1.5"
					/>
					<rect fill="var(--ru-ink)" height="10" width="7" x="812" y="317" />
					<circle cx="815.5" cy="320" fill="var(--ru-beacon)" r="1.6" />
					<Slit x={746} y={310} />
					<Slit x={856} y={302} />
					<rect
						fill="var(--ru-wood-dark)"
						height="7"
						width="172"
						x="714"
						y="280"
					/>

					{/* First floor of corrugated sheet, patched. */}
					<rect
						fill="var(--ru-metal)"
						height="56"
						width="160"
						x="720"
						y="226"
					/>
					<rect fill="var(--ru-rust)" height="56" width="46" x="720" y="226" />
					<rect
						fill="var(--ru-metal-light)"
						height="44"
						width="48"
						x="832"
						y="238"
					/>
					<path
						d={RIBS.map((x) => `M${x} 226v56`).join("")}
						opacity="0.2"
						stroke="var(--ru-ink)"
						strokeWidth="1.5"
					/>
					<path
						d="M774 226v22h4v-22zM812 226v12h4v-12zM838 238v16h4v-16z"
						fill="var(--ru-rust-dark)"
					/>
					<rect fill="var(--ru-wood)" height="32" width="30" x="786" y="250" />
					<path
						d="M786 250h30v32h-30zM796 250v32M806 250v32"
						fill="none"
						stroke="var(--ru-wood-dark)"
						strokeWidth="1.5"
					/>
					<Slit x={744} y={254} />
					<Slit x={856} y={260} />
					<rect
						fill="var(--ru-metal-dark)"
						height="6"
						width="176"
						x="712"
						y="222"
					/>

					{/* The lookout on top, with a railing and a rain barrel beside it. */}
					<rect fill="var(--ru-wood)" height="52" width="56" x="736" y="172" />
					<rect
						fill="var(--ru-rust-light)"
						height="52"
						width="56"
						x="792"
						y="172"
					/>
					<rect fill="var(--ru-metal)" height="24" width="26" x="822" y="198" />
					<path
						d="M749 172v52M762 172v52M775 172v52"
						opacity="0.6"
						stroke="var(--ru-wood-dark)"
						strokeWidth="1.5"
					/>
					<path
						d="M800 172v52M808 172v52M816 172v52M824 172v52M832 172v52M840 172v52"
						opacity="0.2"
						stroke="var(--ru-ink)"
						strokeWidth="1.5"
					/>
					<Slit x={768} y={198} />
					<path d="M726 174l12-12h108l12 12z" fill="var(--ru-rust-dark)" />
					<rect
						fill="var(--ru-metal-dark)"
						height="4"
						width="132"
						x="726"
						y="172"
					/>
					<path
						d="M856 222v-17M868 222v-17M880 222v-17M852 209h34"
						fill="none"
						stroke="var(--ru-wood-dark)"
						strokeWidth="3"
					/>
					<rect
						fill="var(--ru-barrel)"
						height="16"
						rx="2"
						width="14"
						x="717"
						y="206"
					/>

					{/* The wind turbine on the roof. */}
					<path
						d="M764 162l5-34M780 162l-5-34M765 152h14M767 140h10"
						fill="none"
						stroke="var(--ru-metal-dark)"
						strokeWidth="2.5"
					/>
					<g transform="translate(772 126)">
						<g className="game-sweep" fill="var(--ru-blade)">
							{BLADES.map((angle) => (
								<path
									d="M-2.5 0L-4.5-23Q0-27 3-23L2.5 0z"
									key={angle}
									transform={`rotate(${angle})`}
								/>
							))}
						</g>
						<circle fill="var(--ru-rust)" r="4" />
					</g>
				</g>

				{/* Around the base: stakes, drums, a fire, a signpost. */}
				<Pine scale={1.1} x={30} y={352} />
				<Pine scale={1.65} x={104} y={358} />
				<Pine scale={1.05} x={182} y={360} />
				<Pine flip scale={1.6} x={1528} y={350} />
				<Pine flip scale={1.05} x={1584} y={346} />
				<Pine flip scale={0.95} x={1446} y={358} />
				<Stump x={346} y={378} />
				<Stump x={488} y={378} />
				<Stump x={1238} y={380} />
				<Boulder scale={0.85} x={236} y={386} />
				<Boulder scale={0.9} x={404} y={390} />
				<Boulder x={574} y={394} />
				<Boulder scale={1.15} x={1148} y={394} />
				<Boulder x={1312} y={392} />
				<Barrel fill="var(--ru-rust)" x={630} y={380} />
				<Barrel fill="var(--ru-barrel)" x={655} y={384} />
				<Barrel fill="var(--ru-rust-light)" x={1196} y={384} />
				<Barricade x={690} y={390} />
				<Barricade x={856} y={390} />
				<path
					d="M750 388l4-12 4 12zM762 390l4-12 4 12zM832 390l4-12 4 12zM844 388l4-12 4 12z"
					fill="var(--ru-wood-dark)"
				/>

				<g>
					<circle cx="1000" cy="376" fill="var(--ru-fire-glow)" r="40" />
					<g className="game-drift" fill="var(--ru-smoke)">
						<circle cx="1002" cy="350" r="5" />
						<circle cx="1008" cy="334" r="7" />
						<circle cx="1017" cy="314" r="9" />
						<circle cx="1030" cy="292" r="11" />
					</g>
					<g fill="var(--ru-ember)">
						<circle cx="992" cy="352" r="1.4" />
						<circle cx="1007" cy="344" r="1.2" />
						<circle cx="997" cy="334" r="1" />
						<circle cx="1012" cy="358" r="1.2" />
					</g>
					<path
						d="M985 388l30-9M1015 388l-30-9"
						stroke="var(--ru-wood-dark)"
						strokeLinecap="round"
						strokeWidth="5"
					/>
					<path
						d="M991 384c-5-10 4-14 3-25 8 6 6 12 9 16 2-4 2-7 1-10 7 7 8 13 4 19z"
						fill="var(--ru-fire)"
					/>
					<path
						d="M996 384c-2-6 2-8 3-13 4 4 6 8 3 13z"
						fill="var(--ru-fire-core)"
					/>
					<path
						d="M980 390l4-5 6 1 2 4zM1008 390l3-5 7 1 3 4z"
						fill="var(--ru-rock)"
					/>
					<Stump x={1040} y={384} />
				</g>

				<g>
					<rect
						fill="var(--ru-wood-dark)"
						height="50"
						width="5"
						x="1094"
						y="340"
					/>
					<path d="M1070 356l12-11h34v22h-34z" fill="var(--ru-wood)" />
					<path
						d="M1082 356h34"
						opacity="0.6"
						stroke="var(--ru-wood-dark)"
						strokeWidth="1.5"
					/>
					<path d="M1084 372h30l8 7-8 7h-30z" fill="var(--ru-wood-light)" />
				</g>

				{NEAR_TUFTS.map(([x, y]) => (
					<Tuft fill="var(--ru-grass)" key={x} x={x} y={y} />
				))}

				{/* Up front: dark rocks and dry grass. */}
				<g fill="var(--ru-front)">
					<path d="M0 440V404l90-4 130 6 150-8 160 6 140-6 170 4 150-6 160 6 150-4 130 4 170-6V440z" />
					<path d="M34 406l12-26 30-10 28 12 14 24zM1378 404l16-22 34-8 26 14 10 18zM520 406l8-12 20-4 14 8 6 10z" />
				</g>
				{FRONT_TUFTS.map((x) => (
					<Tuft fill="var(--ru-front)" key={x} x={x} y={404} />
				))}
			</svg>
		</>
	);
}
