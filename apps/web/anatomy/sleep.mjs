// Sleep and wake, as a docking bench.
// The world disk never leaves its dock. The machine comes out of the pool
// shed when a player steps on the pad and goes back in when the pad is empty.
import { wireSvg } from "./kit/iso-svg.mjs";
import { bench, context, disk, k, knob, lamp, machine, pawn, projectionFor, ruler, tag } from "./parts.mjs";

const PLATE = { x: -146, y: -74, w: 300, d: 154, r: 9 };

const SHED = { x0: -136, mouth: -58, y0: -30, y1: 30, h: 42, t: 4 };
const RAIL = { from: -130, to: 98, ys: [-18.5, 13.5], d: 5, h: 3 };
const PARK = -96;
const DOCKED = 65;
const DOCK = { x: 98, y: -24, w: 46, d: 48, r: 4 };
const DOCK_H = 14;
const DISK = [122, 0];
const PAD = [116, 58];
const PAN_R = 14;
const PAN_Z = 5;
const PAN_DROP = 1.4;
const PAWNS = [
	[-6, -5],
	[7, -1],
	[-1, 7.5],
];
const PAWN_RISE = 26;
const DIAL = [-6, 59];
const DIAL_R = 13;
const DIAL_TOP = 8;
const BOX = { x: -118, y: 44, w: 34, d: 24, r: 2.5 };
const BOX_H = 9;

export const points = [
	...k.boxCorners(PLATE, -17, 0),
	[SHED.x0, SHED.y0, SHED.h + SHED.t + 7],
	[DISK[0], -16, DOCK_H + 37],
];

export function build({ scale, pose = {} } = {}) {
	const P = projectionFor(points, { scale });
	const c = context(P);
	const { S, L, D, at, face, group, move, byDepth } = c;
	const { x0, mouth, y0, y1, h, t } = SHED;
	const out = [];

	// 1. Bench, ruler beside the track, tag, signal wire.
	out.push(bench(c, PLATE));
	out.push(ruler(c, { x: -50, y: 25, w: 144, d: 7, r: 1 }, 0));
	out.push(tag(c, { x: 30, y: 51, w: 42, d: 15, r: 1.5 }, 0));
	const wire = [
		[96, 50],
		[96, 37.5],
		[-76, 37.5],
		[-76, 52],
		[BOX.x + BOX.w, 52],
	].map(([x, y]) => at([x, y, 0]));
	out.push(wireSvg(wire[0], wire.at(-1), { via: wire.slice(1, -1), tone: "lo" }));
	out.push(
		`<path class="iso-line an-signal" data-tone="lit" data-flow="" data-part="signal" d="${k.pathOf(wire)}"/>`
	);

	// 2. The shed, back half: far wall, back wall and the dark inside.
	const inside = [
		face(
			[
				[x0 + t, y0 + t, 0],
				[mouth, y0 + t, 0],
				[mouth, y1 - t, 0],
				[x0 + t, y1 - t, 0],
			],
			0,
			"faint"
		),
	];
	out.push(S(k.slabOf({ x: x0, y: y0, w: mouth - x0, d: t, r: 0.6 }, 0, h, P, 2), { tone: "mid" }));
	out.push(S(k.slabOf({ x: x0, y: y0 + t, w: t, d: y1 - y0 - t * 2, r: 0.4 }, 0, h, P, 2), { tone: "mid" }));
	inside.push(
		face(
			[
				[x0 + t, y0 + t, 0],
				[x0 + t, y1 - t, 0],
				[x0 + t, y1 - t, h],
				[x0 + t, y0 + t, h],
			],
			0,
			"faint"
		),
		face(
			[
				[x0 + t, y0 + t, 0],
				[mouth, y0 + t, 0],
				[mouth, y0 + t, h],
				[x0 + t, y0 + t, h],
			],
			1,
			"faint"
		)
	);
	out.push(inside.join(""));

	// 3. Rails with their screws.
	for (const y of RAIL.ys) {
		out.push(
			S(k.slabOf({ x: RAIL.from, y, w: RAIL.to - RAIL.from, d: RAIL.d, r: 1 }, 0, RAIL.h, P, 3, 0.4), {
				tone: "mid",
			})
		);
		const screws = [];
		for (let x = RAIL.from + 12; x < RAIL.to - 4; x += 30) {
			screws.push(at([x, y + RAIL.d / 2, RAIL.h]));
		}
		out.push(D(screws, { size: 0.4 }));
	}

	// 4. The machine on its sled.
	const M = machine(c, { z: 4 });
	const carriageX = pose.docked === false ? PARK : DOCKED;
	out.push(group(M.svg, { "data-part": "carriage", transform: move([carriageX, 0, 0]) }));

	// 5. The shutter, sliding in the mouth.
	const sx = mouth - 0.6;
	const door = [
		[sx, y0 + t, 0],
		[sx, y1 - t, 0],
		[sx, y1 - t, h],
		[sx, y0 + t, h],
	];
	const slats = [];
	for (let z = 4.2; z < h - 1; z += 4.2) {
		slats.push(k.segment([sx, y0 + t, z], [sx, y1 - t, z], P));
	}
	const shutter = [
		`<path class="iso-fill" d="${c.loop(door)}"/>`,
		face(door, 2, "mid"),
		L(slats.join(""), { tone: "lo" }),
		L(k.segment([sx, y0 + t, 1.6], [sx, y1 - t, 1.6], P), { tone: "mid" }),
		D([at([sx, 0, 2.9])], { size: 0.6, tone: "hi" }),
	].join("");
	const open = pose.docked === false ? 0 : 1;
	out.push(
		`<clipPath id="an-sleep-mouth"><path d="${c.loop(door)}"/></clipPath>`,
		`<g clip-path="url(#an-sleep-mouth)"><g data-part="shutter" transform="${move([0, 0, h * open])}">${shutter}</g></g>`
	);

	// 6. The shed, front half: near wall, roof, shutter box, vents, beacon.
	out.push(S(k.slabOf({ x: x0, y: y1 - t, w: mouth - x0, d: t, r: 0.6 }, 0, h, P, 2), { tone: "mid" }));
	const roof = { x: x0 - 1.5, y: y0 - 1.5, w: mouth - x0 + 3, d: y1 - y0 + 3, r: 2.5 };
	out.push(S(k.slabOf(roof, h, t, P, 4, 0.9), { tone: "mid" }));
	const roofTop = h + t;
	const slots = [0, 1, 2, 3].map((index) =>
		k.planOutline({ x: x0 + 12 + index * 11, y: -15, w: 5, d: 30, r: 2.5 }, roofTop, P, 5)
	);
	out.push(L(slots.join(""), { tone: "lo" }));
	out.push(D(k.corners(roof, 4.5).map(([x, y]) => at([x, y, roofTop])), { size: 0.45 }));
	out.push(
		S(k.slabOf({ x: mouth - 10, y: y0 + 2, w: 9, d: y1 - y0 - 4, r: 1.6 }, roofTop, 5.5, P, 3, 0.5), {
			tone: "mid",
		})
	);
	out.push(
		D([at([mouth - 5.5, y0 + 6, roofTop + 5.5]), at([mouth - 5.5, y1 - 6, roofTop + 5.5])], { size: 0.45 })
	);
	out.push(lamp(c, x0 + 60, y1 - 8, roofTop, "pool"));

	// 7. The dock and the world disk that stays in it.
	out.push(S(k.slabOf(DOCK, 0, DOCK_H, P, 6, 1), { tone: "mid", inner: L(k.sideSeam(DOCK, 4, P, 6), { tone: "faint" }) }));
	out.push(L(k.planOutline(k.insetPlan(DOCK, 3), DOCK_H, P, 6), { tone: "faint" }));
	out.push(L(k.planOutline({ x: DOCK.x + 3, y: -10, w: 7, d: 20, r: 1.2 }, DOCK_H, P, 3), { tone: "lo" }));
	out.push(D([-6, -2, 2, 6].map((y) => at([DOCK.x + 6.5, y, DOCK_H])), { size: 0.5, tone: "hi" }));
	const cradle = { x: DISK[0] - 7, y: -19, w: 14, d: 38, r: 2 };
	out.push(S(k.slabOf(cradle, DOCK_H, 3.4, P, 4, 0.4), { tone: "mid" }));
	out.push(disk(c, DISK[0], DISK[1], DOCK_H + 1.2));
	out.push(S(k.slabOf({ x: DISK[0] + 5, y: -19, w: 2, d: 38, r: 0.8 }, DOCK_H, 3.4, P, 2), { tone: "mid", crease: "none" }));
	out.push(S(k.slabOf({ x: DISK[0] - 7, y: 17, w: 14, d: 2, r: 0.8 }, DOCK_H, 3.4, P, 2), { tone: "mid", crease: "none" }));
	out.push(knob(c, DOCK.x + 8, 16.5, DOCK_H, { r: 3.2, h: 3, count: 22 }));
	out.push(lamp(c, DOCK.x + 39, 16, DOCK_H, "dock"));

	// 8. The call box that the pad's wire runs to.
	out.push(S(k.slabOf(BOX, 0, BOX_H, P, 4, 0.7), { tone: "mid", inner: L(k.sideSeam(BOX, 2.4, P, 4), { tone: "faint" }) }));
	out.push(L(k.planOutline(k.insetPlan(BOX, 2.6), BOX_H, P, 4), { tone: "faint" }));
	out.push(knob(c, BOX.x + 10, BOX.y + 12, BOX_H, { r: 4.4, h: 3.4 }));
	out.push(lamp(c, BOX.x + 25, BOX.y + 8, BOX_H, "call", { r: 2 }));
	out.push(D([at([BOX.x + 25, BOX.y + 17, BOX_H]), at([BOX.x + 30, BOX.y + 17, BOX_H])], { size: 0.45 }));

	// 9. The hour meter: 24 ticks, and a needle that only turns while docked.
	const [dx, dy] = DIAL;
	out.push(S(k.cylinder(dx, dy, DIAL_R + 2, 0, 1.4, P, 56), { tone: "lo", crease: "none" }));
	out.push(S(k.cylinder(dx, dy, DIAL_R, 1.4, DIAL_TOP - 1.4, P, 64, 0.7), { tone: "hi", crease: "lo" }));
	out.push(L(k.knurl(dx, dy, DIAL_R, DIAL_TOP - 2.8, DIAL_TOP, 72, P, 0.3), { tone: "lo" }));
	out.push(L(k.sideArc(dx, dy, DIAL_R, DIAL_TOP - 2.8, P, 40), { tone: "faint" }));
	out.push(L(k.ring(dx, dy, DIAL_R - 1.8, DIAL_TOP, P, 56), { tone: "lo" }));
	const ticks = k.radialTicks(dx, dy, DIAL_R - 2.4, 24, 6, DIAL_TOP, [1.4, 2.8], P);
	out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
	out.push(L(k.ring(dx, dy, 1.5, DIAL_TOP, P, 14), { tone: "mid" }));
	out.push(
		`<path data-part="needle" class="iso-line" data-tone="lit" data-free="start" style="stroke-width:1.1" d="${needleAt(P, pose.turn ?? 0.18)}"/>`
	);

	// 10. The player pad: a pan on a post, and the players who stand on it.
	const [px, py] = PAD;
	out.push(S(k.cylinder(px, py, 7.5, 0, 1.6, P, 28), { tone: "lo", crease: "none" }));
	out.push(S(k.cylinder(px, py, 3, 1.6, PAN_Z - 1.6, P, 20), { tone: "mid", crease: "none" }));
	out.push(S(k.slabOf({ x: 92, y: 50, w: 8, d: 10, r: 1.5 }, 0, 2.4, P, 3), { tone: "mid", crease: "none" }));
	const pan = [
		S(k.cylinder(px, py, PAN_R, PAN_Z, 2.2, P, 56, 0.6), { tone: "hi", crease: "lo" }),
		L(k.ring(px, py, PAN_R - 2.4, PAN_Z + 2.2, P, 48), { tone: "lo" }),
		L(PAWNS.map(([x, y]) => k.ring(px + x, py + y, 5.2, PAN_Z + 2.2, P, 18)).join(""), { tone: "faint" }),
	];
	const order = byDepth(PAWNS.map(([x, y], index) => [px + x, py + y, 0, index]));
	const present = pose.players ?? 2;
	for (const [x, y, , index] of order) {
		const here = index < present;
		pan.push(
			`<g data-part="pawn" data-index="${index}" opacity="${here ? 1 : 0}" transform="${move([0, 0, here ? 0 : PAWN_RISE])}">${pawn(c, x, y, PAN_Z + 2.2)}</g>`
		);
	}
	out.push(group(pan, { "data-part": "pan", transform: move([0, 0, present > 0 ? -PAN_DROP : 0]) }));

	return {
		id: "sleep",
		label:
			"A bench with a track. At one end a world disk stands in its dock and never moves. At the other end is a shed with a shutter. When a player steps on the round pad, the shutter opens and a machine rolls out along the track to the disk; its fan turns and an hour meter runs. When the pad is empty the machine rolls back into the shed and the meter stops. The disk stays.",
		body: out.join(""),
		data: {
			P,
			park: PARK,
			docked: DOCKED,
			shutter: h,
			panDrop: PAN_DROP,
			pawnRise: PAWN_RISE,
			pawns: PAWNS.length,
			dial: { at: DIAL, r: DIAL_R, top: DIAL_TOP },
			fan: M.fan,
		},
	};
}

export function needleAt(P, turn) {
	const angle = turn * Math.PI * 2;
	const [x, y] = DIAL;
	const reach = DIAL_R - 3.6;
	return k.lineOnTop(
		[x - Math.sin(angle) * 2.6, y + Math.cos(angle) * 2.6],
		[x + Math.sin(angle) * reach, y - Math.cos(angle) * reach],
		DIAL_TOP + 0.2,
		P
	);
}
