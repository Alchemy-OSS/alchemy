import { IceCeiling, Leviathan, Sonar, Submarine } from "./barotrauma-parts";

/**
 * The backdrop of the Barotrauma page: an original flat illustration of a
 * submarine deep under the ice of Europa. The ice ceiling hangs over the
 * water with pale light falling through it; the cut-away sub shows its crew
 * deck, reactor, engine and command rooms and sends sonar rings into the
 * dark, where a huge finned shape drifts far off. Alien ruins stand on the
 * seabed. Colours are CSS variables (`--baro-*` in themes/barotrauma.css):
 * pale teal water by day, a black abyss with lit rooms by night.
 */

const SNOW = Array.from({ length: 40 }, (_, index) => {
	const x = 620 + ((index * 151) % 980);
	const y = 70 + ((index * 67) % 330);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

const BUBBLES: [number, number, number][] = [
	[796, 112, 5],
	[812, 92, 4],
	[800, 70, 6],
	[818, 46, 3],
	[492, 236, 4],
	[478, 214, 5],
	[488, 190, 3],
];

const FAR_RIDGE =
	"M0 440V292l70-26 60 14 80-40 70 30 90-22 120 34 150-10 160 16 140-24 130 20 120-34 110 26 90-18 110 30 100-14V440z";
const PILLAR = "M1290 440V318l34-70 18-52 44-14 30 62 22 84v112z";
const RUINS =
	"M180 340l22-160 22 160zM246 340l14-112 14 112zM300 340v-92l54-44 54 44v92h-24v-72l-30-22-30 22v72z";
const GLYPHS = "M198 236h8v8h-8zM256 262h8v8h-8zM350 226h8v8h-8z";
const SEABED =
	"M0 440V334q200-22 400-2t400 8 400-14 400 8V440z";
const FRONT = "M0 440v-42q300-26 640-8t560 2 400-12v60z";
const ROCKS =
	"M60 412l30-26 40 4 22 26zM700 420l18-18 34 2 16 18zM1380 414l26-24 44 6 18 20z";
const WORMS: [number, number][] = [
	[566, 22],
	[580, 34],
	[594, 18],
	[1186, 58],
	[1200, 40],
];

export function BarotraumaScene() {
	return (
		<>
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<IceCeiling />
				<g className="game-drift">
					<path d={SNOW} fill="var(--baro-snow)" />
				</g>
			</svg>
			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far off in the water, and the far ridge with alien ruins. */}
				<Leviathan />
				<path d={FAR_RIDGE} fill="var(--baro-ridge-far)" />
				<path d={RUINS} fill="var(--baro-ruin)" />
				<path d={GLYPHS} fill="var(--baro-glyph)" />
				<path d={PILLAR} fill="var(--baro-ridge)" />
				<path d={SEABED} fill="var(--baro-seabed)" />

				{/* The submarine with its sonar, and the bubbles it leaves. */}
				<g transform="translate(128 20) scale(0.84)">
					<Submarine />
					<Sonar />
				</g>
				<g className="game-drift" fill="var(--baro-bubble)">
					{BUBBLES.map(([x, y, r]) => (
						<circle cx={x} cy={y} key={`${x}-${y}`} r={r} />
					))}
				</g>

				{/* Tube worms on the seabed. */}
				{WORMS.map(([x, h]) => (
					<g key={x}>
						<path d={`M${x} 350v-${h}h8v${h}z`} fill="var(--baro-worm)" />
						<path
							d={`M${x - 3} ${350 - h}h14l-3-10h-8z`}
							fill="var(--baro-worm-tip)"
						/>
					</g>
				))}

				{/* Up front: the near seabed, rocks and a lost supply crate. */}
				<path d={FRONT} fill="var(--baro-seabed-front)" />
				<path d={ROCKS} fill="var(--baro-rock)" />
				<path d="M960 410v-34h52v34z" fill="var(--baro-tank)" />
				<path d="M960 386h52v6h-52z" fill="var(--baro-rust)" />
				<path d="M982 376v-14h8v14z" fill="var(--baro-hull-dark)" />
				<circle cx="986" cy="358" fill="var(--baro-lamp)" r="5" />
			</svg>
		</>
	);
}
