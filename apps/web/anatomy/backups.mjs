// Backups, as a copy station.
// On a timer (or when the button is pressed) the world disk is copied onto a
// blank card. A gantry carries the card to a rail of snapshots; the row moves
// up one place and the oldest card leaves. The world disk itself never moves.
import { wireSvg } from "./kit/iso-svg.mjs";
import { bench, context, disk, k, knob, lamp, projectionFor, ruler, tag } from "./parts.mjs";

const PLATE = { x: -150, y: -74, w: 216, d: 154, r: 9 };
const DOCK = { x: -128, y: -24, w: 42, d: 48, r: 4 };
const DOCK_H = 14;
const DISK_X = -114;
const PARK = -99;
const SEAT = DOCK_H + 1.2;
const BED = { x: -70, y: -17, w: 112, d: 34, r: 2 };
const BED_H = 5;
const SLOT = -60;
const PITCH = 15;
const KEPT = 5;
const CARD = { foot: 3, h: 26, w: 5, d: 26 };
const BEAM = { y: -43, d: 6, z: 66, h: 6 };
const POSTS = [-140, 56];
const GRIP_Z = 58;
const ROD = 40;
const DIAL = [-66, 57];
const DIAL_R = 11;
const CONSOLE = { x: -96, y: 44, w: 150, d: 26, r: 3 };
const CONSOLE_H = 5;
const DIAL_TOP = CONSOLE_H + 6;
const MARK = 4 / 24;
const BUTTON = [28, 57];

const CARD_TOP = CARD.foot + CARD.h;
const DOCK_DROP = GRIP_Z - (SEAT + CARD_TOP);
const BED_DROP = GRIP_Z - (BED_H + CARD_TOP);

export const points = [
	...k.boxCorners(PLATE, -17, 0),
	[PARK, 0, GRIP_Z + 4 + ROD],
	[POSTS[0], BEAM.y, BEAM.z + BEAM.h + 6],
];

/** A snapshot card standing on its shoe, built with the shoe's base at z. */
function card(c, x, z) {
	const { P, S } = c;
	const shoe = S(k.slabOf({ x: x - 4.5, y: -11, w: 9, d: 22, r: 1 }, z, CARD.foot, P, 2, 0.3), {
		tone: "mid",
	});
	return (
		shoe +
		disk(c, x, 0, z + CARD.foot, { lit: false, h: CARD.h, w: CARD.w, d: CARD.d, name: "card" })
	);
}

/** The outline of a set of world points on screen (their convex hull). */
function hullPath(c, points3) {
	const flat = points3.map(c.at).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	const lower = [];
	for (const point of flat) {
		while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), point) <= 0) {
			lower.pop();
		}
		lower.push(point);
	}
	const upper = [];
	for (const point of [...flat].reverse()) {
		while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), point) <= 0) {
			upper.pop();
		}
		upper.push(point);
	}
	return k.pathOf([...lower.slice(0, -1), ...upper.slice(0, -1)], true);
}

export function needleAt(P, turn) {
	const angle = turn * Math.PI * 2;
	const [x, y] = DIAL;
	const reach = DIAL_R - 3.2;
	return k.lineOnTop(
		[x - Math.sin(angle) * 2.2, y + Math.cos(angle) * 2.2],
		[x + Math.sin(angle) * reach, y - Math.cos(angle) * reach],
		DIAL_TOP + 0.2,
		P
	);
}

export function build({ scale, pose = {} } = {}) {
	const P = projectionFor(points, { scale });
	const c = context(P);
	const { S, L, D, at, group, move } = c;
	const out = [];

	// 1. Bench, and the ruler that counts the places on the rail.
	out.push(bench(c, PLATE));
	out.push(ruler(c, { x: BED.x, y: 20, w: BED.w, d: 7, r: 1 }, 0, { step: 3, every: 5 }));

	// 2. The gantry: two posts and the beam the head rides on.
	const beam = { x: POSTS[0] - 6, y: BEAM.y, w: POSTS[1] - POSTS[0] + 12, d: BEAM.d, r: 1.2 };
	const postY = BEAM.y + BEAM.d / 2;
	for (const x of POSTS) {
		out.push(S(k.cylinder(x, postY, 6, 0, 2.4, P, 28), { tone: "mid" }));
		out.push(D([at([x + 4.2, postY, 2.4]), at([x - 4.2, postY, 2.4])], { size: 0.4 }));
		out.push(
			S(k.cylinder(x, postY, 3, 2.4, BEAM.z - 2.4, P, 24), {
				tone: "mid",
				crease: "none",
				inner: L([22, 44].map((z) => k.sideArc(x, postY, 3, z, P, 14)).join(""), { tone: "faint" }),
			})
		);
	}
	out.push(
		S(k.slabOf(beam, BEAM.z, BEAM.h, P, 3, 0.5), {
			tone: "mid",
			inner: L(k.sideSeam(beam, BEAM.z + 2, P, 3), { tone: "faint" }),
		})
	);
	out.push(D(POSTS.map((x) => at([x, postY, BEAM.z + BEAM.h])), { size: 0.5 }));

	// 3. The dock: the world disk, and beside it the slot where copies are made.
	out.push(
		S(k.slabOf(DOCK, 0, DOCK_H, P, 6, 1), {
			tone: "mid",
			inner: L(k.sideSeam(DOCK, 4, P, 6), { tone: "faint" }),
		})
	);
	out.push(L(k.planOutline(k.insetPlan(DOCK, 3), DOCK_H, P, 6), { tone: "faint" }));
	const cradle = { x: DISK_X - 7, y: -19, w: PARK - DISK_X + 14, d: 38, r: 2 };
	out.push(S(k.slabOf(cradle, DOCK_H, 3.4, P, 4, 0.4), { tone: "mid" }));
	out.push(disk(c, DISK_X, 0, SEAT));
	const link = [at([DISK_X, 21.5, DOCK_H]), at([PARK, 21.5, DOCK_H])];
	out.push(wireSvg(link[0], link[1], { tone: "lo", size: 1 }));
	out.push(
		`<path class="iso-line an-signal" data-tone="lit" data-part="signal" d="${k.pathOf(link)}"/>`
	);

	// 4. The rail of snapshots: bed, far guide and the six places.
	out.push(
		S(k.slabOf(BED, 0, BED_H, P, 4, 0.7), {
			tone: "mid",
			inner: L(k.sideSeam(BED, 1.6, P, 4), { tone: "faint" }),
		})
	);
	const guide = (y) =>
		S(k.slabOf({ x: BED.x + 2, y, w: BED.w - 8, d: 3, r: 0.8 }, BED_H, 2.5, P, 2, 0.3), {
			tone: "mid",
		});
	out.push(guide(-15));
	const seats = [];
	for (let slot = 0; slot <= KEPT; slot++) {
		seats.push(
			k.planOutline(
				{ x: SLOT + slot * PITCH - 5.2, y: -11.6, w: 10.4, d: 23.2, r: 1.2 },
				BED_H,
				P,
				2
			)
		);
	}
	out.push(L(seats.join(""), { tone: "faint" }));

	// 5. The card in hand: blank in the copy slot, then carried to the rail.
	const carry = pose.carry ?? 0.5;
	const headX = PARK + (SLOT - PARK) * carry;
	out.push(
		group(card(c, 0, GRIP_Z - CARD_TOP), {
			"data-part": "carried",
			transform: move([headX, 0, 0]),
		})
	);

	// The dock's near lips, in front of whatever stands in it.
	out.push(
		S(k.slabOf({ x: PARK + 5, y: -19, w: 2, d: 38, r: 0.8 }, DOCK_H, 3.4, P, 2), {
			tone: "mid",
			crease: "none",
		})
	);
	out.push(
		S(k.slabOf({ x: cradle.x, y: 17, w: cradle.w, d: 2, r: 0.8 }, DOCK_H, 3.4, P, 2), {
			tone: "mid",
			crease: "none",
		})
	);
	out.push(lamp(c, DOCK.x + DOCK.w - 5, 20.5, DOCK_H, "copy", { r: 1.9 }));

	// 6. The snapshots on the rail. They move up together, one place a night.
	const row = [];
	for (let slot = 0; slot <= KEPT; slot++) {
		row.push(
			group(card(c, SLOT + slot * PITCH, BED_H), {
				"data-card": slot,
				opacity: slot === 0 ? 0 : 1,
			})
		);
	}
	out.push(group(row, { "data-part": "row" }));

	// 7. Near guide and the end stop.
	out.push(guide(12));
	out.push(
		S(k.slabOf({ x: BED.x + BED.w - 6, y: BED.y, w: 6, d: BED.d, r: 1.4 }, BED_H, 6, P, 3, 0.4), {
			tone: "mid",
		})
	);
	out.push(
		D([at([BED.x + BED.w - 3, -10, BED_H + 6]), at([BED.x + BED.w - 3, 10, BED_H + 6])], {
			size: 0.45,
		})
	);

	// 8. The console: a 24 hour timer with its 04:00 trip pin, and the button.
	out.push(
		S(k.slabOf(CONSOLE, 0, CONSOLE_H, P, 5, 0.8), {
			tone: "mid",
			inner: L(k.sideSeam(CONSOLE, 1.6, P, 5), { tone: "faint" }),
		})
	);
	out.push(L(k.planOutline(k.insetPlan(CONSOLE, 2.6), CONSOLE_H, P, 5), { tone: "faint" }));
	out.push(D(k.corners(CONSOLE, 5).map(([x, y]) => at([x, y, CONSOLE_H])), { size: 0.45 }));
	const [dx, dy] = DIAL;
	out.push(
		S(k.cylinder(dx, dy, DIAL_R, CONSOLE_H, DIAL_TOP - CONSOLE_H, P, 60, 0.7), {
			tone: "hi",
			crease: "lo",
		})
	);
	out.push(L(k.knurl(dx, dy, DIAL_R, DIAL_TOP - 2.6, DIAL_TOP, 64, P, 0.3), { tone: "lo" }));
	out.push(L(k.sideArc(dx, dy, DIAL_R, DIAL_TOP - 2.6, P, 36), { tone: "faint" }));
	out.push(L(k.ring(dx, dy, DIAL_R - 1.6, DIAL_TOP, P, 52), { tone: "lo" }));
	const ticks = k.radialTicks(dx, dy, DIAL_R - 2.2, 24, 6, DIAL_TOP, [1.3, 2.6], P);
	out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
	const pin = MARK * Math.PI * 2;
	out.push(
		S(
			k.cylinder(
				dx + Math.sin(pin) * (DIAL_R - 3.6),
				dy - Math.cos(pin) * (DIAL_R - 3.6),
				1.1,
				DIAL_TOP,
				1.4,
				P,
				12
			),
			{ tone: "hi", lit: true, crease: "none" }
		)
	);
	out.push(L(k.ring(dx, dy, 1.4, DIAL_TOP, P, 14), { tone: "mid" }));
	out.push(
		`<path data-part="needle" class="iso-line" data-tone="lit" data-free="start" style="stroke-width:1.1" d="${needleAt(P, pose.turn ?? 0.3)}"/>`
	);
	out.push(lamp(c, dx + 20, dy - 6, CONSOLE_H, "timer", { r: 1.9 }));
	out.push(tag(c, { x: -38, y: 50, w: 34, d: 14, r: 1.4 }, CONSOLE_H));
	out.push(knob(c, 8, 57, CONSOLE_H, { r: 4.2, h: 3.2 }));
	const [bx, by] = BUTTON;
	out.push(S(k.cylinder(bx, by, 9.5, CONSOLE_H, 1.6, P, 40), { tone: "mid", crease: "none" }));
	out.push(L(k.ring(bx, by, 8.3, CONSOLE_H + 1.6, P, 36), { tone: "lo" }));
	out.push(
		group(
			[
				S(k.cylinder(bx, by, 7, CONSOLE_H + 1.6, 4, P, 40, 0.7), { tone: "hi", crease: "lo" }),
				L(k.ring(bx, by, 4.6, CONSOLE_H + 5.6, P, 28), { tone: "lo" }),
			],
			{ "data-part": "button" }
		)
	);

	// 9. The head: carriage on the beam, arm, the rod that slides through it, jaw.
	const armY = BEAM.y + BEAM.d + 3;
	const arm = { x: -4, y: armY, w: 8, d: 4 - armY, r: 1.5 };
	const armZ = BEAM.z + 2;
	const shoe = { x: -9, y: BEAM.y - 3, w: 18, d: BEAM.d + 6, r: 2 };
	const rod = [
		S(k.slabOf({ x: -1.8, y: -1.8, w: 3.6, d: 3.6, r: 1.2 }, GRIP_Z + 4, ROD, P, 3), {
			tone: "mid",
			crease: "none",
		}),
		S(k.cylinder(0, 0, 2.6, GRIP_Z + 4 + ROD, 1.6, P, 16), { tone: "mid" }),
	].join("");
	const jaw = [
		S(k.slabOf({ x: -5, y: -7, w: 10, d: 14, r: 1.5 }, GRIP_Z, 4, P, 3, 0.4), { tone: "mid" }),
		S(k.slabOf({ x: 3, y: -6, w: 1.6, d: 12, r: 0.6 }, GRIP_Z - 5, 5, P, 2), {
			tone: "mid",
			crease: "none",
		}),
		D([at([4.6, -3, GRIP_Z - 2.4]), at([4.6, 3, GRIP_Z - 2.4])], { size: 0.4 }),
	].join("");
	const hull = hullPath(
		c,
		k.boxCorners({ x: -3.4, y: -3.4, w: 6.8, d: 6.8 }, armZ + 4, GRIP_Z + ROD + 12)
	);
	const head = [
		group(rod + jaw, { "data-part": "grip" }),
		S(k.slabOf(shoe, BEAM.z - 3, BEAM.h + 6, P, 4, 0.6), {
			tone: "mid",
			inner: L(k.sideSeam(shoe, BEAM.z + 3, P, 4), { tone: "faint" }),
		}),
		D(
			[at([-5, BEAM.y + 3, BEAM.z + BEAM.h + 3]), at([5, BEAM.y + 3, BEAM.z + BEAM.h + 3])],
			{ size: 0.45 }
		),
		S(k.slabOf(arm, armZ, 4, P, 3, 0.5), { tone: "mid" }),
		L(k.ring(0, 0, 3.2, armZ + 4, P, 18), { tone: "lo" }),
		`<clipPath id="an-backups-rod"><path d="${hull}"/></clipPath>`,
		`<g clip-path="url(#an-backups-rod)">${group(rod, { "data-part": "grip" })}</g>`,
	];
	out.push(group(head, { "data-part": "head", transform: move([headX, 0, 0]) }));

	return {
		id: "backups",
		label:
			"A copy station. A world disk stands in a dock and never moves. Next to it a blank card waits. When a 24 hour timer reaches four in the morning, or when the round button is pressed, the disk is copied onto the card. A gantry lifts the card and sets it on a rail of snapshot cards. The row moves up one place and the oldest card leaves the end.",
		body: out.join(""),
		data: {
			P,
			park: PARK,
			slot: SLOT,
			pitch: PITCH,
			kept: KEPT,
			dockDrop: DOCK_DROP,
			bedDrop: BED_DROP,
			dial: { at: DIAL, r: DIAL_R, top: DIAL_TOP },
			mark: MARK,
		},
	};
}
