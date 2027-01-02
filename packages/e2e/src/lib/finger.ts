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

const along = (from: Point, to: Point, share: number): Point => ({
	x: from.x + (to.x - from.x) * share,
	y: from.y + (to.y - from.y) * share,
});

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
	async pull(from: Point, to: Point): Promise<void> {
		await this.send("touchStart", from);
		for (let step = 1; step <= STEPS; step += 1) {
			await pause(FRAME_MS);
			await this.send("touchMove", along(from, to, step / STEPS));
		}
	}

	/** Lifts the finger. */
	async lift(): Promise<void> {
		await this.send("touchEnd");
	}

	/** Puts the finger down, moves it over and lifts it after a short rest. */
	async drag(from: Point, to: Point, { flick = false } = {}): Promise<void> {
		if (flick) {
			await this.flick(from, to);
			return;
		}
		await this.pull(from, to);
		await pause(REST_MS);
		await this.lift();
	}

	/** A finger does not wait until a slow page has answered each move. */
	private async flick(from: Point, to: Point): Promise<void> {
		const sent = [this.send("touchStart", from)];
		for (let step = 1; step <= FLICK_STEPS; step += 1) {
			await pause(FRAME_MS);
			sent.push(this.send("touchMove", along(from, to, step / FLICK_STEPS)));
		}
		sent.push(this.send("touchEnd"));
		await Promise.all(sent);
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
