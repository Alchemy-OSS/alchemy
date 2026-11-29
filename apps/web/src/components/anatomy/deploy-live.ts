import {
	clamp,
	follow,
	type Live,
	light,
	lineBetween,
	moveBy,
	type Point,
	type Projection,
	part,
	parts,
	type Spring,
	settle,
} from "./runtime";

export interface DeployData {
	fan: Point;
	/** The pieces in the order a deploy creates them. */
	order: string[];
	P: Projection;
	rise: number;
}

/** One loop of the tour, in seconds. */
const PERIOD = 13;
/** When the kit starts to come apart, last piece first. */
const APART = 0.2;
const APART_GAP = 0.14;
/** When the first piece comes down, and how long until the next one. */
const BUILD = 2.2;
const BUILD_GAP = 0.85;
/** How long after the last piece the lamps turn on, then the player arrives. */
const ONLINE = 0.9;
const PLAYER = 0.7;
/** The tour starts in the pose the drawing was built in: all built, online. */
const START = 9.5;
const STIFF = 30;
const FAN_SPEED = 5;
const BLADES = 5;
const PAWN_RISE = 26;

function fanPath(
	projection: Projection,
	[cx, cy, z]: Point,
	angle: number
): string {
	let d = "";
	for (let blade = 0; blade < BLADES; blade += 1) {
		const a = angle + (blade / BLADES) * Math.PI * 2;
		const b = a + 0.5;
		d += lineBetween(
			projection,
			[cx + Math.cos(a) * 2.6, cy + Math.sin(a) * 2.6, z],
			[cx + Math.cos(b) * 8, cy + Math.sin(b) * 8, z]
		);
	}
	return d;
}

/** The kit that builds itself: firewall, disk, machine, agent, game. */
export function deployLive(svg: SVGSVGElement, data: DeployData): Live {
	const { P } = data;
	const pieces = data.order.map((name) => parts(svg, `[data-piece="${name}"]`));
	const fan = part(svg, '[data-part="fan"]');
	const pawn = part(svg, '[data-part="pawn"]');
	const lamps = ["agent", "dock", "machine", "port"].map((name) =>
		part(svg, `[data-lamp="${name}"]`)
	);
	const count = data.order.length;
	const built = BUILD + (count - 1) * BUILD_GAP;
	const online = built + ONLINE;

	let clock = START;
	let springs: Spring[] = [];
	let here = 1;
	let angle = 0;
	let spin = FAN_SPEED;
	let wasHovered = false;

	const reset = () => {
		clock = START;
		springs = data.order.map(() => ({ at: 1, rate: 0 }));
		here = 1;
		angle = 0;
		spin = FAN_SPEED;
		wasHovered = false;
	};

	/** Whether a piece should be in place at this moment of the tour. */
	const wanted = (index: number) => {
		if (clock >= BUILD + index * BUILD_GAP) {
			return true;
		}
		return clock < APART + (count - 1 - index) * APART_GAP;
	};

	const isOnline = () => clock >= online || clock < APART;

	const step = (dt: number, hovered: boolean) => {
		if (hovered && !wasHovered && clock > online) {
			clock = 0;
		}
		wasHovered = hovered;
		clock = (clock + dt) % PERIOD;
		for (const [index, spring] of springs.entries()) {
			settle(spring, wanted(index) ? 1 : 0, dt, STIFF);
		}
		const live = isOnline();
		spin = follow(spin, live ? FAN_SPEED : 0, dt, 0.5);
		angle += spin * dt;
		here = follow(
			here,
			clock >= online + PLAYER || clock < APART ? 1 : 0,
			dt,
			0.2
		);
	};

	const draw = () => {
		for (const [index, group] of pieces.entries()) {
			const at = springs[index]?.at ?? 1;
			for (const element of group) {
				element.setAttribute(
					"transform",
					moveBy(P, [0, 0, (1 - at) * data.rise])
				);
				element.setAttribute(
					"opacity",
					clamp((at - 0.06) * 2.6, 0, 1).toFixed(3)
				);
			}
		}
		fan.setAttribute("d", fanPath(P, data.fan, angle));
		pawn.setAttribute("opacity", here.toFixed(3));
		pawn.setAttribute("transform", moveBy(P, [0, 0, (1 - here) * PAWN_RISE]));
		const live = isOnline();
		for (const lamp of lamps) {
			light(lamp, live);
		}
	};

	return { draw, reset, step };
}
