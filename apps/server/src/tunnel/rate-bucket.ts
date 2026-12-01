/** Token bucket burst: 2 seconds worth of the per-second rates. */
const RATE_BURST_SECONDS = 2;

/** Per-connection token bucket (v3 H10). */
export class RateBucket {
	private tokens: number;
	private updatedAt: number;
	private readonly capacity: number;
	private readonly refillPerMs: number;

	constructor(
		perSecond: number,
		now = Date.now(),
		burstSeconds = RATE_BURST_SECONDS
	) {
		this.capacity = perSecond * burstSeconds;
		this.refillPerMs = perSecond / 1000;
		this.tokens = this.capacity;
		this.updatedAt = now;
	}

	private refill(now: number): void {
		const elapsed = Math.max(0, now - this.updatedAt);
		this.tokens = Math.min(
			this.capacity,
			this.tokens + elapsed * this.refillPerMs
		);
		this.updatedAt = now;
	}

	/** Take `cost` tokens; false (nothing taken) when not enough are left. */
	take(cost: number, now = Date.now()): boolean {
		this.refill(now);
		if (this.tokens < cost) {
			return false;
		}
		this.tokens -= cost;
		return true;
	}

	/** Take up to `cost` tokens without ever refusing (exempt frames). */
	drain(cost: number, now = Date.now()): void {
		this.refill(now);
		this.tokens = Math.max(0, this.tokens - cost);
	}
}
