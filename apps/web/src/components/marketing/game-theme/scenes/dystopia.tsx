/**
 * The backdrop of the Dystopia page: an original flat illustration of a
 * megacity street. A stepped corporate arcology rises in the middle with a
 * beacon on its spire, a maglev train crosses on its rail, neon panels hang on
 * the blocks around it, and down on the wet street stands a jack-in terminal
 * with its screen lit. Above, the lattice of cyberspace shows through the
 * smog. Colours are CSS variables (`--dys-*` in themes/dystopia.css): a smoggy
 * daybreak, and a rainy night when the neon and the windows come on.
 */

/** Lit windows of a block, in a repeatable pattern so server and browser agree. */
function lit(x: number, y: number, cols: number, rows: number, seed: number) {
	return Array.from({ length: cols * rows }, (_, index) => index)
		.filter((index) => (index * 7 + seed) % 5 > 1)
		.map(
			(index) =>
				`M${x + (index % cols) * 12} ${y + Math.floor(index / cols) * 14}h6v8h-6z`
		)
		.join("");
}

/** The far skyline, as one stepped outline. */
const FAR = `M0 372${Array.from({ length: 32 }, (_, index) => {
	const top = 360 - (84 + ((index * 47) % 11) * 13);
	return `V${top}h${48 + (index % 3) * 6}`;
}).join("")}V372z`;

const FAR_LIGHTS = Array.from({ length: 70 }, (_, index) => {
	const x = (index * 151) % 1600;
	const y = 250 + ((index * 37) % 90);
	return `M${x} ${y}h3v4h-3z`;
}).join("");

const RAIN = Array.from({ length: 74 }, (_, index) => {
	const x = (index * 149) % 1640;
	const y = (index * 67) % 380;
	return `M${x} ${y}l-7 22`;
}).join("");

const NET_RAYS = Array.from({ length: 15 }, (_, index) => {
	const x = 560 + index * 80;
	return `M1180-40L${x} 230`;
}).join("");
const NET_RINGS = [34, 62, 100, 150, 214]
	.map((y) => `M${1180 - (y + 40) * 2.7} ${y}H${1180 + (y + 40) * 2.7}`)
	.join("");
const PACKETS: [number, number][] = [
	[866, 168],
	[1012, 100],
	[1290, 62],
	[1418, 150],
	[1528, 206],
	[1134, 34],
];

const PYLONS = [80, 300, 520, 980, 1200, 1420];

/** A tall vertical sign of lit segments. */
function Sign({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<g>
			<rect fill="var(--dys-front)" height="96" width="18" x={x} y={y} />
			<path
				d={`M${x + 4} ${y + 6}h10v14h-10zM${x + 4} ${y + 26}h10v14h-10zM${x + 4} ${y + 46}h10v14h-10zM${x + 4} ${y + 66}h10v24h-10z`}
				fill={fill}
			/>
		</g>
	);
}

/** A neon panel: a frame, a glow behind it and a pattern of bars. */
function Panel({
	fill,
	height,
	width,
	x,
	y,
}: {
	fill: string;
	height: number;
	width: number;
	x: number;
	y: number;
}) {
	return (
		<g>
			<rect
				fill="var(--dys-neon-halo)"
				height={height + 24}
				rx="12"
				width={width + 24}
				x={x - 12}
				y={y - 12}
			/>
			<rect fill="var(--dys-front)" height={height} width={width} x={x} y={y} />
			<rect
				fill="none"
				height={height - 8}
				stroke={fill}
				strokeWidth="2"
				width={width - 8}
				x={x + 4}
				y={y + 4}
			/>
			<path
				d={`M${x + 12} ${y + height / 2}l14-12 14 12 14-12 14 12M${x + 12} ${y + height - 14}h${width - 24}`}
				fill="none"
				stroke={fill}
				strokeWidth="3"
			/>
		</g>
	);
}

export function DystopiaScene() {
	return (
		<>
			{/* Stars, and the lattice of cyberspace with packets running on it. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path
					d={FAR_LIGHTS}
					fill="var(--dys-star)"
					transform="translate(0 -236)"
				/>
				<g fill="none" stroke="var(--dys-net)" strokeWidth="1.2">
					<path d={NET_RAYS} />
					<path d={NET_RINGS} />
				</g>
				<g className="game-pulse" fill="var(--dys-packet)">
					{PACKETS.map(([x, y]) => (
						<rect height="6" key={`${x}-${y}`} width="6" x={x - 3} y={y - 3} />
					))}
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* A sun or a moon behind the smog. */}
				<circle cx="1180" cy="170" fill="var(--dys-halo)" r="110" />
				<circle cx="1180" cy="170" fill="var(--dys-sun)" r="56" />
				<g fill="var(--dys-haze)">
					<rect height="6" rx="3" width="260" x="1040" y="176" />
					<rect height="4" rx="2" width="160" x="1110" y="194" />
					<rect height="5" rx="2.5" width="220" x="640" y="226" />
				</g>

				{/* The far city, with a scatter of lights. */}
				<path d={FAR} fill="var(--dys-far)" />
				<path d={FAR_LIGHTS} fill="var(--dys-far-window)" />

				{/* Blocks on the left: a billboard and a tall sign. */}
				<g fill="var(--dys-mid)">
					<path d="M0 372V214h66v-14h40v14h52v158zM158 372V236h126v136zM296 372V206h40v-10h80v10h60v166z" />
				</g>
				<g fill="var(--dys-mid-light)">
					<rect height="158" width="12" x="146" y="214" />
					<rect height="166" width="14" x="462" y="206" />
				</g>
				<g fill="var(--dys-window)">
					<path d={lit(14, 232, 9, 9, 1)} />
					<path d={lit(172, 252, 8, 8, 3)} />
					<path d={lit(312, 296, 12, 5, 2)} />
				</g>
				<Panel
					fill="var(--dys-neon-alt)"
					height={64}
					width={120}
					x={320}
					y={218}
				/>
				<Sign fill="var(--dys-neon)" x={262} y={246} />

				{/* Blocks on the right: a wide screen and another sign. */}
				<g fill="var(--dys-mid)">
					<path d="M1100 372V176h40v-16h60v16h56v196zM1256 372V226h160v146zM1416 372V150h184v222z" />
				</g>
				<g fill="var(--dys-mid-light)">
					<rect height="196" width="12" x="1100" y="176" />
					<rect height="222" width="14" x="1416" y="150" />
				</g>
				<g fill="var(--dys-window)">
					<path d={lit(1120, 196, 11, 12, 4)} />
					<path d={lit(1272, 242, 12, 9, 0)} />
					<path d={lit(1438, 270, 13, 7, 2)} />
				</g>
				<Panel fill="var(--dys-neon)" height={76} width={140} x={1440} y={172} />
				<Sign fill="var(--dys-neon-alt)" x={1236} y={232} />

				{/* The arcology: stepped shafts, a landing ring and a spire. */}
				<g>
					<path
						d="M800 10v40"
						stroke="var(--dys-tower-edge)"
						strokeWidth="3"
					/>
					<path d="M770 74l10-26h40l10 26z" fill="var(--dys-tower)" />
					<rect fill="var(--dys-tower)" height="80" width="96" x="752" y="72" />
					<rect
						fill="var(--dys-tower)"
						height="118"
						width="148"
						x="726"
						y="148"
					/>
					<rect
						fill="var(--dys-tower)"
						height="112"
						width="208"
						x="696"
						y="262"
					/>
					<g fill="var(--dys-tower-light)">
						<rect height="80" width="22" x="826" y="72" />
						<rect height="118" width="32" x="842" y="148" />
						<rect height="112" width="44" x="860" y="262" />
					</g>
					<g fill="var(--dys-window)">
						<path d={lit(762, 84, 5, 5, 0)} />
						<path d={lit(736, 160, 8, 7, 2)} />
						<path d={lit(708, 276, 11, 6, 1)} />
					</g>
					<path
						d="M752 72v80M848 72v80M726 148v118M874 148v118M696 262v112M904 262v112"
						stroke="var(--dys-neon)"
						strokeWidth="2"
					/>
					<rect fill="var(--dys-neon)" height="226" width="4" x="798" y="148" />
					<ellipse
						cx="800"
						cy="148"
						fill="none"
						rx="104"
						ry="10"
						stroke="var(--dys-tower-edge)"
						strokeWidth="4"
					/>
					<g fill="var(--dys-beacon)">
						<circle cx="700" cy="150" r="2.5" />
						<circle cx="900" cy="150" r="2.5" />
						<circle cx="800" cy="158" r="2.5" />
					</g>
					<g className="game-pulse">
						<circle cx="800" cy="10" fill="var(--dys-beacon-halo)" r="14" />
						<circle cx="800" cy="10" fill="var(--dys-beacon)" r="5" />
					</g>
				</g>

				{/* A hover car slipping between the towers. */}
				<g className="game-drift" transform="translate(1000 206)">
					<ellipse cx="0" cy="14" fill="var(--dys-neon-halo)" rx="44" ry="8" />
					<path
						d="M-40 6l12-12h18l8-10h30l14 10h14l6 12-6 6h-90z"
						fill="var(--dys-car)"
					/>
					<path d="M-6-14h26l10 8H-12z" fill="var(--dys-car-light)" />
					<circle cx="40" cy="6" fill="var(--dys-beacon)" r="2.5" />
					<rect fill="var(--dys-neon)" height="2" width="70" x="-36" y="14" />
				</g>

				{/* The maglev rail, its pylons and a train. */}
				<g fill="var(--dys-rail)">
					<rect height="10" width="1600" y="296" />
					{PYLONS.map((x) => (
						<path d={`M${x - 8} 306h16l-4 66h-8z`} key={x} />
					))}
				</g>
				<rect fill="var(--dys-neon)" height="2" width="1600" y="306" />
				<g>
					<path
						d="M520 294v-24q0-6 6-6h214q24 0 34 22l4 8z"
						fill="var(--dys-train)"
					/>
					<path
						d="M536 272h28v10h-28zM574 272h28v10h-28zM612 272h28v10h-28zM650 272h28v10h-28zM688 272h28v10h-28zM744 272h14l10 10h-24z"
						fill="var(--dys-train-window)"
					/>
					<rect fill="var(--dys-neon-alt)" height="3" width="258" x="520" y="286" />
				</g>

				{/* Rain over everything. */}
				<path
					d={RAIN}
					stroke="var(--dys-rain)"
					strokeLinecap="round"
					strokeWidth="1.5"
				/>

				{/* The street: wet asphalt with the neon lying in it. */}
				<rect fill="var(--dys-street)" height="68" width="1600" y="372" />
				<rect fill="var(--dys-street-light)" height="4" width="1600" y="372" />
				<g fill="var(--dys-puddle)">
					<ellipse cx="420" cy="404" rx="70" ry="5" />
					<ellipse cx="820" cy="412" rx="110" ry="6" />
					<ellipse cx="1250" cy="402" rx="80" ry="5" />
				</g>
				<path
					d="M380 404h60M780 412h50M846 412h28M1216 402h56"
					stroke="var(--dys-neon-alt)"
					strokeLinecap="round"
					strokeWidth="2"
				/>
				<path
					d="M396 398h30M800 406h40M1230 396h30"
					stroke="var(--dys-neon)"
					strokeLinecap="round"
					strokeWidth="2"
				/>

				{/* A grate venting steam. */}
				<rect fill="var(--dys-front)" height="6" width="54" x="452" y="370" />
				<g className="game-drift" fill="var(--dys-steam)">
					<circle cx="472" cy="352" r="10" />
					<circle cx="486" cy="330" r="14" />
					<circle cx="474" cy="304" r="18" />
				</g>

				{/* The jack-in terminal, screen lit, its cable trailing. */}
				<g>
					<ellipse
						cx="626"
						cy="318"
						fill="var(--dys-screen-halo)"
						rx="56"
						ry="40"
					/>
					<path d="M596 374V292l8-12h44l8 12v82z" fill="var(--dys-terminal)" />
					<path d="M640 280h8l8 12v82h-16z" fill="var(--dys-front)" />
					<rect fill="var(--dys-screen)" height="30" width="34" x="602" y="294" />
					<path
						d="M607 302h12M607 309h22M607 316h8M619 316h10"
						stroke="var(--dys-front)"
						strokeWidth="2"
					/>
					<path
						d="M604 334h8v6h-8zM616 334h8v6h-8zM628 334h8v6h-8zM604 344h8v6h-8zM616 344h8v6h-8zM628 344h8v6h-8z"
						fill="var(--dys-terminal-key)"
					/>
					<path
						d="M650 360q30 0 34 14t40 8q30-4 44 10"
						fill="none"
						stroke="var(--dys-cable)"
						strokeWidth="4"
					/>
					<circle cx="618" cy="286" fill="var(--dys-beacon)" r="2" />
				</g>

				{/* A security barrier across the corporate side. */}
				<g>
					<rect fill="var(--dys-front)" height="56" width="10" x="946" y="318" />
					<rect fill="var(--dys-front)" height="56" width="10" x="1066" y="318" />
					<rect fill="var(--dys-front)" height="12" width="130" x="941" y="328" />
					<path
						d="M948 328l10 12M968 328l10 12M988 328l10 12M1008 328l10 12M1028 328l10 12M1048 328l10 12"
						stroke="var(--dys-neon)"
						strokeWidth="5"
					/>
					<rect fill="var(--dys-front)" height="18" width="22" x="1004" y="356" />
					<circle cx="951" cy="312" fill="var(--dys-neon-alt)" r="4" />
				</g>

				{/* Up front: a railing, cables sagging from a wall and a lamp. */}
				<g fill="var(--dys-front)">
					<path d="M0 440V412h1600v28z" />
					<path d="M0 252h30v160H0zM1570 230h30v182h-30z" />
					<path d="M200 412v-30h6v30zM520 412v-30h6v30zM1100 412v-30h6v30zM1380 412v-30h6v30z" />
				</g>
				<path
					d="M0 384h1600"
					stroke="var(--dys-front)"
					strokeWidth="4"
				/>
				<path
					d="M30 262q90 60 170 24M30 280q140 70 266 20M1570 244q-80 56-170 30"
					fill="none"
					stroke="var(--dys-cable)"
					strokeWidth="2.5"
				/>
				<g>
					<path
						d="M1318 412V292h6v-8h26"
						fill="none"
						stroke="var(--dys-front)"
						strokeWidth="5"
					/>
					<ellipse
						cx="1344"
						cy="296"
						fill="var(--dys-lamp-halo)"
						rx="30"
						ry="22"
					/>
					<rect fill="var(--dys-lamp)" height="5" width="20" x="1334" y="286" />
				</g>
			</svg>
		</>
	);
}
