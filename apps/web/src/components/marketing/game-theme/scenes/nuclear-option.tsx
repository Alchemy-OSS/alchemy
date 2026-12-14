/**
 * The backdrop of the Nuclear Option page: an original flat illustration of
 * an island air base in a wide archipelago. A fighter climbs off the runway
 * on afterburner past the control tower, shelters and a radar dome; a carrier
 * and a destroyer hold station on the sea, two jets cross high with their
 * contrails under a targeting box, and far out on the horizon a mushroom
 * cloud stands over a spreading shock ring. Colours are CSS variables
 * (`--nuclear-option-*` in themes/nuclear-option.css): a hazy day, and a
 * night with the runway lights on and the far blast glowing.
 */

import {
	Carrier,
	Destroyer,
	Jet,
	Mushroom,
	Radar,
	Shelter,
	Tower,
} from "./nuclear-option-parts";

const STARS = Array.from({ length: 40 }, (_, index) => {
	const x = 620 + ((index * 199 + 29) % 980);
	const y = 12 + ((index * 67) % 170);
	return `M${x} ${y}h2v2h-2z`;
}).join("");

/** Sun glints on the water, as one path. */
const GLINTS = Array.from({ length: 26 }, (_, index) => {
	const x = (index * 263 + 50) % 1600;
	const y = 284 + ((index * 41) % 140);
	return `M${x} ${y}h${30 + (index % 4) * 14}v3h${-30 - (index % 4) * 14}z`;
}).join("");

/** Edge lights of the runway, every 40 units. */
const RUNWAY_LIGHTS = Array.from(
	{ length: 17 },
	(_, index) => `M${506 + index * 40} 338h6v4h-6z`
).join("");

export function NuclearOptionScene() {
	return (
		<>
			{/* Stars, the sun, high jets and their contrails, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--nuclear-option-star)" />
				<circle
					cx="1260"
					cy="88"
					fill="var(--nuclear-option-sun-halo)"
					r="70"
				/>
				<circle cx="1260" cy="88" fill="var(--nuclear-option-sun)" r="28" />
				<path
					d="M760 150Q900 120 1040 70M820 176Q980 150 1110 104"
					fill="none"
					stroke="var(--nuclear-option-contrail)"
					strokeLinecap="round"
					strokeWidth="5"
				/>
				<g transform="rotate(-20 1050 70)">
					<Jet s={0.36} x={1056} y={70} />
				</g>
				<g transform="rotate(-18 1118 104)">
					<Jet s={0.3} x={1122} y={104} />
				</g>
				<g
					className="game-hero-only"
					fill="none"
					stroke="var(--nuclear-option-hud)"
					strokeWidth="3"
				>
					<path d="M1098 80h-14v14M1146 80h14v14M1098 128h-14v-14M1146 128h14v-14" />
					<path d="M1420 150h40m20 0h40M1430 200h30m20 0h30M1420 150v8M1520 150v8" />
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* Far islands and the blast on the horizon. */}
				<path
					d="M0 270l60-6 80 2 60-8 70 12zM620 270l50-14 40 4 60-22 50 14 40-6 50 24zM1000 270l70-40 50 10 60-50 60 30 40-6 80 56z"
					fill="var(--nuclear-option-far)"
				/>
				<Mushroom base={270} x={1470} />

				{/* The open sea, glints and the ships on station. */}
				<path d="M0 270h1600v170H0z" fill="var(--nuclear-option-sea)" />
				<path d={GLINTS} fill="var(--nuclear-option-sea-light)" />
				<Carrier x={170} y={300} />
				<Destroyer x={1300} y={318} />

				{/* The island: cliffs, scrub and the runway along the top. */}
				<path
					d="M380 440l40-60 40-36 40-10h680l40 12 30 34 50 60z"
					fill="var(--nuclear-option-cliff)"
				/>
				<path
					d="M430 362l40-24 30-4h680l40 10 24 20-60-8-80 10-120-6-140 10-160-8-120 8z"
					fill="var(--nuclear-option-island)"
				/>
				<Shelter x={500} y={334} />
				<Shelter x={1100} y={334} />
				<Tower base={334} x={860} />
				<Radar base={334} x={990} />
				<path
					d="M1030 334v-22h36v22zM1070 334v-16h28v16z"
					fill="var(--nuclear-option-tower)"
				/>
				<path d="M500 334h676v12H500z" fill="var(--nuclear-option-runway)" />
				<path
					d="M516 340h644"
					stroke="var(--nuclear-option-runway-mark)"
					strokeDasharray="26 18"
					strokeWidth="3"
				/>
				<path d={RUNWAY_LIGHTS} fill="var(--nuclear-option-runway-light)" />

				{/* The fighter climbing off the runway. */}
				<g transform="rotate(-14 700 300)">
					<Jet burner s={1} x={700} y={300} />
				</g>

				{/* Up front: rocks, scrub, a fence and a windsock. */}
				<path
					d="M0 440v-30l60-14 70 8 60-10 50 20 30 26zM1300 440l40-24 80-6 60-16 70 10 50-8v44z"
					fill="var(--nuclear-option-front)"
				/>
				<path
					d="M90 400v-50h5v50zM170 396v-46h5v46zM1460 398v-52h5v52z"
					fill="var(--nuclear-option-front)"
				/>
				<path
					d="M92 362h80M92 378h80"
					stroke="var(--nuclear-option-front)"
					strokeWidth="3"
				/>
				<path d="M1465 348l40 6v12l-40 4z" fill="var(--nuclear-option-sock)" />
				<path
					d="M1478 350v18M1492 352v14"
					stroke="var(--nuclear-option-sock-band)"
					strokeWidth="6"
				/>
			</svg>
		</>
	);
}
