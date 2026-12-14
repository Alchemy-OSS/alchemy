/**
 * Pieces of the tile map of the CS2D page, seen from above at a tilt. A map
 * point is (x, z, h): x across in tiles, z the depth away from the viewer,
 * h the height of a raised block. Colours are CSS variables (`--cs2d-*` in
 * themes/cs2d.css).
 */

/** Height of the vanishing line on screen. */
const HORIZON = 150;
const FOCAL = 400;
const EYE = 2;
/** Depth of the far edge of the map, and of the nearest row drawn. */
export const FAR_Z = 10;
export const NEAR_Z = 2.2;

/** Screen point of a map point, rounded to one decimal. */
export function project(x: number, z: number, h = 0): [number, number] {
	const sx = 800 + (x * FOCAL) / z;
	const sy = HORIZON + ((EYE - h) * FOCAL) / z;
	return [Math.round(sx * 10) / 10, Math.round(sy * 10) / 10];
}

/** A closed path through map points at one height. */
export function poly(points: [number, number][], h = 0): string {
	return `${points
		.map(([x, z], index) => {
			const [sx, sy] = project(x, z, h);
			return `${index === 0 ? "M" : "L"}${sx} ${sy}`;
		})
		.join("")}z`;
}

/** A flat area of floor between two x and two z. */
export function area(x0: number, x1: number, z0: number, z1: number): string {
	return poly([
		[x0, z0],
		[x1, z0],
		[x1, z1],
		[x0, z1],
	]);
}

/** The tile grid of the floor, as one path. */
export function grid(): string {
	const across = Array.from({ length: 9 }, (_, index) => {
		const [, y] = project(0, FAR_Z - index);
		return `M0 ${y}H1600`;
	}).join("");
	const along = Array.from({ length: 61 }, (_, index) => {
		const [x0, y0] = project(index - 30, FAR_Z);
		const [x1, y1] = project(index - 30, NEAR_Z);
		return `M${x0} ${y0}L${x1} ${y1}`;
	}).join("");
	return across + along;
}

interface BlockColours {
	front: string;
	side: string;
	top: string;
}

/** A raised block: its top, the face towards the viewer and one side. */
export function Block({
	colours,
	h,
	mark,
	x0,
	x1,
	z0,
	z1,
}: {
	colours: BlockColours;
	h: number;
	mark?: string;
	x0: number;
	x1: number;
	z0: number;
	z1: number;
}) {
	const sideX = x0 > 0 ? x0 : x1;
	const sidePath = `M${[
		project(sideX, z0),
		project(sideX, z1),
		project(sideX, z1, h),
		project(sideX, z0, h),
	]
		.map((point) => point.join(" "))
		.join("L")}z`;
	const [fl, fb] = project(x0, z0);
	const [fr] = project(x1, z0);
	const [, ft] = project(x0, z0, h);
	const front = `M${fl} ${fb}H${fr}V${ft}H${fl}z`;
	return (
		<g>
			{x0 > 0 || x1 < 0 ? <path d={sidePath} fill={colours.side} /> : null}
			<path d={front} fill={colours.front} />
			<path
				d={poly(
					[
						[x0, z0],
						[x1, z0],
						[x1, z1],
						[x0, z1],
					],
					h
				)}
				fill={colours.top}
			/>
			{mark ? (
				<path
					d={`M${fl + 4} ${ft + 4}L${fr - 4} ${fb - 4}M${fr - 4} ${ft + 4}L${fl + 4} ${fb - 4}M${fl + 3} ${ft + 3}H${fr - 3}V${fb - 3}H${fl + 3}z`}
					fill="none"
					stroke={mark}
					strokeWidth="3"
				/>
			) : null}
		</g>
	);
}

/** The view cone of a player at (x, z), facing away, as map points. */
export function cone(x: number, z: number, length: number): [number, number][] {
	const rays = Array.from({ length: 9 }, (_, index) => {
		const angle = ((-46 + index * 10) * Math.PI) / 180;
		return [x + Math.sin(angle) * length, z + Math.cos(angle) * length] as [
			number,
			number,
		];
	});
	return [[x, z], ...rays];
}

/** A player marker seen from above: shoulders, head and a rifle. */
export function Player({ x, y }: { x: number; y: number }) {
	return (
		<g transform={`translate(${x} ${y})`}>
			<ellipse cy="4" fill="var(--cs2d-shadow)" rx="22" ry="8" />
			<path d="M-3-6h6v-30h-6z" fill="var(--cs2d-gun)" />
			<ellipse fill="var(--cs2d-team)" rx="18" ry="9" />
			<circle cy="-2" fill="var(--cs2d-team-dark)" r="8" />
		</g>
	);
}
