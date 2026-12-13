import { Block, Fire, LabPipes, Tower } from "./kf2-parts";

/**
 * The backdrop of the Killing Floor 2 page: an original flat illustration of
 * Paris after the outbreak. The lattice tower rises over domes and chimney
 * pots under a smoke-red sky; Haussmann blocks with zinc mansards line the
 * boulevard, two top floors are burning. In the street stand a metro
 * entrance with its iron arch and lamps, an advertising column and an
 * overturned car behind a barricade; the pipework of a hidden lab runs along
 * the foreground. Colours are CSS variables (`--kf2-*` in themes/kf2.css): a
 * grey day under ash, and a night lit only by the fires.
 */

const EMBERS = Array.from({ length: 40 }, (_, index) => {
	const x = 560 + ((index * 157) % 1040);
	const y = 10 + ((index * 67) % 200);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

const FAR =
	"M0 330V292h40v-12h30v12h50v-20h20v-8h20v28h60v-16h40v16h40v-24h24v24h60l6-20 20-14 20 14 6 20h40v-18h40v18h60v-30h12v30h80v-22h30v22h90v-16h40v16h60l10-36 30-22 30 22 10 36h50v-20h36v20h70v-28h24v28h60v-14h50v14h70v-24h30v24h80v-18h40v18h40V330z";
const BLOCKS: [number, number, number][] = [
	[0, 150, 230],
	[154, 130, 246],
	[288, 160, 222],
	[452, 120, 258],
	[1030, 130, 250],
	[1164, 150, 218],
	[1318, 120, 238],
	[1442, 158, 212],
];
const COLUMN_BANDS = "M1004 296h44v6h-44zM1004 336h44v6h-44z";
const ARCH_RAIL =
	"M594 352v-30M610 352v-30M626 352v-30M642 352v-30M658 352v-30M674 352v-30M690 352v-30";

export function Kf2Scene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path className="game-pulse" d={EMBERS} fill="var(--kf2-ember)" />
				<g fill="var(--kf2-cloud)">
					<rect height="22" rx="11" width="360" x="880" y="60" />
					<rect height="16" rx="8" width="220" x="960" y="44" />
					<rect height="18" rx="9" width="280" x="1280" y="120" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* A sun gone red behind smoke, or the moon through it. */}
				<circle cx="1180" cy="120" fill="var(--kf2-halo)" r="120" />
				<circle cx="1180" cy="120" fill="var(--kf2-sun)" r="44" />

				<path d={FAR} fill="var(--kf2-far)" />
				<ellipse cx="800" cy="300" fill="var(--kf2-haze)" rx="860" ry="70" />
				<Tower />
				<ellipse cx="800" cy="340" fill="var(--kf2-haze)" rx="600" ry="40" />

				{BLOCKS.map(([x, w, top]) => (
					<Block key={x} lit={x % 5} top={top} w={w} x={x} />
				))}
				<Fire x={504} y={264} />
				<Fire x={1236} y={228} />

				{/* The boulevard: pavement, kerb and road. */}
				<rect fill="var(--kf2-pave)" height="14" width="1600" y="352" />
				<rect fill="var(--kf2-road)" height="74" width="1600" y="366" />
				<path
					d="M120 398h80M320 398h80M1200 398h80M1400 398h80"
					stroke="var(--kf2-line)"
					strokeWidth="4"
				/>

				{/* A metro entrance: iron arch, rail and two lamps. */}
				<path
					d="M586 352v-70q56-40 112 0v70h-8v-66q-48-32-96 0v66z"
					fill="var(--kf2-iron)"
				/>
				<path d={ARCH_RAIL} stroke="var(--kf2-iron)" strokeWidth="3" />
				<path d="M586 322h112v4H586z" fill="var(--kf2-iron)" />
				<path d="M612 270h60v12h-60z" fill="var(--kf2-sign)" />
				<g fill="var(--kf2-lamp)">
					<ellipse cx="586" cy="276" rx="8" ry="12" />
					<ellipse cx="698" cy="276" rx="8" ry="12" />
				</g>

				{/* An advertising column. */}
				<path d="M1008 352v-90h36v90z" fill="var(--kf2-column)" />
				<path d={COLUMN_BANDS} fill="var(--kf2-column-dark)" />
				<path
					d="M1000 264h52v-8h-52zM1008 256q18-28 36 0z"
					fill="var(--kf2-column-dark)"
				/>
				<path d="M1012 304h28v28h-28z" fill="var(--kf2-poster)" />

				{/* An overturned car and a barricade of planks and tyres. */}
				<path
					d="M818 392l8-34h120l14 20 30 4v10zM846 358l16-22h62l14 22z"
					fill="var(--kf2-car)"
				/>
				<path
					d="M856 356l10-14h20v14zM896 356v-14h22l10 14z"
					fill="var(--kf2-glass)"
				/>
				<g fill="var(--kf2-tyre)">
					<circle cx="852" cy="352" r="14" />
					<circle cx="950" cy="352" r="14" />
					<circle cx="480" cy="414" r="18" />
					<circle cx="1100" cy="414" r="18" />
				</g>
				<path
					d="M440 392l220 24M440 412l220-12M1060 400l200 14"
					stroke="var(--kf2-plank)"
					strokeWidth="10"
				/>
				<path
					d="M470 380l-12 50M640 384l10 46M1090 390l-6 40M1240 392l8 38"
					stroke="var(--kf2-iron)"
					strokeWidth="6"
				/>

				{/* Up front: the lab pipes along the bottom. */}
				<path d="M0 440v-12q800-10 1600 0v12z" fill="var(--kf2-front)" />
				<LabPipes />
			</svg>
		</>
	);
}
