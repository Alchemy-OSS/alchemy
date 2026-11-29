/**
 * Runtime shared by the live figures: the camera of the drawing, easing, and
 * the loop that only runs while a figure is on screen.
 *
 * Plain DOM code with no React in it, so the same file drives the site and
 * the standalone preview pages written by `apps/web/anatomy/build.mjs`.
 */

export interface Projection {
	azimuth: number;
	elevation: number;
	origin: [number, number];
	scale: number;
}

export type Point = [number, number, number];

/** A figure's motion: advance the model, then write it to the drawing. */
export interface Live {
	draw: () => void;
	/** Puts the model back in the pose the drawing was built in. */
	reset: () => void;
	step: (dt: number, hovered: boolean) => void;
}

const RADIANS = Math.PI / 180;
const UNIT = Math.sqrt(1.6);
const FRAME = 1 / 60;
const LONGEST_FRAME = 1 / 30;
const MILLISECONDS = 1000;

/** World point to drawing point, the same camera the build script used. */
export function iso(
	[x, y, z]: Point,
	projection: Projection
): [number, number] {
	const a = projection.azimuth * RADIANS;
	const e = projection.elevation * RADIANS;
	const k = projection.scale * UNIT;
	return [
		projection.origin[0] + (x * Math.sin(a) - y * Math.cos(a)) * k,
		projection.origin[1] +
			((x * Math.cos(a) + y * Math.sin(a)) * Math.sin(e) - z * Math.cos(e)) * k,
	];
}

const fine = (value: number) => Math.round(value * 100) / 100;

/** A transform that moves a group by a world offset. */
export function moveBy(projection: Projection, by: Point): string {
	const origin = iso([0, 0, 0], projection);
	const moved = iso(by, projection);
	return `translate(${fine(moved[0] - origin[0])} ${fine(moved[1] - origin[1])})`;
}

/** A straight line between two world points, as path data. */
export function lineBetween(
	projection: Projection,
	from: Point,
	to: Point
): string {
	const a = iso(from, projection);
	const b = iso(to, projection);
	return `M${fine(a[0])} ${fine(a[1])}L${fine(b[0])} ${fine(b[1])}`;
}

/** Exponential ease toward a target: the calm default for everything. */
export function follow(
	current: number,
	target: number,
	dt: number,
	seconds: number
): number {
	const next = current + (target - current) * (1 - Math.exp(-dt / seconds));
	return Math.abs(target - next) < 0.0005 ? target : next;
}

export interface Spring {
	at: number;
	rate: number;
}

/** A critically damped spring: soft start, soft stop, no overshoot. */
export function settle(
	spring: Spring,
	target: number,
	dt: number,
	stiffness: number
): void {
	const damping = 2 * Math.sqrt(stiffness);
	const steps = 4;
	for (let index = 0; index < steps; index += 1) {
		spring.rate +=
			((target - spring.at) * stiffness - spring.rate * damping) * (dt / steps);
		spring.at += spring.rate * (dt / steps);
	}
	if (Math.abs(target - spring.at) < 0.01 && Math.abs(spring.rate) < 0.01) {
		spring.at = target;
		spring.rate = 0;
	}
}

export const clamp = (value: number, low: number, high: number) =>
	Math.min(high, Math.max(low, value));

/** Finds one named part of the drawing. */
export function part(svg: SVGSVGElement, selector: string): SVGElement {
	const found = svg.querySelector<SVGElement>(selector);
	if (!found) {
		throw new Error(`Anatomy figure is missing ${selector}`);
	}
	return found;
}

export function parts(svg: SVGSVGElement, selector: string): SVGElement[] {
	return [...svg.querySelectorAll<SVGElement>(selector)];
}

/** Switches a lamp of the drawing on or off. */
export function light(lamp: SVGElement, on: boolean): void {
	if (on !== lamp.hasAttribute("data-on")) {
		lamp.toggleAttribute("data-on", on);
	}
}

/** The event the preview pages and the screenshot checks use to pick a moment. */
export const SEEK_EVENT = "anatomy:seek";

/**
 * Runs a figure while it is on screen. It stays still for people who ask for
 * less motion, and it stops as soon as it scrolls away. Returns the cleanup.
 */
export function run(stage: HTMLElement, live: Live): () => void {
	const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
	let frame = 0;
	let last = 0;
	let visible = false;
	let hovered = false;
	let held = false;

	const tick = (now: number) => {
		const dt = last
			? Math.min((now - last) / MILLISECONDS, LONGEST_FRAME)
			: FRAME;
		last = now;
		live.step(dt, hovered);
		live.draw();
		frame = visible && !calm.matches && !held ? requestAnimationFrame(tick) : 0;
	};
	const start = () => {
		if (!frame && visible && !calm.matches && !held) {
			last = 0;
			frame = requestAnimationFrame(tick);
		}
	};
	const stop = () => {
		cancelAnimationFrame(frame);
		frame = 0;
	};

	const observer = new IntersectionObserver(
		(entries) => {
			visible = entries.at(-1)?.isIntersecting ?? false;
			if (visible) {
				start();
			} else {
				stop();
			}
		},
		{ rootMargin: "80px 0px" }
	);
	observer.observe(stage);

	const enter = () => {
		hovered = true;
	};
	const leave = () => {
		hovered = false;
	};
	const seek = (event: Event) => {
		const { detail } = event as CustomEvent<{
			hovered?: boolean;
			seconds: number;
		}>;
		held = true;
		stop();
		live.reset();
		for (let elapsed = 0; elapsed < detail.seconds; elapsed += FRAME) {
			live.step(FRAME, detail.hovered ?? false);
		}
		live.draw();
	};
	const calmed = () => {
		if (calm.matches) {
			stop();
			live.reset();
			live.draw();
		} else {
			start();
		}
	};

	stage.addEventListener("pointerenter", enter);
	stage.addEventListener("pointerleave", leave);
	stage.addEventListener(SEEK_EVENT, seek);
	calm.addEventListener("change", calmed);
	live.reset();
	live.draw();

	return () => {
		stop();
		observer.disconnect();
		stage.removeEventListener("pointerenter", enter);
		stage.removeEventListener("pointerleave", leave);
		stage.removeEventListener(SEEK_EVENT, seek);
		calm.removeEventListener("change", calmed);
	};
}
