/**
 * The backdrop of the StickyBots page: an original flat illustration of a
 * small toy arena mid-fight. Capsule towers stand on the skyline behind a
 * panelled back wall with spawn tubes; in front, studded plastic blocks make
 * the arena. A pink robot hangs from the underside of a floating slab firing
 * down, a lime one stuck to the side of a pillar launches a rocket, a yellow
 * one swings on a grapple and a blue one shoots back from a block. Colours
 * are CSS variables (`--sb-*` in themes/stickybots.css): a soft mint day,
 * and a plum night where the robots and the lamps glow.
 */

import {
	along,
	Battery,
	Block,
	Bot,
	Burst,
	capsule,
	cloud,
	dome,
	dot,
	JumpPad,
	muzzle,
	type Pose,
	Puddle,
	Rocket,
	round,
	SpawnTube,
	Splat,
	tracer,
} from "./stickybots-parts";

const STARS = Array.from({ length: 48 }, (_, index) => {
	const x = (index * 211 + 37) % 1600;
	const y = 12 + ((index * 71) % 210);
	return `M${x} ${y}h3v3h-3z`;
}).join("");

const FAR = [
	capsule(150, 50, 150, 300),
	capsule(232, 34, 110, 300),
	dome(282, 60, 300),
	capsule(420, 44, 130, 300),
	capsule(560, 60, 170, 300),
	capsule(700, 40, 120, 300),
	dome(760, 80, 300),
	capsule(930, 54, 160, 300),
	capsule(1020, 36, 120, 300),
	dome(1080, 70, 300),
	capsule(1236, 70, 190, 300),
	capsule(1340, 40, 130, 300),
	capsule(1420, 56, 160, 300),
	dome(1488, 60, 300),
].join("");

const FAR_LIGHTS = [
	[168, 176],
	[168, 204],
	[578, 160],
	[578, 190],
	[600, 190],
	[948, 170],
	[948, 198],
	[1256, 136],
	[1256, 166],
	[1282, 166],
	[1438, 170],
]
	.map(([x, y]) => `M${x + 3} ${y}h8a3 3 0 0 1 0 12h-8a3 3 0 0 1 0-12z`)
	.join("");

/** Rounded panels of the back wall, two rows of ten. */
const PANELS = Array.from({ length: 20 }, (_, index) => {
	const x = 344 + (index % 10) * 92;
	const y = index < 10 ? 246 : 314;
	return `M${x + 6} ${y}h68a6 6 0 0 1 6 6v46a6 6 0 0 1-6 6h-68a6 6 0 0 1-6-6v-46a6 6 0 0 1 6-6z`;
}).join("");

/** Lamps along the top of the back wall. */
const LAMPS = Array.from({ length: 8 }, (_, index) =>
	dot(392 + index * 120, 228, 4)
).join("");

/** Slots along the front face of the floor. */
const SLOTS = Array.from(
	{ length: 15 },
	(_, index) => `M${330 + index * 64} 404h36a7 7 0 0 1 0 14h-36a7 7 0 0 1 0-14z`
).join("");

/** The four robots: on the ceiling, on a wall, on a rope and on a block. */
const PINK: Pose = { mirror: true, turn: 180, x: 780, y: 178 };
const LIME: Pose = { mirror: true, turn: 90, x: 510, y: 332 };
const SUN: Pose = { turn: -14, x: 1000, y: 336 };
const SKY: Pose = { mirror: true, x: 1150, y: 300 };

const PINK_AIM = -50;
const LIME_AIM = -75;
const SUN_AIM = -90;
const SKY_AIM = -8;

const pinkShot = muzzle(PINK, PINK_AIM, "blaster");
const pinkHit = along(
	pinkShot.tip,
	pinkShot.dir,
	(384 - pinkShot.tip[1]) / pinkShot.dir[1]
);
const pinkFlash = along(pinkShot.tip, pinkShot.dir, 6);

const skyShot = muzzle(SKY, SKY_AIM, "blaster");
const skyFlash = along(skyShot.tip, skyShot.dir, 6);

const rocketShot = muzzle(LIME, LIME_AIM, "rocket");
const rocketAt = along(rocketShot.tip, rocketShot.dir, 150);
const rocketAngle =
	(Math.atan2(rocketShot.dir[1], rocketShot.dir[0]) * 180) / Math.PI;
/** Smoke puffs behind the rocket, biggest and highest where it was fired. */
const SMOKE = Array.from({ length: 6 }, (_, index) => {
	const [x, y] = along(rocketShot.tip, rocketShot.dir, 16 + index * 18);
	return dot(x, y - (5 - index) * 1.2, round(9 - index * 0.9));
}).join("");

const rope = muzzle(SUN, SUN_AIM, "grapple");
const anchor = along(rope.tip, rope.dir, (178 - rope.tip[1]) / rope.dir[1]);

export function StickyBotsScene() {
	return (
		<>
			{/* Stars, the sun or moon, clouds and a camera drone, clear of the copy. */}
			<svg
				aria-hidden
				className="game-scene-size game-sky-layer pointer-events-none absolute inset-x-0 top-0 w-full max-sm:opacity-70"
				preserveAspectRatio="xMidYMin slice"
				viewBox="0 0 1600 440"
			>
				<path d={STARS} fill="var(--sb-star)" />
				<circle cx="1262" cy="118" fill="var(--sb-sun-ring)" r="80" />
				<circle cx="1262" cy="118" fill="var(--sb-sun)" r="50" />
				<path
					d={`${dot(1246, 104, 9)}${dot(1278, 132, 6)}${dot(1274, 100, 4)}`}
					fill="var(--sb-sun-mark)"
				/>
				<path
					d={`${cloud(960, 108, 50)}${cloud(1380, 196, 40)}`}
					fill="var(--sb-cloud)"
				/>
				<g className="game-hero-only game-drift">
					<path
						d="M1070 60h18M1096 60h18M1079 60v6M1105 60v6"
						stroke="var(--sb-drone)"
						strokeLinecap="round"
						strokeWidth="3"
					/>
					<path
						d="M1074 66h36a4 4 0 0 1 4 4 10 10 0 0 1-10 10h-24a10 10 0 0 1-10-10 4 4 0 0 1 4-4z"
						fill="var(--sb-drone)"
					/>
					<circle
						className="game-pulse"
						cx="1092"
						cy="74"
						fill="var(--sb-drone-light)"
						r="3.5"
					/>
				</g>
			</svg>

			<svg
				aria-hidden
				className="game-scene-size pointer-events-none absolute inset-x-0 bottom-0 w-full"
				preserveAspectRatio="xMidYMax slice"
				viewBox="0 0 1600 440"
			>
				{/* The far skyline of capsule towers and domes, in haze. */}
				<path d={FAR} fill="var(--sb-far)" />
				<path d={FAR_LIGHTS} fill="var(--sb-far-light)" />
				<path d="M0 296h1600v48H0z" fill="var(--sb-far)" />
				<rect fill="var(--sb-haze)" height="50" width="1600" y="262" />

				{/* The panelled back wall of the arena with its lamps and tubes. */}
				<path
					d="M330 384V236a14 14 0 0 1 14-14h912a14 14 0 0 1 14 14v148z"
					fill="var(--sb-wall)"
				/>
				<path d={PANELS} fill="var(--sb-wall-panel)" />
				<path
					d="M330 236a14 14 0 0 1 14-14h912a14 14 0 0 1 14 14v6H330z"
					fill="var(--sb-wall-light)"
				/>
				<path d="M330 372h940v12H330z" fill="var(--sb-wall-dark)" />
				<path className="game-pulse" d={LAMPS} fill="var(--sb-lamp)" />
				<SpawnTube base={384} x={390} />
				<SpawnTube base={384} x={1236} />
				<Splat fill="var(--sb-goo-pink)" x={700} y={252} />

				{/* Side towers, the pillar, the floating slab and the blocks. */}
				<Block h={140} w={180} x={150} y={300} />
				<Block h={178} w={200} x={1300} y={262} />
				<Block h={148} w={60} x={450} y={236} />
				<Splat fill="var(--sb-goo)" x={474} y={272} />
				<Block h={22} w={110} x={1200} y={196} />
				<Block h={38} w={410} x={600} y={140} />
				<path
					d="M606 170h398v4a4 4 0 0 1-4 4H610a4 4 0 0 1-4-4z"
					fill="var(--sb-block-side)"
				/>
				<Block h={84} studs={false} w={110} x={1100} y={300} />
				<Block h={70} studs={false} w={1000} x={300} y={384} />
				<path d={SLOTS} fill="var(--sb-block-side)" />

				{/* Things on the floor: a jump pad, a battery and spilled goo. */}
				<JumpPad x={740} y={384} />
				<Battery x={640} y={352} />
				<Puddle fill="var(--sb-goo)" x={584} y={384} />
				<Puddle fill="var(--sb-goo-pink)" x={862} y={384} />

				{/* The fight: shots, a rocket and its smoke, the grapple rope. */}
				<path
					d={tracer(pinkShot.tip, pinkShot.dir, [
						[18, 46],
						[72, 100],
						[126, 154],
					])}
					stroke="var(--sb-shot)"
					strokeLinecap="round"
					strokeWidth="6"
				/>
				<path
					d={tracer(skyShot.tip, skyShot.dir, [
						[22, 52],
						[82, 112],
						[142, 172],
					])}
					stroke="var(--sb-shot-blue)"
					strokeLinecap="round"
					strokeWidth="6"
				/>
				<path d={SMOKE} fill="var(--sb-smoke)" />
				<Rocket angle={rocketAngle} x={rocketAt[0]} y={rocketAt[1]} />
				<path
					d={`M${round(rope.tip[0])} ${round(rope.tip[1])}L${round(anchor[0])} ${round(anchor[1])}`}
					stroke="var(--sb-line)"
					strokeLinecap="round"
					strokeWidth="3"
				/>
				<path
					d={`M${round(anchor[0] - 8)} 178h16l-4 9h-8z`}
					fill="var(--sb-gun-dark)"
				/>
				<path
					d="M1038 352q24-2 44-18M1036 370q30-2 52-22"
					fill="none"
					stroke="var(--sb-motion)"
					strokeDasharray="10 8"
					strokeLinecap="round"
					strokeWidth="4"
				/>

				{/* The robots, each stuck where it landed. */}
				<Bot aim={LIME_AIM} pose={LIME} tone="lime" weapon="rocket" />
				<Bot aim={SKY_AIM} pose={SKY} tone="sky" weapon="blaster" />
				<Bot aim={SUN_AIM} pose={SUN} tone="sun" weapon="grapple" />
				<Bot aim={PINK_AIM} pose={PINK} tone="pink" weapon="blaster" />
				<Burst r={11} x={round(pinkFlash[0])} y={round(pinkFlash[1])} />
				<Burst r={10} x={round(skyFlash[0])} y={round(skyFlash[1])} />
				<Burst r={20} x={round(pinkHit[0])} y={378} />

				{/* Up front: dark crates and pipes at both corners. */}
				<g fill="var(--sb-front)">
					<path d="M0 440v-52a14 14 0 0 1 14-14h150a14 14 0 0 1 14 14v52z" />
					<path d="M1360 440v-40a12 12 0 0 1 12-12h104a12 12 0 0 1 12 12v40zM1500 440v-60a10 10 0 0 1 10-10h90v70z" />
				</g>
				<g fill="var(--sb-front-mid)">
					<path d="M0 350h98a22 22 0 0 1 22 22v68h-16v-64a10 10 0 0 0-10-10H0z" />
					<path d="M1600 326h-62a20 20 0 0 0-20 20v94h16v-88a8 8 0 0 1 8-8h58z" />
				</g>
				<path
					className="game-pulse"
					d={`${dot(40, 398, 4)}${dot(140, 398, 4)}${dot(1400, 410, 4)}${dot(1556, 402, 4)}`}
					fill="var(--sb-front-light)"
				/>
			</svg>
		</>
	);
}
