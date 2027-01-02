import type { CDPSession, Locator, Page } from "@playwright/test";

export interface Point {
	x: number;
	y: number;
}

/** About one frame, the pace at which a touch screen reports a finger. */
const FRAME_MS = 16;
const STEPS = 14;
/** A flick is over in a moment, on a slow test machine too. */
const FLICK_STEPS = 5;
/** Longer than a tap, as long as the phone waits before a hold counts. */
const HOLD_MS = 700;
/** A finger that stops this long before it lifts does not flick. */
const REST_MS = 200;

function pause(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** One finger on the page's touch screen, as real touch input. */
export class Finger {
	private readonly cdp: CDPSession;

	private constructor(cdp: CDPSession) {
		this.cdp = cdp;
	}

	static async on(page: Page): Promise<Finger> {
		return new Finger(await page.context().newCDPSession(page));
	}

	private async send(
		type: "touchEnd" | "touchMove" | "touchStart",
		at?: Point
	): Promise<void> {
		await this.cdp.send("Input.dispatchTouchEvent", {
			touchPoints: at ? [at] : [],
			type,
		});
	}

	/** Puts the finger down and moves it over. It stays on the screen. */
	async pull(from: Point, to: Point, steps = STEPS): Promise<void> {
		await this.send("touchStart", from);
		for (let step = 1; step <= steps; step += 1) {
			await pause(FRAME_MS);
			await this.send("touchMove", {
				x: from.x + ((to.x - from.x) * step) / steps,
				y: from.y + ((to.y - from.y) * step) / steps,
			});
		}
	}

	/** Lifts the finger. */
	async lift(): Promise<void> {
		await this.send("touchEnd");
	}

	/** Puts the finger down, moves it over and lifts it after a short rest. */
	async drag(from: Point, to: Point, { flick = false } = {}): Promise<void> {
		await this.pull(from, to, flick ? FLICK_STEPS : STEPS);
		if (!flick) {
			await pause(REST_MS);
		}
		await this.lift();
	}

	async hold(at: Point): Promise<void> {
		await this.send("touchStart", at);
		await pause(HOLD_MS);
		await this.send("touchEnd");
	}
}

/** The middle of an element, or a point `down` pixels below its top edge. */
export async function pointOn(target: Locator, down?: number): Promise<Point> {
	const box = await target.boundingBox();
	if (!box) {
		throw new Error("The element is not on the screen");
	}
	return {
		x: box.x + box.width / 2,
		y: box.y + (down ?? box.height / 2),
	};
}
