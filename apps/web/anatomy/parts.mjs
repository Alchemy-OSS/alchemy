// Shared drawing helpers and the parts every Alchemy figure reuses: the bench
// plate, the world disk and the machine. Built with the vendored Anatomy kit.
import * as k from "./kit/iso-kit.mjs";
import { dotsSvg, groupSvg, lineSvg, solidSvg } from "./kit/iso-svg.mjs";

export { k };

export const WIDTH = 720;
export const HEIGHT = 460;

/** One projection scale for the whole set, so the figures share a size. */
export function projectionFor(points, { azimuth = 42, pad = 26, scale } = {}) {
	const fit = k.fitProjection(points, WIDTH, HEIGHT, { pad, azimuth });
	if (!scale || scale >= fit.scale) {
		return fit;
	}
	const centre = [WIDTH / 2, HEIGHT / 2];
	return {
		...fit,
		scale,
		origin: [
			centre[0] - ((centre[0] - fit.origin[0]) / fit.scale) * scale,
			centre[1] - ((centre[1] - fit.origin[1]) / fit.scale) * scale,
		],
	};
}

/** Drawing context bound to one projection. */
export function context(P) {
	const at = (point) => k.iso(point, P);
	const S = (paths, style) => solidSvg(paths, style);
	const L = (d, style) => lineSvg(d, style);
	const D = (points, style) => dotsSvg(points, style);
	const depth = (point) => k.depthOf(point, P);
	const byDepth = (points) =>
		[...points].sort(
			(a, b) => depth([a[0], a[1], a[2] ?? 0]) - depth([b[0], b[1], b[2] ?? 0])
		);
	/** A closed outline through world points (a face in any plane). */
	const loop = (points) => k.pathOf(points.map(at), true);
	/** A filled face in any plane, in one of the four side tones. */
	const face = (points, shade, tone = "lo") =>
		`<path class="iso-shade" data-shade="${shade}" d="${loop(points)}"/>${L(loop(points), { tone })}`;
	/** A closed slot on the face y = const (the left-front face). */
	const slotY = (x0, x1, y, z0, z1) =>
		loop([
			[x0, y, z0],
			[x1, y, z0],
			[x1, y, z1],
			[x0, y, z1],
		]);
	/** A closed slot on the face x = const (the right-front face). */
	const slotX = (x, y0, y1, z0, z1) =>
		loop([
			[x, y0, z0],
			[x, y1, z0],
			[x, y1, z1],
			[x, y0, z1],
		]);
	const group = (children, extra) => groupSvg(children, extra);
	const move = (by) => k.translateAlong(P, by);
	const halo = (plan, z, blur = 5) =>
		`<path class="iso-halo" d="${k.haloOf(plan, z, 0.1, P)}" style="filter:blur(${blur}px)"/>`;
	return { P, at, S, L, D, depth, byDepth, loop, face, slotX, slotY, group, move, halo };
}

/** The bench: a plate on four feet with a groove and corner screws. */
export function bench(c, plate, { height = 12, foot = 5 } = {}) {
	const { P, S, L, D, at, byDepth } = c;
	const out = [
		`<path class="iso-halo" d="${k.haloOf(plate, -height - foot, height, P)}"/>`,
	];
	for (const [x, y] of byDepth(k.corners(plate, 24))) {
		out.push(S(k.cylinder(x, y, 7.5, -height - foot, 1.6, P, 28), { tone: "lo" }));
		out.push(
			S(k.cylinder(x, y, 5.8, -height - foot + 1.6, foot - 1.6, P, 28), {
				tone: "mid",
			})
		);
	}
	out.push(
		S(k.slabOf(plate, -height, height, P, 8, 1.6), {
			tone: "mid",
			className: "an-ground",
			inner: L(k.sideSeam(plate, -height + 3, P, 8), { tone: "faint" }),
		})
	);
	out.push(L(k.planOutline(k.insetPlan(plate, 5), 0, P), { tone: "lo" }));
	const screws = k.corners(plate, 11);
	out.push(
		L(screws.map(([x, y]) => k.ring(x, y, 2.3, 0, P, 16)).join(""), { tone: "lo" })
	);
	out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.55 }));
	return out.join("");
}

/** A ruler strip lying on a face, ticks growing from its far edge. */
export function ruler(c, strip, z, { step = 4, every = 5 } = {}) {
	const { P, S, L, D, at } = c;
	const out = [S(k.slabOf(strip, z, 0.6, P, 3), { tone: "lo", crease: "none" })];
	const ticks = k.topTicks(
		strip.x + 4,
		strip.x + strip.w - 4,
		step,
		every,
		strip.y + 0.5,
		z + 0.6,
		[2, 3.6],
		P
	);
	out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
	out.push(
		D(
			[
				at([strip.x + 2, strip.y + strip.d / 2, z + 0.6]),
				at([strip.x + strip.w - 2, strip.y + strip.d / 2, z + 0.6]),
			],
			{ size: 0.45 }
		)
	);
	return out.join("");
}

/** A label plate: a thin tag with rule lines that stand for print. */
export function tag(c, plan, z) {
	const { P, S, L, D, at } = c;
	const top = z + 0.8;
	const out = [S(k.slabOf(plan, z, 0.8, P, 4), { tone: "lo", crease: "none" })];
	out.push(L(k.planOutline(k.insetPlan(plan, 1.6), top, P, 4), { tone: "faint" }));
	const rules = [0.78, 0.5, 0.64].map((share, index) =>
		k.lineOnTop(
			[plan.x + 5, plan.y + 4 + index * 3.2],
			[plan.x + 5 + (plan.w - 12) * share, plan.y + 4 + index * 3.2],
			top,
			P
		)
	);
	out.push(L(rules.join(""), { tone: "lo", free: true }));
	out.push(
		D(
			[
				at([plan.x + 2.4, plan.y + plan.d / 2, top]),
				at([plan.x + plan.w - 2.4, plan.y + plan.d / 2, top]),
			],
			{ size: 0.4 }
		)
	);
	return out.join("");
}

/** A knurled knob with a pointer line. */
export function knob(c, x, y, z, { r = 4.5, h = 3.6, count = 30 } = {}) {
	const { P, S, L, D, at } = c;
	return [
		S(k.cylinder(x, y, r, z, h, P, 28), { tone: "mid" }),
		L(k.knurl(x, y, r, z, z + h, count, P), { tone: "lo" }),
		L(k.lineOnTop([x, y], [x + r, y], z + h, P), { tone: "hi" }),
		D([at([x, y, z + h])], { size: 0.5, tone: "hi" }),
	].join("");
}

/** A small signal lamp: a collar and a lens that the page can switch on. */
export function lamp(c, x, y, z, name, { r = 2.4 } = {}) {
	const { P, S, L } = c;
	return [
		S(k.cylinder(x, y, r + 1, z, 0.8, P, 20), { tone: "lo", crease: "none" }),
		`<g class="an-lamp" data-lamp="${name}">${S(k.cylinder(x, y, r, z + 0.8, 2.2, P, 20, 0.4), { tone: "hi" })}</g>`,
		L(k.ring(x, y, r - 1.1, z + 3, P, 14), { tone: "lo" }),
	].join("");
}

/**
 * The world disk: an upright cartridge, thin along x, standing on `z`.
 * It is the lit part of every figure: the one thing that is always kept.
 */
export function disk(c, x, y, z, { lit = true, h = 34, w = 8, d = 32, name = "disk" } = {}) {
	const { P, S, L, D, at, slotX } = c;
	const plan = { x: x - w / 2, y: y - d / 2, w, d, r: 1.6 };
	const top = z + h;
	const fx = x + w / 2;
	const out = [
		S(k.slabOf(plan, z, h, P, 4, 0.6), {
			tone: "hi",
			lit,
			inner: L(k.sideSeam(plan, top - 5, P, 4), { tone: lit ? "mid" : "faint" }),
		}),
	];
	// The label window on the broad face, with three printed lines.
	const low = h < 30 ? 6 : 9;
	const high = h < 30 ? 7 : 9;
	const print = [
		L(slotX(fx, y - d / 2 + 4, y + d / 2 - 4, z + low, top - high), { tone: "mid" }),
	];
	const rules = [0.8, 0.55, 0.7].map((share, index) =>
		k.segment(
			[fx, y + d / 2 - 7, top - high - 4 - index * 3.4],
			[fx, y + d / 2 - 7 - (d - 14) * share, top - high - 4 - index * 3.4],
			P
		)
	);
	print.push(L(rules.join(""), { tone: "lo", free: true }));
	out.push(`<g data-print="">${print.join("")}</g>`);
	// Grip ridges on the top edge and two rivets.
	const ridges = (d > 28 ? [-6, -2, 2, 6] : [-3, 0, 3]).map((offset) =>
		k.lineOnTop([x - w / 2 + 1.4, y + offset], [x + w / 2 - 1.4, y + offset], top, P)
	);
	out.push(L(ridges.join(""), { tone: "mid" }));
	out.push(
		D([at([fx, y - d / 2 + 2.4, top - 3]), at([fx, y + d / 2 - 2.4, top - 3])], {
			size: 0.45,
			tone: "hi",
		})
	);
	return `<g data-part="${name}">${out.join("")}</g>`;
}

/**
 * The machine: a chassis on a sled, with cooling fins, a fan and a pilot
 * lamp. Built centred on the origin with its nose toward +x.
 */
export function machine(c, { z = 4, sled = true, fins = true, name = "machine" } = {}) {
	const { P, S, L, D, at, byDepth, slotY, halo } = c;
	const base = { x: -32, y: -22, w: 64, d: 44, r: 3 };
	const body = { x: -28, y: -18, w: 56, d: 36, r: 4 };
	const z0 = z + 3;
	const top = z0 + 24;
	const out = [];
	if (sled) {
		out.push(halo(k.insetPlan(base, 3), z));
		out.push(S(k.slabOf(base, z, 3, P, 5, 0.5), { tone: "mid" }));
		for (const [x, y] of byDepth(k.corners(base, 6))) {
			out.push(
				S(k.slabOf({ x: x - 5, y: y - 4.5, w: 10, d: 9, r: 1.5 }, z - 1, 6, P, 3, 0.4), {
					tone: "mid",
				})
			);
			out.push(D([at([x, y, z + 5])], { size: 0.45 }));
		}
	}
	out.push(
		S(k.slabOf(body, z0, top - z0, P, 6, 0.9), {
			tone: "hi",
			crease: "lo",
			inner:
				L(k.sideSeam(body, z0 + 4, P, 6), { tone: "faint" }) +
				L(k.sideSeam(body, top - 3, P, 6), { tone: "faint" }),
		})
	);
	// Vent slots on the long face and a service door on the nose.
	const vents = [-20, -14, -8, -2, 4].map((x) =>
		slotY(x, x + 2.6, body.y + body.d, z0 + 8, top - 7)
	);
	out.push(L(vents.join(""), { tone: "lo" }));
	out.push(
		D(
			[
				at([14, body.y + body.d, top - 8]),
				at([20, body.y + body.d, top - 8]),
				at([14, body.y + body.d, z0 + 9]),
				at([20, body.y + body.d, z0 + 9]),
			],
			{ size: 0.4 }
		)
	);
	// Connector nose on the +x face.
	out.push(
		S(k.slabOf({ x: 28, y: -9, w: 5, d: 18, r: 1.2 }, z0 + 4, 9, P, 3, 0.4), {
			tone: "mid",
		})
	);
	out.push(
		D(
			[-5, 0, 5].map((y) => at([33, y, z0 + 8.5])),
			{ size: 0.45, tone: "hi" }
		)
	);
	// Top: heat-sink fins at the back, a fan at the front, a lamp.
	out.push(L(k.planOutline(k.insetPlan(body, 3), top, P, 6), { tone: "faint" }));
	for (const x of fins ? [-23, -18, -13, -8, -3] : []) {
		out.push(
			S(k.slabOf({ x, y: -13, w: 2.2, d: 20, r: 0.6 }, top, 4.2, P, 2), {
				tone: "mid",
				crease: "none",
			})
		);
	}
	out.push(S(k.cylinder(13, -2, 10.5, top, 1.8, P, 44, 0.5), { tone: "mid" }));
	out.push(L(k.ring(13, -2, 8.6, top + 1.8, P, 40), { tone: "lo" }));
	out.push(
		`<path class="iso-line" data-tone="mid" data-part="fan" d="${fanAt(P, [13, -2, top + 1.8], 0)}"/>`
	);
	out.push(L(k.ring(13, -2, 2, top + 1.8, P, 14), { tone: "hi" }));
	out.push(D([at([13, -2, top + 1.8])], { size: 0.5, tone: "hi" }));
	out.push(lamp(c, fins ? -20 : 22, 12.5, top, "machine", { r: 2.2 }));
	return {
		svg: out.join(""),
		name,
		fan: [13, -2, top + 1.8],
		top,
		nose: 33,
		tail: -32,
	};
}

/** Five fan blades as one path, turned by `angle` (radians). */
export function fanAt(P, [cx, cy, z], angle, r0 = 2.6, r1 = 8) {
	let d = "";
	for (let blade = 0; blade < 5; blade++) {
		const a = angle + (blade / 5) * Math.PI * 2;
		const b = a + 0.5;
		d += k.onTop(
			[
				[cx + Math.cos(a) * r0, cy + Math.sin(a) * r0],
				[cx + Math.cos(b) * r1, cy + Math.sin(b) * r1],
			],
			z,
			P
		);
	}
	return d;
}

/** A player: a small pawn. Built on the origin, standing on z. */
export function pawn(c, x, y, z, s = 1.3) {
	const { P, S, L } = c;
	return [
		S(k.cylinder(x, y, 3.6 * s, z, 1.2 * s, P, 24), { tone: "hi", crease: "none" }),
		S(k.cylinder(x, y, 2.1 * s, z + 1.2 * s, 6.4 * s, P, 18), { tone: "hi", crease: "none" }),
		L(k.sideArc(x, y, 2.1 * s, z + 6.4 * s, P, 12), { tone: "lo" }),
		S(k.cylinder(x, y, 3.1 * s, z + 7.6 * s, 3.6 * s, P, 24, 0.5), { tone: "hi" }),
	].join("");
}
