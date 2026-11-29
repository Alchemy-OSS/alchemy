import {
	clamp,
	follow,
	type Live,
	light,
	lineBetween,
	moveBy,
	type Projection,
	part,
	parts,
	type Spring,
	settle,
} from "./runtime";

export interface BackupsData {
	bedDrop: number;
	dial: { at: [number, number]; r: number; top: number };
	dockDrop: number;
	kept: number;
	/** Where on the dial the nightly backup trips, as a share of one turn. */
	mark: number;
	P: Projection;
	park: number;
	pitch: number;
	slot: number;
}

type Phase =
	| "wait"
	| "copy"
	| "reach"
	| "grab"
	| "lift"
	| "carry"
	| "lower"
	| "release"
	| "rise"
	| "shift"
	| "blank";

/** Where the head and its jaw should be heading: [along the beam, down]. */
type Aim = [number, number];

/** One night on the timer, in seconds. */
const NIGHT = 8;
const COPY = 0.9;
const GRAB = 0.18;
const SHIFT = 0.9;
const BLANK = 0.5;
const NEAR = 0.25;
const PRESS = 1.6;
const STIFF = 34;

const smooth = (value: number) => {
	const t = clamp(value, 0, 1);
	return t * t * (3 - 2 * t);
};

/** The copy station: the world disk is copied, the copy joins the row. */
export function backupsLive(svg: SVGSVGElement, data: BackupsData): Live {
	const { P } = data;
	const head = part(svg, '[data-part="head"]');
	const grips = parts(svg, '[data-part="grip"]');
	const carried = part(svg, '[data-part="carried"]');
	const print = part(svg, '[data-part="carried"] [data-print]');
	const row = part(svg, '[data-part="row"]');
	const cards = parts(svg, "[data-card]");
	const needle = part(svg, '[data-part="needle"]');
	const signal = part(svg, '[data-part="signal"]');
	const button = part(svg, '[data-part="button"]');
	const copyLamp = part(svg, '[data-lamp="copy"]');
	const timerLamp = part(svg, '[data-lamp="timer"]');

	const sled: Spring = { at: 0, rate: 0 };
	const grip: Spring = { at: 0, rate: 0 };
	let phase: Phase = "carry";
	let time = 0;
	let turn = 0.3;
	let held = true;
	let card = { drop: 0, x: 0 };
	let ink = 1;
	let ghost = 1;
	let shift = 0;
	let pressed = 0;
	let wasHovered = false;
	let due = false;

	const reset = () => {
		sled.at = (data.park + data.slot) / 2;
		sled.rate = 0;
		grip.at = 0;
		grip.rate = 0;
		phase = "carry";
		time = 0;
		turn = 0.3;
		held = true;
		card = { drop: 0, x: sled.at };
		ink = 1;
		ghost = 1;
		shift = 0;
		pressed = 0;
		wasHovered = false;
		due = false;
	};

	const go = (next: Phase) => {
		phase = next;
		time = 0;
	};
	const when = (ready: boolean, next: Phase) => {
		if (ready) {
			go(next);
		}
	};
	const near = (spring: Spring, target: number) =>
		Math.abs(spring.at - target) < NEAR;

	const home: Aim = [data.park, 0];
	const overDock: Aim = [data.park, data.dockDrop];
	const overRail: Aim = [data.slot, 0];
	const onRail: Aim = [data.slot, data.bedDrop];

	/** Each phase does its own small thing and says where the head should go. */
	const phases: Record<Phase, (dt: number) => Aim> = {
		blank: (dt) => {
			ghost = follow(ghost, 1, dt, 0.16);
			if (time > BLANK) {
				ghost = 1;
				go("wait");
			}
			return home;
		},
		carry: () => {
			when(near(sled, data.slot), "lower");
			return overRail;
		},
		copy: (dt) => {
			ink = follow(ink, 1, dt, 0.25);
			when(time > COPY, "reach");
			return home;
		},
		grab: () => {
			held = true;
			when(time > GRAB, "lift");
			return overDock;
		},
		lift: () => {
			when(near(grip, 0), "carry");
			return home;
		},
		lower: () => {
			when(near(grip, data.bedDrop), "release");
			return onRail;
		},
		reach: () => {
			when(near(grip, data.dockDrop), "grab");
			return overDock;
		},
		release: () => {
			held = false;
			when(time > GRAB, "rise");
			return onRail;
		},
		rise: () => {
			when(near(grip, 0), "shift");
			return overRail;
		},
		shift: () => {
			shift = smooth(time / SHIFT);
			if (time > SHIFT && near(sled, data.park)) {
				// The row has moved up. A fresh blank card appears in the copy slot.
				shift = 0;
				ink = 0;
				ghost = 0;
				card = { drop: data.dockDrop, x: data.park };
				go("blank");
			}
			return home;
		},
		wait: () => {
			if (due) {
				due = false;
				go("copy");
			}
			return home;
		},
	};

	const step = (dt: number, hovered: boolean) => {
		const before = turn % 1;
		turn += dt / NIGHT;
		if (before < data.mark && turn % 1 >= data.mark) {
			due = true;
		}
		if (hovered && !wasHovered) {
			due = true;
			pressed = PRESS;
		}
		wasHovered = hovered;
		pressed = Math.max(0, pressed - dt);
		time += dt;
		const [along, down] = phases[phase](dt);
		settle(sled, along, dt, STIFF);
		settle(grip, down, dt, STIFF);
		if (held) {
			card = { drop: grip.at, x: sled.at };
		}
	};

	const cardOpacity = (index: number, moving: boolean) => {
		if (index === 0) {
			return moving ? 1 : 0;
		}
		return index === data.kept ? 1 - shift : 1;
	};

	const drawCards = (moving: boolean) => {
		carried.setAttribute("transform", moveBy(P, [card.x, 0, -card.drop]));
		carried.setAttribute("opacity", (moving ? 0 : ghost).toFixed(3));
		print.setAttribute("opacity", ink.toFixed(3));
		row.setAttribute("transform", moveBy(P, [shift * data.pitch, 0, 0]));
		for (const element of cards) {
			const opacity = cardOpacity(Number(element.dataset.card), moving);
			element.setAttribute("opacity", opacity.toFixed(3));
		}
	};

	const drawNeedle = () => {
		const a = turn * Math.PI * 2;
		const [x, y] = data.dial.at;
		const reach = data.dial.r - 3.2;
		const z = data.dial.top + 0.2;
		needle.setAttribute(
			"d",
			lineBetween(
				P,
				[x - Math.sin(a) * 2.2, y + Math.cos(a) * 2.2, z],
				[x + Math.sin(a) * reach, y - Math.cos(a) * reach, z]
			)
		);
	};

	const draw = () => {
		head.setAttribute("transform", moveBy(P, [sled.at, 0, 0]));
		for (const element of grips) {
			element.setAttribute("transform", moveBy(P, [0, 0, -grip.at]));
		}
		drawCards(phase === "shift");
		drawNeedle();
		const copying = phase === "copy";
		signal.style.opacity = copying ? "1" : "0";
		button.setAttribute("transform", moveBy(P, [0, 0, pressed > 0 ? -2 : 0]));
		light(copyLamp, copying);
		light(timerLamp, phase !== "wait" && phase !== "blank");
	};

	return { draw, reset, step };
}
