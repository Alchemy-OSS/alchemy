/**
 * Pieces of the toy arena of the StickyBots page: round-bodied robots on
 * suction-cup feet that can stand on any wall or ceiling, studded plastic
 * blocks, a far skyline of capsule towers, puffs of rocket smoke, goo and
 * the bursts of a firefight. Colours are CSS variables (`--sb-*` in
 * themes/stickybots.css).
 */

export type Tone = "lime" | "pink" | "sky" | "sun";
export type Weapon = "blaster" | "grapple" | "rocket";

/**
 * Where a robot stands: the point between its feet, the turn of the surface
 * it sticks to (0 floor, 90 a wall on its left, 180 a ceiling) and whether
 * it is mirrored to face the other way.
 */
export interface Pose {
	mirror?: boolean;
	turn?: number;
	x: number;
	y: number;
}

/** Rounds to a tenth, to keep the drawn paths short. */
export function round(value: number) {
	return Math.round(value * 10) / 10;
}

/** Where a point of a robot's own frame lands in the scene. */
export function botPoint(pose: Pose, lx: number, ly: number): [number, number] {
	const sx = pose.mirror ? -lx : lx;
	const turn = ((pose.turn ?? 0) * Math.PI) / 180;
	const cos = Math.cos(turn);
	const sin = Math.sin(turn);
	return [pose.x + sx * cos - ly * sin, pose.y + sx * sin + ly * cos];
}

/** The shoulder the weapon turns on, and how far each weapon reaches. */
const SHOULDER: [number, number] = [10, -30];
const REACH: Record<Weapon, number> = { blaster: 35, grapple: 34, rocket: 36 };

/** The muzzle of a robot's weapon in the scene and the way it points. */
export function muzzle(pose: Pose, aim: number, weapon: Weapon) {
	const angle = (aim * Math.PI) / 180;
	const reach = REACH[weapon];
	const base = botPoint(pose, SHOULDER[0], SHOULDER[1]);
	const tip = botPoint(
		pose,
		SHOULDER[0] + reach * Math.cos(angle),
		SHOULDER[1] + reach * Math.sin(angle)
	);
	const dir: [number, number] = [
		(tip[0] - base[0]) / reach,
		(tip[1] - base[1]) / reach,
	];
	return { dir, tip };
}

/** A point some way along a shot. */
export function along(
	from: [number, number],
	dir: [number, number],
	distance: number
): [number, number] {
	return [from[0] + dir[0] * distance, from[1] + dir[1] * distance];
}

/** Short dashes of fire along a shot, one per [start, end] span. */
export function tracer(
	from: [number, number],
	dir: [number, number],
	spans: [number, number][]
) {
	return spans
		.map(([start, end]) => {
			const [x1, y1] = along(from, dir, start);
			const [x2, y2] = along(from, dir, end);
			return `M${round(x1)} ${round(y1)}L${round(x2)} ${round(y2)}`;
		})
		.join("");
}

/** A full circle as a path, to merge many puffs or studs into one. */
export function dot(x: number, y: number, r: number) {
	return `M${round(x - r)} ${round(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
}

/** The weapon held at the shoulder, drawn pointing along the robot's front. */
function Arm({ tone, weapon }: { tone: Tone; weapon: Weapon }) {
	if (weapon === "rocket") {
		return (
			<>
				<rect
					fill="var(--sb-gun)"
					height="16"
					rx="5"
					width="44"
					x="-2"
					y="-38"
				/>
				<rect
					fill={`var(--sb-bot-${tone})`}
					height="16"
					width="5"
					x="28"
					y="-38"
				/>
				<rect
					fill="var(--sb-gun-dark)"
					height="20"
					rx="2"
					width="7"
					x="39"
					y="-40"
				/>
			</>
		);
	}
	if (weapon === "grapple") {
		return (
			<>
				<rect fill="var(--sb-gun)" height="8" rx="3" width="28" x="4" y="-34" />
				<path
					d="M30-36h6l7-6 3 3-6 6v6l6 6-3 3-7-6h-6z"
					fill="var(--sb-gun-dark)"
				/>
			</>
		);
	}
	return (
		<>
			<rect fill="var(--sb-gun)" height="10" rx="4" width="36" x="4" y="-35" />
			<rect
				fill="var(--sb-gun-dark)"
				height="14"
				rx="2"
				width="9"
				x="36"
				y="-37"
			/>
		</>
	);
}

/**
 * A StickyBot: a rounded body with a visor and two bright eyes, an aerial,
 * stubby legs on suction cups and one weapon at the shoulder. Drawn standing
 * on y = 0 and facing right, then turned onto its wall or ceiling.
 */
export function Bot({
	aim = 0,
	pose,
	tone,
	weapon,
}: {
	aim?: number;
	pose: Pose;
	tone: Tone;
	weapon: Weapon;
}) {
	const transform = `translate(${pose.x} ${pose.y}) rotate(${pose.turn ?? 0})${pose.mirror ? " scale(-1 1)" : ""}`;
	return (
		<g transform={transform}>
			<path
				d="M-12-52l-5-12"
				stroke="var(--sb-joint)"
				strokeLinecap="round"
				strokeWidth="3"
			/>
			<circle cx="-17" cy="-66" fill={`var(--sb-bot-${tone})`} r="4.5" />
			<path d="M-20-16h7v13h-7zM12-16h7v13h-7z" fill="var(--sb-joint)" />
			<path
				d="M-26 0a9.5 6 0 0 1 19 0zM6 0a9.5 6 0 0 1 19 0z"
				fill="var(--sb-cup)"
			/>
			<rect
				fill={`var(--sb-bot-${tone})`}
				height="38"
				rx="13"
				width="56"
				x="-28"
				y="-52"
			/>
			<path
				d="M-28-30h56v3a13 13 0 0 1-13 13h-30a13 13 0 0 1-13-13z"
				fill={`var(--sb-bot-${tone}-dark)`}
			/>
			<rect
				fill="var(--sb-visor)"
				height="15"
				rx="7.5"
				width="28"
				x="-4"
				y="-47"
			/>
			<path
				d={`${dot(5, -39.5, 3.2)}${dot(15, -39.5, 3.2)}`}
				fill="var(--sb-eye)"
			/>
			<path
				d="M-20-45h9"
				stroke="var(--sb-gloss)"
				strokeLinecap="round"
				strokeWidth="4"
			/>
			<g transform={`rotate(${aim} ${SHOULDER[0]} ${SHOULDER[1]})`}>
				<Arm tone={tone} weapon={weapon} />
				<circle
					cx={SHOULDER[0]}
					cy={SHOULDER[1]}
					fill="var(--sb-joint)"
					r="6"
				/>
			</g>
		</g>
	);
}

/** A far capsule tower: straight sides and a round top. */
export function capsule(x: number, w: number, h: number, base: number) {
	const r = w / 2;
	return `M${x} ${base}V${base - h + r}a${r} ${r} 0 0 1 ${w} 0V${base}z`;
}

/** A far dome sitting on the skyline. */
export function dome(x: number, r: number, base: number) {
	return `M${x} ${base}a${r} ${r} 0 0 1 ${2 * r} 0z`;
}

/** A puffy cloud with a flat underside. */
export function cloud(x: number, y: number, size: number) {
	const s = (factor: number) => round(size * factor);
	return `M${x} ${y}a${s(0.5)} ${s(0.5)} 0 0 1 ${s(0.6)}-${s(0.42)}a${s(0.62)} ${s(0.62)} 0 0 1 ${s(1.1)}-${s(0.18)}a${s(0.46)} ${s(0.46)} 0 0 1 ${s(0.7)} ${s(0.6)}z`;
}

/**
 * A studded plastic block: a rounded face, a lit top, a shaded right side
 * and a row of studs along the top when it faces up.
 */
export function Block({
	h,
	studs = true,
	w,
	x,
	y,
}: {
	h: number;
	studs?: boolean;
	w: number;
	x: number;
	y: number;
}) {
	const count = Math.max(Math.floor((w - 12) / 26), 1);
	const gap = (w - count * 14) / (count + 1);
	const studPath = Array.from(
		{ length: count },
		(_, index) =>
			`M${round(x + gap + index * (14 + gap))} ${y + 2}v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6z`
	).join("");
	return (
		<g>
			{studs ? <path d={studPath} fill="var(--sb-block-top)" /> : null}
			<rect fill="var(--sb-block)" height={h} rx="8" width={w} x={x} y={y} />
			<path
				d={`M${x} ${y + 10}v-2a8 8 0 0 1 8-8h${w - 16}a8 8 0 0 1 8 8v2z`}
				fill="var(--sb-block-top)"
			/>
			<path
				d={`M${x + w - 14} ${y + 10}h14v${h - 18}a8 8 0 0 1-8 8h-6z`}
				fill="var(--sb-block-side)"
			/>
		</g>
	);
}

/** A glass spawn tube on the back wall, with a lamp on its cap. */
export function SpawnTube({ base, x }: { base: number; x: number }) {
	return (
		<g>
			<rect
				fill="var(--sb-tube-rim)"
				height="16"
				rx="6"
				width="64"
				x={x - 32}
				y={base - 16}
			/>
			<rect
				fill="var(--sb-tube)"
				height="104"
				rx="22"
				width="44"
				x={x - 22}
				y={base - 116}
			/>
			<path
				d={`M${x - 12} ${base - 100}v70`}
				stroke="var(--sb-gloss)"
				strokeLinecap="round"
				strokeWidth="5"
			/>
			<rect
				fill="var(--sb-tube-rim)"
				height="14"
				rx="6"
				width="58"
				x={x - 29}
				y={base - 126}
			/>
			<circle
				className="game-pulse"
				cx={x}
				cy={base - 134}
				fill="var(--sb-lamp-glow)"
				r="15"
			/>
			<circle cx={x} cy={base - 134} fill="var(--sb-lamp)" r="6" />
		</g>
	);
}

/** A round jump pad on the floor with chevrons rising over it. */
export function JumpPad({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<rect
				fill="var(--sb-pad-glow)"
				height="84"
				rx="22"
				width="44"
				x="-22"
				y="-88"
			/>
			<path d="M-34 0a34 9 0 0 1 68 0z" fill="var(--sb-gun-dark)" />
			<path d="M-24-2a24 6 0 0 1 48 0z" fill="var(--sb-pad)" />
			<path
				className="game-pulse"
				d="M-14-28l14-10 14 10v8l-14-10-14 10zM-14-56l14-10 14 10v8l-14-10-14 10z"
				fill="var(--sb-pad)"
			/>
		</g>
	);
}

/** A floating battery, the health pickup, over a soft halo. */
export function Battery({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<circle fill="var(--sb-pickup-halo)" r="26" />
			<g className="game-drift">
				<rect
					fill="var(--sb-pickup)"
					height="30"
					rx="6"
					width="20"
					x="-10"
					y="-15"
				/>
				<rect
					fill="var(--sb-pickup)"
					height="5"
					rx="1.5"
					width="8"
					x="-4"
					y="-19"
				/>
				<path d="M-6-3h12v6h-12zM-3-6h6v12h-6z" fill="var(--sb-visor)" />
			</g>
		</g>
	);
}

/** A star-shaped burst: a muzzle flash or a hit. */
export function Burst({ r, x, y }: { r: number; x: number; y: number }) {
	const points = Array.from({ length: 16 }, (_, index) => {
		const angle = (index * Math.PI) / 8;
		const reach = index % 2 === 0 ? r : r * 0.48;
		return `${round(x + Math.cos(angle) * reach)} ${round(y + Math.sin(angle) * reach)}`;
	});
	return (
		<g>
			<path d={`M${points.join("L")}z`} fill="var(--sb-flash)" />
			<circle cx={x} cy={y} fill="var(--sb-spark)" r={round(r * 0.34)} />
		</g>
	);
}

/** A splash of goo on a floor: a puddle and drops thrown up from it. */
export function Puddle({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<path
			d={`M${x - 30} ${y + 1}q4-8 14-6q6-6 14-2q10-6 18 0q10-2 14 8z${dot(x - 20, y - 16, 4)}${dot(x - 2, y - 26, 5)}${dot(x + 18, y - 14, 3.5)}${dot(x + 30, y - 30, 2.5)}`}
			fill={fill}
		/>
	);
}

/** A splat of goo stuck to a wall, running down in drips. */
export function Splat({ fill, x, y }: { fill: string; x: number; y: number }) {
	return (
		<path
			d={`${dot(x, y, 12)}${dot(x - 13, y - 6, 6)}${dot(x + 14, y - 9, 5)}${dot(x + 22, y + 4, 3)}M${x - 6} ${y + 6}h8v18a4 4 0 0 1-8 0zM${x + 5} ${y + 6}h6v30a3 3 0 0 1-6 0z`}
			fill={fill}
		/>
	);
}

/** A rocket in flight, pointing along its course, with its flame behind. */
export function Rocket({
	angle,
	x,
	y,
}: {
	angle: number;
	x: number;
	y: number;
}) {
	return (
		<g transform={`translate(${round(x)} ${round(y)}) rotate(${round(angle)})`}>
			<path d="M-18-4l-18 4 18 4z" fill="var(--sb-flame)" />
			<path
				d="M-18-6l-7-7h9l7 7zM-18 6l-7 7h9l7-7z"
				fill="var(--sb-rocket-fin)"
			/>
			<path d="M-20-6h28l12 6-12 6h-28z" fill="var(--sb-rocket)" />
			<path d="M2-6h5v12h-5z" fill="var(--sb-rocket-fin)" />
		</g>
	);
}
