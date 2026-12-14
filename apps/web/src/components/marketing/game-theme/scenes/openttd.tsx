import {
	House,
	Industry,
	Train,
	Tree,
	Vehicles,
	Viaduct,
} from "./openttd-parts";

/**
 * The backdrop of the OpenTTD page: an original flat illustration of a
 * temperate transport map. A tank engine pulls four coaches over a brick
 * viaduct across a river valley; a small town of gabled houses sits on the
 * left, a coal mine and a power station work on the right. A bus and a
 * lorry run on the front road past crop fields and a semaphore signal.
 * Colours are CSS variables (`--openttd-*` in themes/openttd.css): a bright
 * company day, and a night with lit windows and the engine's lamp.
 */

const STARS = Array.from({ length: 36 }, (_, index) => {
	const x = 620 + ((index * 151) % 960);
	const y = 14 + ((index * 59) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

const HILLS_FAR =
	"M0 300q130-40 260-30t300-20q170-30 320 14t300-22q220-26 420 18V340H0z";
const HILLS = "M0 320q160-30 330-14t270-6 300 8 360-12 340 10V352H0z";
const FIELDS =
	"M0 372h140l-40 68H0zM160 372h120l-40 68H120zM300 372h120l-40 68H260zM440 372h60l-14 24h-60z";
const FIELD_ROWS =
	"M20 384h104M12 398h104M4 412h104M180 384h92M172 398h92M164 412h92M320 384h92M312 398h92M304 412h92";
const HOUSES: [number, number, number, number][] = [
	[70, 320, 30, 22],
	[128, 314, 34, 28],
	[192, 322, 28, 20],
	[244, 316, 36, 30],
	[306, 324, 26, 20],
];
const TREES: [number, number, number][] = [
	[30, 336, 0.9],
	[350, 334, 0.8],
	[1170, 344, 1],
	[1330, 340, 0.9],
	[1560, 352, 1.1],
	[520, 380, 1.2],
	[1130, 438, 1.1],
];

export function OpenttdScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--openttd-star)" />
				<g fill="var(--openttd-cloud)">
					<rect height="22" rx="11" width="190" x="700" y="70" />
					<rect height="18" rx="9" width="120" x="740" y="56" />
					<rect height="20" rx="10" width="230" x="1180" y="40" />
					<rect height="16" rx="8" width="150" x="1340" y="110" />
				</g>
				{/* A small airliner far off, on approach. */}
				<path
					d="M1010 120h56l10-4h6l-4 6 4 6h-6l-10-4h-56zM1032 120l-10-12h8l16 12zM1032 124l-10 12h8l16-12z"
					fill="var(--openttd-plane)"
				/>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				<circle cx="1240" cy="110" fill="var(--openttd-halo)" r="80" />
				<circle cx="1240" cy="110" fill="var(--openttd-sun)" r="30" />

				<path d={HILLS_FAR} fill="var(--openttd-hill-far)" />
				<path d={HILLS} fill="var(--openttd-hill)" />
				<Industry />

				{/* The town and its church on the left bank. */}
				<path
					d="M350 330v-48h20v48zM353 282l7-56 7 56z"
					fill="var(--openttd-wall-shade)"
				/>
				{HOUSES.map(([x, y, w, h], index) => (
					<House
						h={h}
						key={x}
						roof={
							index % 2 === 0
								? "var(--openttd-roof)"
								: "var(--openttd-roof-slate)"
						}
						w={w}
						x={x}
						y={y}
					/>
				))}

				{/* The valley: river under the arches, then the viaduct and train. */}
				<rect
					fill="var(--openttd-water)"
					height="26"
					width="800"
					x="372"
					y="320"
				/>
				<path
					d="M420 330h60M560 336h90M760 330h70M930 336h80"
					stroke="var(--openttd-water-light)"
					strokeWidth="3"
				/>
				<Viaduct />
				<Train />

				{/* A semaphore signal at the end of the viaduct, arm down. */}
				<path
					d="M1146 262v-46h4v46zM1150 220l26 8-2 6-24-8z"
					fill="var(--openttd-steel)"
				/>
				<circle cx="1148" cy="214" fill="var(--openttd-lamp)" r="4" />

				{/* Front land: fields, road, trees and a fence. */}
				<path d="M0 352h1600v88H0z" fill="var(--openttd-grass)" />
				<path d={FIELDS} fill="var(--openttd-field)" />
				<path
					d={FIELD_ROWS}
					stroke="var(--openttd-field-dark)"
					strokeWidth="4"
				/>
				<path d="M460 392h1140v22H440z" fill="var(--openttd-road)" />
				<path
					d="M520 403h30M600 403h30M760 403h30M920 403h30M1080 403h30M1400 403h30M1520 403h30"
					stroke="var(--openttd-road-line)"
					strokeWidth="3"
				/>
				<Vehicles />
				{TREES.map(([x, y, s]) => (
					<Tree key={x} s={s} x={x} y={y} />
				))}
				<path d="M0 440v-12q800-8 1600 0v12z" fill="var(--openttd-front)" />
				<path
					d="M1180 434v-22h4v22zM1240 434v-22h4v22zM1300 434v-22h4v22zM1360 434v-22h4v22zM1176 418h190v4h-190z"
					fill="var(--openttd-fence)"
				/>
			</svg>
		</>
	);
}
