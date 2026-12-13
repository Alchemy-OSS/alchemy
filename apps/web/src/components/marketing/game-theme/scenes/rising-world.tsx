import {
	Boat,
	Cabin,
	FrameHouse,
	Mine,
	Oak,
	Spruce,
	stars,
} from "./rising-world-parts";

/**
 * The backdrop of the Rising World page: an original flat illustration of a
 * wide valley of smooth rolling hills at sunrise. The sun climbs out of the
 * far hills, a lake lies still below forested slopes, and on a rise in the
 * middle a timber-frame house is going up: half framed and filled, half bare
 * rafters in scaffolding, a hoist lifting the next beam. A mine opens in the
 * hillside, and a log cabin, a fenced wheat field, stacked stone and timber
 * sit in the meadow. Colours are CSS
 * variables (`--rising-world-*` in themes/rising-world.css): a golden morning,
 * and a clear night with the windows and the lantern lit.
 */

const HIGH_STARS = stars(60, 13, 8, 430);
const LOW_STARS = stars(30, 31, 16, 230);

const RAYS = [-64, -44, -24, -4, 16, 36, 56]
	.map((angle) => {
		const a = ((angle - 90) * Math.PI) / 180;
		const b = ((angle - 84) * Math.PI) / 180;
		const ax = Math.round(1180 + Math.cos(a) * 260);
		const ay = Math.round(264 + Math.sin(a) * 260);
		const bx = Math.round(1180 + Math.cos(b) * 260);
		const by = Math.round(264 + Math.sin(b) * 260);
		return `M1180 264L${ax} ${ay}L${bx} ${by}z`;
	})
	.join("");

const FOREST: [number, number, number][] = [
	[20, 306, 0.8],
	[64, 300, 1],
	[110, 310, 0.75],
	[150, 300, 0.95],
	[1300, 304, 0.8],
	[1340, 296, 1],
	[1390, 302, 0.85],
	[1440, 292, 1.05],
	[1490, 300, 0.9],
	[1540, 290, 1.1],
	[1590, 300, 0.9],
];
const OAKS: [number, number, number][] = [
	[200, 318, 0.9],
	[250, 314, 1.1],
	[960, 334, 0.8],
	[1010, 330, 1],
];
const WHEAT = Array.from({ length: 18 }, (_, index) => {
	const x = 1110 + index * 12;
	return `M${x} 384v-16M${x + 4} 384v-12`;
}).join("");

export function RisingWorldScene() {
	return (
		<>
			{/* Stars and high cloud, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<g fill="var(--rising-world-star)">
					{HIGH_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<g fill="var(--rising-world-cloud)">
					<rect height="14" rx="7" width="200" x="980" y="80" />
					<rect height="10" rx="5" width="110" x="1040" y="70" />
					<rect height="12" rx="6" width="170" x="1360" y="140" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The sky: low stars, the rising sun with its rays, or the moon. */}
				<g fill="var(--rising-world-star)">
					{LOW_STARS.map(({ key, r, x, y }) => (
						<circle cx={x} cy={y} key={key} r={r} />
					))}
				</g>
				<path d={RAYS} fill="var(--rising-world-ray)" />
				<circle cx="1180" cy="264" fill="var(--rising-world-halo)" r="110" />
				<circle cx="1180" cy="264" fill="var(--rising-world-sun)" r="62" />
				<g fill="var(--rising-world-cloud)">
					<rect height="10" rx="5" width="220" x="640" y="214" />
					<rect height="8" rx="4" width="120" x="700" y="228" />
					<rect height="9" rx="4.5" width="160" x="1260" y="200" />
				</g>

				{/* Rolling slate-blue ranges, then the hills the sun climbs out of. */}
				<path
					d="M0 290V226Q90 200 180 214T360 206T540 196T720 176T900 196T1080 250Q1180 284 1280 238T1460 214T1600 212V290z"
					fill="var(--rising-world-range)"
				/>
				<path
					d="M0 300V262Q110 238 230 254T470 248T710 262T950 264T1190 278T1430 260T1600 262V300z"
					fill="var(--rising-world-hill-far)"
				/>

				{/* Forested slopes. */}
				<path
					d="M0 330v-36l90-20 110 14 130-6 120 22 80 26zM1180 330l70-30 120-20 110 8 120-14v56z"
					fill="var(--rising-world-hill)"
				/>
				{FOREST.map(([x, y, scale]) => (
					<Spruce
						fill="var(--rising-world-spruce)"
						key={x}
						scale={scale}
						x={x}
						y={y}
					/>
				))}

				{/* The lake, with a rowing boat. */}
				<path
					d="M220 352q40-24 200-26t300 6q60 10 40 22t-300 12q-220 2-240-14z"
					fill="var(--rising-world-lake)"
				/>
				<path
					d="M300 340h80M440 336h60M560 344h90M360 352h46M500 356h70"
					stroke="var(--rising-world-lake-light)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<Boat x={430} y={348} />

				{/* The mine in the hillside, and the rise the house stands on. */}
				<Mine x={1262} y={334} />
				<path
					d="M560 360q40-36 120-32h260q70 0 110 34z"
					fill="var(--rising-world-meadow-dark)"
				/>
				<FrameHouse />
				{OAKS.map(([x, y, scale]) => (
					<Oak key={x} scale={scale} x={x} y={y} />
				))}

				{/* The meadow. */}
				<path
					d="M0 440V356l120 6 140-4 160 12 160-6 160 4 180-8 160 6 160-8 160 4 200-6V440z"
					fill="var(--rising-world-meadow)"
				/>
				<path d="M760 440l30-82h40l40 82z" fill="var(--rising-world-path)" />

				{/* Stacked stone and timber waiting at the site. */}
				<g>
					<path
						d="M900 380v-12h20v12zM922 380v-12h20v12zM911 368v-12h20v12z"
						fill="var(--rising-world-stone-light)"
					/>
					<path
						d="M900 368h42M920 368v12"
						stroke="var(--rising-world-stone-dark)"
						strokeWidth="2"
					/>
					<g fill="var(--rising-world-log)">
						<rect height="8" rx="4" width="64" x="960" y="372" />
						<rect height="8" rx="4" width="64" x="964" y="364" />
						<rect height="8" rx="4" width="60" x="968" y="356" />
					</g>
					<g fill="var(--rising-world-log-end)">
						<circle cx="964" cy="376" r="4" />
						<circle cx="968" cy="368" r="4" />
						<circle cx="972" cy="360" r="4" />
					</g>
				</g>

				{/* The wheat field behind its fence, and the cabin. */}
				<path
					d={WHEAT}
					stroke="var(--rising-world-wheat)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d="M1100 388h230M1100 376h230M1104 392v-26M1150 392v-26M1196 392v-26M1242 392v-26M1288 392v-26M1326 392v-26"
					stroke="var(--rising-world-beam)"
					strokeWidth="3"
				/>
				<Cabin x={1400} y={384} />
				<g className="game-drift" fill="var(--rising-world-smoke)">
					<circle cx="1442" cy="300" r="7" />
					<circle cx="1450" cy="282" r="10" />
					<circle cx="1462" cy="258" r="13" />
				</g>

				{/* A lantern on a post by the path. */}
				<g>
					<path
						d="M712 396v-64h16"
						fill="none"
						stroke="var(--rising-world-beam)"
						strokeWidth="4"
					/>
					<circle
						cx="726"
						cy="344"
						fill="var(--rising-world-glow-halo)"
						r="22"
					/>
					<path d="M720 338h12v14h-12z" fill="var(--rising-world-window)" />
					<path d="M718 336h16l-8-6z" fill="var(--rising-world-beam)" />
				</g>

				{/* Near trees, rocks and flowers. */}
				<Oak scale={1.7} x={40} y={404} />
				<Oak scale={1.3} x={150} y={410} />
				<Spruce
					fill="var(--rising-world-spruce)"
					scale={1.6}
					x={1560}
					y={410}
				/>
				<g fill="var(--rising-world-rock)">
					<path d="M320 400l8-16 20-6 16 8 6 14z" />
					<path d="M1180 404l6-12 16-4 12 6 4 10z" />
				</g>
				<g fill="var(--rising-world-flower)">
					<circle cx="420" cy="392" r="3" />
					<circle cx="452" cy="398" r="3" />
					<circle cx="600" cy="394" r="3" />
					<circle cx="1050" cy="396" r="3" />
					<circle cx="1090" cy="402" r="3" />
				</g>

				{/* Up front: long grass. */}
				<path
					d="M0 440V410l130-4 170 6 200-6 220 4 200-4 220 6 200-4 260 4V440z"
					fill="var(--rising-world-front)"
				/>
			</svg>
		</>
	);
}
