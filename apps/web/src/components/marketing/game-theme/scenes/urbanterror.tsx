/**
 * The backdrop of the Urban Terror page: an original flat illustration of a
 * city street running under an elevated turnpike. Towers rise behind, the
 * highway crosses on hammerhead pillars with a sign gantry and traffic over
 * it, and below are a brick walk-up with its fire escape, a tagged shop
 * shutter, a gas station canopy, a traffic light and a parked sedan, with
 * concrete barriers and cones up front. Colours are CSS variables
 * (`--urbanterror-*` in themes/urbanterror.css): a hazy afternoon, and a
 * sodium-lit night with the windows on.
 */

import {
	Canopy,
	Gantry,
	Pillar,
	Sedan,
	TrafficLight,
	WalkUp,
	windows,
} from "./urbanterror-parts";

const STARS = Array.from({ length: 30 }, (_, index) => {
	const x = 640 + ((index * 223 + 41) % 960);
	const y = 14 + ((index * 59) % 150);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Far towers: [x, width, top]. Low behind the copy, tall on the right. */
const TOWERS = [
	[0, 120, 186],
	[130, 90, 172],
	[420, 110, 158],
	[560, 70, 120],
	[650, 120, 60],
	[800, 80, 110],
	[900, 130, 40],
	[1050, 90, 84],
	[1160, 140, 24],
	[1320, 90, 92],
	[1430, 170, 56],
];
const TOWER_PATH = TOWERS.map(
	([x, w, top]) => `M${x} 240V${top}h${w}V240z`
).join("");
const TOWER_LIGHTS = TOWERS.filter(([, , top]) => top < 140)
	.map(([x, w, top]) => windows(x + 12, top + 16, Math.floor((w - 16) / 18), 3))
	.join("");

/** Lane marks of the street. */
const LANES = Array.from(
	{ length: 14 },
	(_, index) => `M${index * 120 + 20} 414h60v6h-60z`
).join("");

export function UrbanTerrorScene() {
	return (
		<>
			{/* Stars and a hazy sun or moon, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--urbanterror-star)" />
				<circle cx="1290" cy="92" fill="var(--urbanterror-sun-halo)" r="70" />
				<circle cx="1290" cy="92" fill="var(--urbanterror-sun)" r="30" />
				<g fill="var(--urbanterror-cloud)">
					<rect height="14" rx="7" width="380" x="900" y="60" />
					<rect height="12" rx="6" width="260" x="1260" y="140" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far towers with a few lit floors, and the smog in front. */}
				<path d={TOWER_PATH} fill="var(--urbanterror-far)" />
				<path d={TOWER_LIGHTS} fill="var(--urbanterror-far-light)" />
				<path
					d="M1210 24v-34h4v34zM940 40V8h4v32z"
					fill="var(--urbanterror-far)"
				/>
				<rect fill="var(--urbanterror-haze)" height="60" width="1600" y="180" />

				{/* Back walls of the street under the highway. */}
				<path d="M0 382V236h1600v146z" fill="var(--urbanterror-wall)" />
				<path d={windows(330, 258, 10, 3)} fill="var(--urbanterror-window)" />
				<path d={windows(1120, 246, 8, 1)} fill="var(--urbanterror-window)" />

				{/* The turnpike: deck, parapet, traffic and the sign gantry. */}
				<path d="M0 196h1600v30H0z" fill="var(--urbanterror-concrete)" />
				<path
					d="M0 188h1600v8H0zM0 222h1600v4H0z"
					fill="var(--urbanterror-concrete-dark)"
				/>
				<g className="game-drift" fill="var(--urbanterror-car-far)">
					<path d="M300 188v-12l10-2 10-10h34l12 10 10 2v12zM1180 188v-14l12-2 12-10h44l12 10 14 2v14z" />
				</g>
				<path
					d="M620 188v-20h70v20zM624 168l6-10h52l6 10z"
					fill="var(--urbanterror-truck)"
				/>
				<Gantry x={820} />
				<Pillar x={300} />
				<Pillar x={720} />
				<Pillar x={1400} />
				<rect
					fill="var(--urbanterror-shade)"
					height="40"
					width="1600"
					y="226"
				/>

				{/* The street front: walk-up, shutters, canopy, light, car. */}
				<WalkUp w={250} x={20} />
				<Canopy x={1100} />
				<TrafficLight x={560} />
				<path
					d="M1050 382V262h8v120zM1036 256h36v8h-36z"
					fill="var(--urbanterror-steel)"
				/>
				<circle cx="1054" cy="270" fill="var(--urbanterror-lamp-glow)" r="40" />
				<circle cx="1054" cy="266" fill="var(--urbanterror-lamp)" r="6" />
				<Sedan x={850} y={392} />

				{/* Pavement and road. */}
				<path d="M0 380h1600v10H0z" fill="var(--urbanterror-curb)" />
				<path d="M0 390h1600v50H0z" fill="var(--urbanterror-asphalt)" />
				<path d={LANES} fill="var(--urbanterror-lane)" />

				{/* Up front: concrete barriers, cones and a hydrant. */}
				<g fill="var(--urbanterror-barrier)">
					<path d="M1180 440l14-36h8v-8h56v8h8l14 36zM1300 440l14-36h8v-8h56v8h8l14 36zM1420 440l14-36h8v-8h56v8h8l14 36z" />
				</g>
				<path
					d="M1196 420h84v6h-84zM1316 420h84v6h-84zM1436 420h84v6h-84z"
					fill="var(--urbanterror-barrier-stripe)"
				/>
				<path
					d="M120 440l14-44h12l14 44zM188 440l12-36h10l12 36z"
					fill="var(--urbanterror-cone)"
				/>
				<path
					d="M128 420h24v6h-24zM194 424h20v5h-20z"
					fill="var(--urbanterror-cone-stripe)"
				/>
				<path
					d="M460 440v-36h-6v-8h6v-6h24v6h6v8h-6v36z"
					fill="var(--urbanterror-hydrant)"
				/>
				<path
					d="M0 440v-14h100l20 14zM1540 440v-12h60v12z"
					fill="var(--urbanterror-front)"
				/>
			</svg>
		</>
	);
}
