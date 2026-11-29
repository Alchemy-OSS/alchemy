import {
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

export interface SleepData {
	dial: { at: [number, number]; r: number; top: number };
	docked: number;
	fan: Point;
	P: Projection;
	panDrop: number;
	park: number;
	pawnRise: number;
	pawns: number;
	shutter: number;
}

/** One loop of the tour, in seconds. */
const PERIOD = 14;
/** When each of the two touring players steps on the pad, and off it. */
const ARRIVE = [1.2, 2.3];
const LEAVE = [7.6, 8.4];
/** How long the pad stays empty before the machine is sent back. */
const IDLE = 1.1;
/** The tour starts in the pose the drawing was built in: docked, two players. */
const START = 4;
const FAN_SPEED = 5;
const METER_SPEED = 0.035;
const BLADES = 5;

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

/** The docking bench: a machine that comes when someone plays, a disk that stays. */
export function sleepLive(svg: SVGSVGElement, data: SleepData): Live {
	const { P } = data;
	const carriage = part(svg, '[data-part="carriage"]');
	const shutter = part(svg, '[data-part="shutter"]');
	const pan = part(svg, '[data-part="pan"]');
	const fan = part(svg, '[data-part="fan"]');
	const needle = part(svg, '[data-part="needle"]');
	const signal = part(svg, '[data-part="signal"]');
	const pawns = parts(svg, '[data-part="pawn"]');
	const lamps = {
		call: part(svg, '[data-lamp="call"]'),
		dock: part(svg, '[data-lamp="dock"]'),
		machine: part(svg, '[data-lamp="machine"]'),
		pool: part(svg, '[data-lamp="pool"]'),
	};

	const sled: Spring = { at: data.docked, rate: 0 };
	let clock = START;
	let presence: number[] = [];
	let load = 1;
	let door = 1;
	let empty = 0;
	let angle = 0;
	let spin = FAN_SPEED;
	let turn = 0.18;
	let rate = METER_SPEED;
	let calling = 0;
	let loaded = true;

	const reset = () => {
		sled.at = data.docked;
		sled.rate = 0;
		clock = START;
		presence = Array.from({ length: data.pawns }, (_, index) =>
			index < 2 ? 1 : 0
		);
		load = 1;
		door = 1;
		empty = 0;
		angle = 0;
		spin = FAN_SPEED;
		turn = 0.18;
		rate = METER_SPEED;
		calling = 0;
		loaded = true;
	};

	const isDocked = () => sled.at > data.docked - 0.6;

	const step = (dt: number, hovered: boolean) => {
		if (!hovered) {
			clock = (clock + dt) % PERIOD;
		}
		loaded = false;
		presence = presence.map((value, index) => {
			const arrive = ARRIVE[index];
			const leave = LEAVE[index];
			const touring =
				arrive !== undefined &&
				leave !== undefined &&
				clock >= arrive &&
				clock < leave;
			const here = hovered || touring;
			loaded ||= here;
			return follow(value, here ? 1 : 0, dt, 0.2);
		});
		load = follow(load, loaded ? 1 : 0, dt, 0.12);
		empty = loaded ? 0 : empty + dt;

		const awake = loaded || empty < IDLE;
		let target = data.park;
		if (awake) {
			door = follow(door, 1, dt, 0.16);
			target = door > 0.85 ? data.docked : data.park;
		} else {
			door = follow(door, sled.at < data.park + 1.5 ? 0 : 1, dt, 0.16);
		}
		settle(sled, target, dt, 15);

		const docked = isDocked();
		spin = follow(spin, docked ? FAN_SPEED : 0, dt, 0.5);
		angle += spin * dt;
		rate = follow(rate, docked ? METER_SPEED : 0, dt, 0.4);
		turn += rate * dt;
		calling = follow(calling, loaded && !docked ? 1 : 0, dt, 0.2);
	};

	const draw = () => {
		carriage.setAttribute("transform", moveBy(P, [sled.at, 0, 0]));
		shutter.setAttribute("transform", moveBy(P, [0, 0, data.shutter * door]));
		pan.setAttribute("transform", moveBy(P, [0, 0, -data.panDrop * load]));
		for (const pawn of pawns) {
			const here = presence[Number(pawn.dataset.index)] ?? 0;
			pawn.setAttribute("opacity", here.toFixed(3));
			pawn.setAttribute(
				"transform",
				moveBy(P, [0, 0, (1 - here) * data.pawnRise])
			);
		}
		fan.setAttribute("d", fanPath(P, data.fan, angle));
		const a = turn * Math.PI * 2;
		const [x, y] = data.dial.at;
		const reach = data.dial.r - 3.6;
		const z = data.dial.top + 0.2;
		needle.setAttribute(
			"d",
			lineBetween(
				P,
				[x - Math.sin(a) * 2.6, y + Math.cos(a) * 2.6, z],
				[x + Math.sin(a) * reach, y - Math.cos(a) * reach, z]
			)
		);
		signal.style.opacity = calling.toFixed(3);
		const docked = isDocked();
		light(lamps.machine, docked);
		light(lamps.dock, docked);
		light(lamps.call, loaded);
		light(lamps.pool, Math.abs(sled.rate) > 3);
	};

	return { draw, reset, step };
}
