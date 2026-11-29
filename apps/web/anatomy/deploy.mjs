// A deploy, as a kit that assembles itself.
// Five pieces come down in the order a server is built: the firewall, the
// world disk, the machine, the agent, the game. Then a player can step up.
import { bench, context, disk, k, knob, lamp, machine, pawn, projectionFor, ruler, tag } from "./parts.mjs";

const PLATE = { x: -66, y: -58, w: 184, d: 136, r: 9 };
const WALL = { x0: -46, x1: 96, y0: -38, y1: 38, t: 3, h: 8 };
const SEAT_H = 3;
const DOCK = { x: 33, y: -24, w: 50, d: 48, r: 4 };
const DOCK_H = 14;
const DISK_X = 57;
const GAME_X = 71;
const PAD = [22, 57];
const PORTS = [6, 12, 18, 24, 30];
const OPEN = 2;
const RISE = 44;

export const points = [...k.boxCorners(PLATE, -17, 0), [-24, -14, 52 + RISE * 0.3], [DISK_X, -16, DOCK_H + 36]];

/** A game cartridge: narrower than the world disk, with a pad and two buttons on its face. */
function cartridge(c, x, z) {
	const { P, S, L, D, at } = c;
	const w = 5;
	const d = 24;
	const h = 22;
	const plan = { x: x - w / 2, y: -d / 2, w, d, r: 1.4 };
	const fx = x + w / 2;
	const top = z + h;
	const mid = z + h / 2 + 1;
	const cross = [
		k.segment([fx, 6.5, mid], [fx, 1.5, mid], P),
		k.segment([fx, 4, mid - 2.5], [fx, 4, mid + 2.5], P),
	].join("");
	return [
		S(k.slabOf(plan, z, h, P, 4, 0.5), {
			tone: "hi",
			inner: L(k.sideSeam(plan, top - 4, P, 4), { tone: "faint" }),
		}),
		L(cross, { tone: "mid" }),
		D([at([fx, -3, mid + 1.2]), at([fx, -6.4, mid - 1.2])], { size: 0.7, tone: "hi" }),
		L([-3, 0, 3].map((y) => k.lineOnTop([x - w / 2 + 1.2, y], [x + w / 2 - 1.2, y], top, P)).join(""), { tone: "mid" }),
	].join("");
}

export function build({ scale } = {}) {
	const P = projectionFor(points, { scale });
	const c = context(P);
	const { S, L, D, at, group, move, slotY } = c;
	const { x0, x1, y0, y1, t, h } = WALL;
	const out = [];
	const piece = (name, children) => group(children, { "data-piece": name });

	// 1. Bench with a ruler and a tag at the front.
	out.push(bench(c, PLATE));
	out.push(ruler(c, { x: -56, y: 62, w: 62, d: 7, r: 1 }, 0));
	out.push(tag(c, { x: 60, y: 50, w: 40, d: 15, r: 1.5 }, 0));

	// 2. The site: the outline the firewall stands on, and four locating pins.
	out.push(L(k.planOutline({ x: x0, y: y0, w: x1 - x0, d: y1 - y0, r: 1 }, 0, P, 2), { tone: "faint" }));
	out.push(D(k.corners({ x: x0, y: y0, w: x1 - x0, d: y1 - y0 }, 1.5).map(([x, y]) => at([x, y, 0])), { size: 0.5 }));

	// 3. The firewall, far half.
	const far = [
		S(k.slabOf({ x: x0, y: y0, w: x1 - x0, d: t, r: 0.6 }, 0, h, P, 2, 0.3), { tone: "mid" }),
		S(k.slabOf({ x: x0, y: y0 + t, w: t, d: y1 - y0 - t * 2, r: 0.4 }, 0, h, P, 2, 0.3), { tone: "mid" }),
	];
	out.push(piece("firewall", far));

	// 4. The machine on its seat, and the agent that rides on it.
	const seat = { x: -31, y: -21, w: 62, d: 42, r: 3 };
	out.push(S(k.slabOf(seat, 0, SEAT_H, P, 4, 0.5), { tone: "mid" }));
	out.push(D(k.corners(seat, 3.5).map(([x, y]) => at([x, y, SEAT_H])), { size: 0.45 }));
	const M = machine(c, { z: 0, sled: false, fins: false });
	out.push(piece("machine", M.svg));
	const pod = { x: -24, y: -13, w: 22, d: 22, r: 2.5 };
	const podTop = M.top + 6;
	const mast = [-17, -6];
	const agent = [
		S(k.slabOf(pod, M.top, 6, P, 4, 0.6), { tone: "hi", crease: "lo", inner: L(k.sideSeam(pod, M.top + 1.6, P, 4), { tone: "faint" }) }),
		L(k.planOutline(k.insetPlan(pod, 2.4), podTop, P, 4), { tone: "faint" }),
		D([at([pod.x + 4, pod.y + pod.d - 4, podTop]), at([pod.x + pod.w - 4, pod.y + 4, podTop])], { size: 0.45 }),
		S(k.cylinder(mast[0], mast[1], 2.2, podTop, 1.4, P, 16), { tone: "mid", crease: "none" }),
		S(k.cylinder(mast[0], mast[1], 0.8, podTop + 1.4, 15, P, 10), { tone: "hi", crease: "none" }),
		S(k.cylinder(mast[0], mast[1], 1.7, podTop + 16.4, 2.2, P, 14, 0.3), { tone: "hi" }),
		lamp(c, -8, 3, podTop, "agent", { r: 1.9 }),
	];
	out.push(piece("agent", agent));

	// 5. The dock, the world disk and the game.
	out.push(S(k.slabOf(DOCK, 0, DOCK_H, P, 6, 1), { tone: "mid", inner: L(k.sideSeam(DOCK, 4, P, 6), { tone: "faint" }) }));
	out.push(L(k.planOutline(k.insetPlan(DOCK, 3), DOCK_H, P, 6), { tone: "faint" }));
	out.push(L(k.planOutline({ x: DOCK.x + 3, y: -10, w: 7, d: 20, r: 1.2 }, DOCK_H, P, 3), { tone: "lo" }));
	out.push(D([-6, -2, 2, 6].map((y) => at([DOCK.x + 6.5, y, DOCK_H])), { size: 0.5, tone: "hi" }));
	const cradle = { x: DISK_X - 7, y: -19, w: GAME_X - DISK_X + 13, d: 38, r: 2 };
	out.push(S(k.slabOf(cradle, DOCK_H, 3.4, P, 4, 0.4), { tone: "mid" }));
	out.push(piece("volume", disk(c, DISK_X, 0, DOCK_H + 1.2)));
	out.push(piece("game", cartridge(c, GAME_X, DOCK_H + 1.2)));
	out.push(S(k.slabOf({ x: GAME_X + 4, y: -19, w: 2, d: 38, r: 0.8 }, DOCK_H, 3.4, P, 2), { tone: "mid", crease: "none" }));
	out.push(S(k.slabOf({ x: cradle.x, y: 17, w: cradle.w, d: 2, r: 0.8 }, DOCK_H, 3.4, P, 2), { tone: "mid", crease: "none" }));
	out.push(knob(c, DOCK.x + 8, 16.5, DOCK_H, { r: 3.2, h: 3, count: 22 }));
	out.push(lamp(c, DOCK.x + DOCK.w - 4.5, 20.5, DOCK_H, "dock", { r: 1.9 }));

	// 6. The firewall, near half, with its row of ports. One of them is open.
	const front = { x: x0, y: y1 - t, w: x1 - x0, d: t, r: 0.6 };
	const ports = PORTS.map((x, index) =>
		index === OPEN
			? `<path class="an-port" data-lamp="port" d="${slotY(x, x + 4, y1, 2.4, 5.6)}"/>`
			: L(slotY(x, x + 4, y1, 2.4, 5.6), { tone: "lo" })
	);
	const near = [
		S(k.slabOf({ x: x1 - t, y: y0 + t, w: t, d: y1 - y0 - t * 2, r: 0.4 }, 0, h, P, 2, 0.3), { tone: "mid" }),
		S(k.slabOf(front, 0, h, P, 2, 0.3), { tone: "mid" }),
		ports.join(""),
		D([at([x0 + 8, y1, 4]), at([x1 - 8, y1, 4])], { size: 0.45 }),
	];
	out.push(piece("firewall", near));

	// 7. The doormat outside the open port, and the player who arrives.
	const [px, py] = PAD;
	out.push(S(k.cylinder(px, py, 12, 0, 1.4, P, 48, 0.5), { tone: "mid" }));
	out.push(L(k.ring(px, py, 9.4, 1.4, P, 40), { tone: "lo" }));
	out.push(L(k.ring(px, py, 5.2, 1.4, P, 20), { tone: "faint" }));
	out.push(L(k.lineOnTop([PORTS[OPEN] + 2, y1], [PORTS[OPEN] + 2, py - 12], 0, P), { tone: "lo" }));
	out.push(group(pawn(c, px, py, 1.4), { "data-part": "pawn", transform: move([0, 0, 0]) }));

	return {
		id: "deploy",
		label:
			"A small bench where a server builds itself. A low firewall with a row of ports comes down first, then the world disk into its dock, then the machine beside it, then an agent with an antenna on top of the machine, then the game cartridge next to the disk. Lamps turn on, one port opens, and a player steps onto the mat in front of it.",
		body: out.join(""),
		data: {
			P,
			rise: RISE,
			fan: M.fan,
			order: ["firewall", "volume", "machine", "agent", "game"],
		},
	};
}
