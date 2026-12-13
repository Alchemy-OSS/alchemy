import { MainStreet } from "./fof-parts";

/**
 * The backdrop of the Fistful of Frags page: an original flat illustration of
 * a frontier town. A hotel, a general store, the saloon and the bank stand on
 * a boardwalk; beyond them a water tower, a steam locomotive at the depot and
 * a wind pump on the plain, under the mesas. Vultures wheel overhead, a
 * tumbleweed crosses the street, a covered wagon and a skull on a post stand
 * up front. Colours are CSS variables (`--fof-*` in themes/fof.css): a
 * dusty sunset, and a moonlit night with the lamps and windows lit.
 */

const STARS = Array.from({ length: 46 }, (_, index) => {
	const x = (index * 167) % 1600;
	const y = 10 + ((index * 53) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const VULTURE =
	"M-24 0q8-10 16-6l8 2 8-2q8-4 16 6-10-4-16 0l-8 6-8-6q-6-4-16 0z";
const VULTURES: [number, number, number][] = [
	[1060, 70, 1],
	[1150, 46, 0.8],
	[1210, 96, 0.7],
];

/** Flat-topped mesas along the horizon, kept low behind the copy. */
const MESAS =
	"M0 300V266h20l14-22h136l16 22h74l12-12h58l10 12h80l20-60h160l20 56h80l16-90h184l22 84h78l10-50h70l16 62h84l20-98h180l24 88h56l14-18h86l16 22h24V300z";
const RIDGE =
	"M0 310L90 288L180 300L260 282L360 298L460 280L560 296L680 278L800 294L920 276L1040 292L1160 280L1280 296L1400 282L1520 298L1600 288V320z";

const POLE_PATH = [40, 260, 480, 1240, 1460]
	.map((x) => `M${x} 330v-40h3v40zM${x - 8} 294h19v3h-19z`)
	.join("");
const TIES = Array.from({ length: 34 }, (_, index) => 1036 + index * 17);
const SPOKES = [0, 45, 90, 135];

const LOCO =
	"M1160 318v-38q0-4 4-4h136v42zM1300 352V262h70v90zM1294 262h82v-8h-82zM1372 352v-50h56v50z";
const STACK = "M1174 276l-4-30h-12l-6-14h48l-6 14h-12l-4 30z";
const WAGON_HOOPS = "M50 342v-60M90 342v-62M130 342v-62M170 342v-60";

/** A wheel: rim, hub and spokes, as one stroke. */
function Wheel({ r, x, y }: { r: number; x: number; y: number }) {
	const spokes = SPOKES.map((angle) => {
		const dx = Math.round(Math.cos((angle * Math.PI) / 180) * r);
		const dy = Math.round(Math.sin((angle * Math.PI) / 180) * r);
		return `M${x - dx} ${y - dy}L${x + dx} ${y + dy}`;
	}).join("");
	return (
		<g fill="none" stroke="var(--fof-front)">
			<circle cx={x} cy={y} r={r} strokeWidth="5" />
			<path d={spokes} strokeWidth="2.5" />
		</g>
	);
}

/** A lantern on a post, with the light it throws. */
function Lantern({ x }: { x: number }) {
	return (
		<g>
			<ellipse
				cx={x + 14}
				cy="304"
				fill="var(--fof-lantern-halo)"
				rx="34"
				ry="30"
			/>
			<path
				d={`M${x} 372v-80h3v80zM${x} 292h16v3h-16z`}
				fill="var(--fof-wood-dark)"
			/>
			<path
				d={`M${x + 9} 298h10v14h-10z`}
				fill="var(--fof-lantern)"
				stroke="var(--fof-iron)"
				strokeWidth="2"
			/>
		</g>
	);
}

/** Stars at night, drifting cloud and the wheeling vultures. */
function Sky() {
	return (
		<svg
			aria-hidden
			className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
			preserveAspectRatio="xMidYMin slice"
			viewBox="0 0 1600 440"
		>
			<path d={STARS} fill="var(--fof-star)" />
			<g fill="var(--fof-cloud)">
				<rect height="16" rx="8" width="240" x="760" y="96" />
				<rect height="12" rx="6" width="150" x="820" y="84" />
				<rect height="14" rx="7" width="200" x="1360" y="130" />
			</g>
			<g className="game-drift" fill="var(--fof-vulture)">
				{VULTURES.map(([x, y, scale]) => (
					<path
						d={VULTURE}
						key={x}
						transform={`translate(${x} ${y}) scale(${scale})`}
					/>
				))}
			</g>
		</svg>
	);
}

/** The water tower, the locomotive and the depot on the right. */
function Railroad() {
	return (
		<g>
			<path
				d="M1066 352l8-84h6l-8 84zM1134 352l-8-84h-6l8 84z"
				fill="var(--fof-wood-dark)"
			/>
			<path
				d="M1072 290l52 30M1124 290l-52 30"
				stroke="var(--fof-wood-dark)"
				strokeWidth="3"
			/>
			<path d="M1060 268v-52h80v52z" fill="var(--fof-tank)" />
			<path d="M1054 218l46-24 46 24z" fill="var(--fof-wood-dark)" />
			<path
				d="M1060 232h80M1060 252h80"
				stroke="var(--fof-iron)"
				strokeWidth="3"
			/>
			<path
				d="M1060 244h-22v26"
				fill="none"
				stroke="var(--fof-iron)"
				strokeWidth="5"
			/>

			<path d="M1430 352V262h170v90z" fill="var(--fof-wood)" />
			<path d="M1416 264l22-24h162v24z" fill="var(--fof-roof)" />
			<path
				d="M1452 282h30v30h-30zM1510 282h30v30h-30zM1566 282h30v30h-30z"
				fill="var(--fof-window)"
			/>

			<g className="game-drift" fill="var(--fof-steam)">
				<circle cx="1184" cy="214" r="14" />
				<circle cx="1210" cy="190" r="20" />
				<circle cx="1250" cy="170" r="26" />
				<circle cx="1300" cy="160" r="18" />
			</g>
			<path d={STACK} fill="var(--fof-iron)" />
			<path d={LOCO} fill="var(--fof-iron)" />
			<path
				d="M1220 276a14 14 0 0 1 28 0zM1192 318h108v8h-108zM1260 266h8v10h-8z"
				fill="var(--fof-brass)"
			/>
			<path d="M1170 284h126v6h-126z" fill="var(--fof-iron-light)" />
			<path d="M1316 274h36v24h-36z" fill="var(--fof-window)" />
			<path d="M1160 256h22v18h-22z" fill="var(--fof-iron-light)" />
			<circle cx="1166" cy="265" fill="var(--fof-lantern)" r="5" />
			<path d="M1150 352l20-34h20v34z" fill="var(--fof-iron)" />
			<path
				d="M1160 352l14-26M1170 352l10-20M1180 352l6-12"
				stroke="var(--fof-iron-light)"
				strokeWidth="2"
			/>
			<g fill="var(--fof-iron-light)">
				<circle cx="1240" cy="330" r="22" />
				<circle cx="1288" cy="330" r="22" />
				<circle cx="1204" cy="340" r="12" />
				<circle cx="1400" cy="340" r="12" />
			</g>
			<g fill="var(--fof-iron)">
				<circle cx="1240" cy="330" r="6" />
				<circle cx="1288" cy="330" r="6" />
			</g>
			<path d="M1236 326h56v8h-56z" fill="var(--fof-brass)" />
		</g>
	);
}

export function FofScene() {
	return (
		<>
			<Sky />
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The low sun going down behind the mesas, or the moon. */}
				<circle cx="1080" cy="238" fill="var(--fof-halo)" r="150" />
				<circle cx="1080" cy="238" fill="var(--fof-sun)" r="52" />
				<path d={MESAS} fill="var(--fof-ridge-far)" />
				<path d={RIDGE} fill="var(--fof-ridge)" />
				<rect fill="var(--fof-plain)" height="76" width="1600" y="296" />

				{/* Telegraph poles and the wind pump out on the plain. */}
				<path d={POLE_PATH} fill="var(--fof-pole)" />
				<path
					d="M0 300q20 6 41 0t219 0 220 0M1241 300q110 8 220 0t139 0"
					fill="none"
					stroke="var(--fof-pole)"
					strokeWidth="1.5"
				/>
				<path
					d="M1474 340l6-90h4l6 90zM1476 300h12M1478 276h8"
					fill="none"
					stroke="var(--fof-pump)"
					strokeWidth="3"
				/>
				<path d="M1482 246l30-6v12z" fill="var(--fof-pump)" />
				<g transform="translate(1482 246)">
					<g className="game-sweep">
						<path
							d="M0-20V20M-20 0H20M-14-14L14 14M-14 14L14-14"
							stroke="var(--fof-pump)"
							strokeWidth="3"
						/>
					</g>
				</g>

				<Railroad />
				<g fill="var(--fof-rail)">
					{TIES.map((x) => (
						<rect height="4" key={x} width="10" x={x} y="352" />
					))}
				</g>
				<rect fill="var(--fof-iron)" height="3" width="564" x="1036" y="350" />

				<MainStreet />

				{/* The boardwalk, a hitching rail, a trough and lanterns. */}
				<ellipse cx="710" cy="362" fill="var(--fof-lit-halo)" rx="96" ry="14" />
				<ellipse cx="216" cy="362" fill="var(--fof-lit-halo)" rx="60" ry="10" />
				<path d="M90 352h950v20H90z" fill="var(--fof-plank)" />
				<path
					d="M90 352h950M90 362h950"
					stroke="var(--fof-wood-dark)"
					strokeWidth="2"
				/>
				<path
					d="M600 384v-30h6v30zM664 384v-30h6v30zM596 356h78v6h-78z"
					fill="var(--fof-wood-dark)"
				/>
				<path d="M852 384l6-22h76l6 22z" fill="var(--fof-wood)" />
				<path d="M858 366h76" stroke="var(--fof-tank)" strokeWidth="3" />
				<g fill="var(--fof-wood)">
					<rect height="34" rx="5" width="26" x="530" y="318" />
					<rect height="34" rx="5" width="26" x="1004" y="318" />
					<rect height="28" rx="5" width="24" x="1030" y="324" />
				</g>
				<path
					d="M530 328h26M530 342h26M1004 328h26M1004 342h26M1030 334h24"
					stroke="var(--fof-iron)"
					strokeWidth="2.5"
				/>
				{/* The undertaker's box, stood up against the store. */}
				<path
					d="M566 352l-6-34 8-20h18l8 20-6 34z"
					fill="var(--fof-wood-dark)"
				/>
				<Lantern x={578} />
				<Lantern x={1016} />

				{/* The dusty street, ruts and a tumbleweed rolling through. */}
				<rect fill="var(--fof-ground)" height="68" width="1600" y="372" />
				<path
					d="M0 394q400-10 800 0t800 0M0 412q400 8 800 0t800 0"
					fill="none"
					stroke="var(--fof-rut)"
					strokeWidth="4"
				/>
				<g className="game-drift">
					<g
						fill="none"
						stroke="var(--fof-tumble)"
						strokeWidth="2"
						transform="translate(780 394)"
					>
						<circle r="15" />
						<path d="M-12-6q12-10 22 4t-16 10q-8-8 4-16M-6 10q14 0 18-12" />
					</g>
				</g>

				{/* Up front: a covered wagon, a cart wheel and a skull on a post. */}
				<path
					d="M0 440v-20q200-12 400 0t400 0 400 0 400 0v20z"
					fill="var(--fof-ground-dark)"
				/>
				<path
					d="M20 342q0-62 30-64h110q30 2 30 64z"
					fill="var(--fof-canvas)"
				/>
				<path
					d={WAGON_HOOPS}
					stroke="var(--fof-canvas-shade)"
					strokeWidth="3"
				/>
				<path
					d="M10 372h190v-30H10zM200 362l70 22v4l-72-18z"
					fill="var(--fof-front)"
				/>
				<Wheel r={28} x={50} y={384} />
				<Wheel r={28} x={166} y={384} />
				<Wheel r={22} x={1416} y={414} />
				<path d="M1496 440v-82h10v82z" fill="var(--fof-front)" />
				<path
					d="M1486 360q15-10 30 0l-4 14-11 8-11-8zM1486 360q-14-2-20-16q10 8 22 10zM1516 360q14-2 20-16q-10 8-22 10z"
					fill="var(--fof-bone)"
				/>
				<path
					d="M1492 364h6v5h-6zM1504 364h6v5h-6z"
					fill="var(--fof-front)"
				/>
			</svg>
		</>
	);
}
