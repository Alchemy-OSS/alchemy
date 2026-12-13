import {
	Banner,
	Cottage,
	crenels,
	Fire,
	Flag,
	Ladder,
	Pennant,
	stars,
	Tent,
	Torch,
	Tower,
	Trebuchet,
} from "./chivalry-parts";

/**
 * The backdrop of the Chivalry page: an original flat illustration of a
 * castle siege. A curtain wall with square towers, a twin-towered gatehouse
 * and a keep stands on a low mound, hung with blue banners; ladders lean on
 * the wall, a trebuchet in the field has just thrown, and the besiegers' red
 * flags and striped tents fill the plain while a village burns on the far
 * hills. Colours are CSS variables (`--chv-*` in themes/chivalry.css): a
 * clear summer day, and a night lit by torches and fire.
 */

const HIGH_STARS = stars(60, 11, 8, 430);
const LOW_STARS = stars(30, 29, 16, 230);

const FAR_TREES: [number, number][] = [
	[20, 16],
	[52, 12],
	[84, 18],
	[118, 13],
	[150, 15],
	[1004, 12],
	[1034, 16],
	[1066, 12],
	[1556, 15],
	[1588, 12],
];

const VILLAGE: [number, number][] = [
	[1240, 216],
	[1272, 210],
	[1336, 204],
	[1408, 208],
	[1444, 212],
];
const BURNING: [number, number, number][] = [
	[1304, 206, 1],
	[1372, 206, 1.2],
	[1476, 214, 0.8],
];

const TUFT = "l-3-10 5 6 1-13 4 12 3-16 3 15 4-11 1 9 5-7-3 15z";
const FRONT_TUFTS = [
	30, 180, 330, 470, 620, 760, 900, 1060, 1210, 1350, 1500,
];
const STAKES = [80, 128, 176, 1320, 1368, 1416];

export function ChivalryScene() {
	return (
		<>
			{/* Stars, high cloud and crows, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--chv-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--chv-cloud)">
					<rect height="9" rx="4.5" width="240" x="990" y="84" />
					<rect height="6" rx="3" width="130" x="1060" y="100" />
					<rect height="8" rx="4" width="190" x="1340" y="150" />
				</g>
				<path
					d="M1050 70q6-5 12 0q6-5 12 0M1092 88q5-4 10 0q5-4 10 0M1130 62q5-4 10 0q5-4 10 0"
					fill="none"
					stroke="var(--chv-bird)"
					strokeWidth="2"
				/>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, the sun or the moon, bars of cloud. */}
				<g fill="var(--chv-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<circle cx="1180" cy="118" fill="var(--chv-halo)" r="84" />
				<circle cx="1180" cy="118" fill="var(--chv-sun)" r="44" />
				<g fill="var(--chv-moon-mark)">
					<circle cx="1166" cy="104" r="8" />
					<circle cx="1194" cy="128" r="10" />
					<circle cx="1172" cy="136" r="4" />
				</g>
				<g fill="var(--chv-cloud)">
					<rect height="8" rx="4" width="200" x="300" y="222" />
					<rect height="6" rx="3" width="110" x="360" y="236" />
					<rect height="8" rx="4" width="220" x="940" y="176" />
					<rect height="6" rx="3" width="120" x="1380" y="232" />
				</g>

				{/* The far hills, and the burning village on them. */}
				<path
					d="M0 300V262l80-8 90 6 110-14 120 10 100-6 120 8 90-16 110-4 100-22 90 10 110-26 100 12 90-18 100 10 90 6 100-4V300z"
					fill="var(--chv-hill-far)"
				/>
				<g className="game-drift" fill="var(--chv-smoke)">
					<path d="M1298 190q-6-40 20-62q18-30 54-40q30-6 40 14q-30 6-46 30q-16 26-50 58z" />
					<path d="M1368 190q-4-36 24-58q22-28 56-34q26 0 30 18q-28 2-46 26q-20 26-56 48z" />
					<circle cx="1362" cy="96" r="20" />
					<circle cx="1452" cy="98" r="22" />
				</g>
				{VILLAGE.map(([x, y]) => (
					<Cottage key={x} x={x} y={y} />
				))}
				<path
					d="M1338 204v-30l6-18 6 18v30z"
					fill="var(--chv-village-roof)"
				/>
				{BURNING.map(([x, y, scale]) => (
					<g key={x}>
						<Cottage x={x} y={y} />
						<Fire scale={scale} x={x} y={y - 18} />
					</g>
				))}
				<path
					d="M0 300V278l120-6 140 8 130-10 150 6 140-4 160 8 150-12 140-14 150-6 140 10 150-4 130 6V300z"
					fill="var(--chv-hill)"
				/>
				<g fill="var(--chv-forest)">
					{FAR_TREES.map(([x, r]) => (
						<circle cx={x} cy={282 - r / 2} key={x} r={r} />
					))}
				</g>

				{/* The plain, with rows of crops. */}
				<path
					d="M0 440V296l200-4 200 6 200-4 200 2 200-2 200 4 200-4 200 2V440z"
					fill="var(--chv-field)"
				/>
				<path
					d="M30 316h150M60 330h190M20 346h120M1110 314h160M1300 322h200M1460 336h120"
					stroke="var(--chv-field-light)"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* The mound the castle stands on. */}
				<path
					d="M330 368C380 342 416 338 440 338H900C944 338 984 348 1034 368z"
					fill="var(--chv-mound)"
				/>

				{/* The keep, behind the wall, with a turret and its banner. */}
				<rect fill="var(--chv-stone)" height="116" width="88" x="744" y="152" />
				<rect
					fill="var(--chv-stone-light)"
					height="116"
					width="26"
					x="806"
					y="152"
				/>
				<rect
					fill="var(--chv-stone-dark)"
					height="7"
					width="96"
					x="740"
					y="152"
				/>
				<path d={crenels(740, 152, 96)} fill="var(--chv-stone)" />
				<rect fill="var(--chv-stone)" height="28" width="24" x="746" y="128" />
				<path d={crenels(743, 128, 30)} fill="var(--chv-stone)" />
				<Pennant x={758} y={119} />
				<Banner fill="var(--chv-blue)" height={64} x={790} y={172} />

				{/* The curtain wall. */}
				<rect fill="var(--chv-stone)" height="80" width="456" x="440" y="262" />
				<path d={crenels(440, 262, 456)} fill="var(--chv-stone)" />
				<path
					d="M440 268h456M440 296h456M440 322h456M480 268v28M540 296v26M612 268v28M760 296v26M840 268v28M500 322v20M800 322v20"
					opacity="0.5"
					stroke="var(--chv-stone-dark)"
					strokeWidth="2"
				/>
				<Banner fill="var(--chv-blue)" x={545} y={272} />
				<Banner fill="var(--chv-blue)" x={772} y={272} />

				{/* Towers along the wall, and the gatehouse. */}
				<Tower bottom={344} top={222} width={50} x={420} />
				<Tower bottom={344} top={238} width={40} x={566} />
				<Tower bottom={344} top={226} width={50} x={846} />
				<Pennant x={871} y={217} />
				<rect fill="var(--chv-stone)" height="120" width="48" x="666" y="224" />
				<path d={crenels(666, 224, 48)} fill="var(--chv-stone)" />
				<path
					d="M670 232h6v7h-6zM682 232h6v7h-6zM694 232h6v7h-6zM706 232h6v7h-6z"
					fill="var(--chv-slit)"
				/>
				<Tower bottom={344} top={206} width={34} x={632} />
				<Tower bottom={344} top={206} width={34} x={714} />
				<Pennant x={649} y={197} />
				<Pennant x={731} y={197} />
				<Banner fill="var(--chv-blue)" height={30} x={690} y={246} />
				<path
					d="M672 344v-40a18 18 0 0 1 36 0v40z"
					fill="var(--chv-gate)"
				/>
				<path
					d="M680 289v55M690 286v58M700 289v55M672 306h36M672 324h36"
					stroke="var(--chv-iron)"
					strokeWidth="2"
				/>
				<path d="M672 344h36l40 64H632z" fill="var(--chv-path)" />

				{/* Torches on the battlements. */}
				<Torch x={482} y={253} />
				<Torch x={622} y={253} />
				<Torch x={690} y={215} />
				<Torch x={792} y={253} />
				<Torch x={900} y={217} />

				{/* Ladders against the wall. */}
				<Ladder foot={[492, 366]} top={[502, 256]} />
				<Ladder foot={[818, 366]} top={[808, 256]} />

				{/* The besiegers' field: flags, a far trebuchet and the camp. */}
				<Trebuchet scale={0.5} x={250} y={356} />
				<Flag fill="var(--chv-red)" height={96} x={392} y={384} />
				<Flag fill="var(--chv-red)" height={78} x={556} y={398} />
				<Flag fill="var(--chv-red)" height={110} x={1108} y={384} />
				<Tent height={48} width={70} x={1190} y={372} />
				<Tent height={62} width={96} x={1290} y={370} />
				<Tent height={46} width={72} x={1396} y={374} />
				<Tent height={56} width={90} x={1500} y={372} />

				{/* The trebuchet, its stones piled beside it. */}
				<Trebuchet x={958} y={382} />
				<g fill="var(--chv-boulder)">
					<circle cx="1044" cy="376" r="7" />
					<circle cx="1058" cy="376" r="7" />
					<circle cx="1051" cy="365" r="7" />
				</g>

				{/* The near ground, with spent arrows stuck in it. */}
				<path
					d="M0 440V388l120-6 160 6 180-4 200 6 160-4 200 4 180-6 200 4 200-2V440z"
					fill="var(--chv-near)"
				/>
				<path
					d="M760 400l6-20M774 404l3-21M1148 398l7-19M300 398l5-20M316 400l2-18"
					stroke="var(--chv-ink)"
					strokeWidth="2"
				/>
				<path
					d="M766 380l-3-5 6 1zM777 383l-2-6 5 3zM1155 379l-2-6 6 2zM305 378l-3-5 6 1zM318 382l-2-6 5 2z"
					fill="var(--chv-tent)"
				/>

				{/* Up front: dark turf and rows of sharpened stakes. */}
				<g stroke="var(--chv-front)" strokeLinecap="round">
					{STAKES.map((x) => (
						<path d={`M${x} 412l26-36M${x + 26} 412L${x} 376`} key={x} strokeWidth="5" />
					))}
					<path d="M70 398h150M1310 398h150" strokeWidth="6" />
				</g>
				<g fill="var(--chv-front)">
					<path d="M0 440V408l100-4 160 6 170-6 150 4 180-4 160 6 170-4 160 4 150-6 200 2V440z" />
					{FRONT_TUFTS.map((x) => (
						<path d={`M${x} 408${TUFT}`} key={x} />
					))}
				</g>
			</svg>
		</>
	);
}
