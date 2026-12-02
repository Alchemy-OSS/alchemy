import { SFTP_AUTH_FAILURES_PER_MINUTE } from "@alchemy/shared/sftp";

const FAILURE_WINDOW_MS = 60_000;
const MAX_TRACKED_FAILURES = 10_000;
const IPV4_MAPPED = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i;
const EMBEDDED_IPV4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/;
const IPV6_GROUPS = 8;
const IPV6_PREFIX_GROUPS = 4;

/** Failed logins per key (username + ip, or ip alone) within the last minute. */
export class FailureLimiter {
	private readonly failures = new Map<string, number[]>();
	private readonly limit: number;

	constructor(limit = SFTP_AUTH_FAILURES_PER_MINUTE) {
		this.limit = limit;
	}

	private recent(key: string, now: number): number[] {
		const kept = (this.failures.get(key) ?? []).filter(
			(at) => now - at < FAILURE_WINDOW_MS
		);
		if (kept.length === 0) {
			this.failures.delete(key);
		} else {
			this.failures.set(key, kept);
		}
		return kept;
	}

	blocked(key: string, now = Date.now()): boolean {
		return this.recent(key, now).length >= this.limit;
	}

	fail(key: string, now = Date.now()): void {
		if (this.failures.size >= MAX_TRACKED_FAILURES) {
			for (const tracked of [...this.failures.keys()]) {
				this.recent(tracked, now);
			}
			if (this.failures.size >= MAX_TRACKED_FAILURES) {
				const oldest = this.failures.keys().next().value;
				if (oldest !== undefined) {
					this.failures.delete(oldest);
				}
			}
		}
		this.failures.set(key, [...this.recent(key, now), now]);
	}
}

/** Client address without the IPv4-mapped IPv6 prefix. */
export function normalizeIp(ip: string): string {
	return IPV4_MAPPED.exec(ip)?.[1] ?? ip;
}

function ipv6Groups(ip: string): string[] | null {
	const halves = ip.split("::");
	if (halves.length > 2) {
		return null;
	}
	const parse = (part: string): string[] => {
		if (part === "") {
			return [];
		}
		const groups = part.split(":");
		const last = groups.at(-1) ?? "";
		const v4 = EMBEDDED_IPV4.exec(last);
		if (v4) {
			const [a, b, c, d] = v4.slice(1).map(Number);
			groups.splice(
				-1,
				1,
				((a ?? 0) * 256 + (b ?? 0)).toString(16),
				((c ?? 0) * 256 + (d ?? 0)).toString(16)
			);
		}
		return groups;
	};
	const head = parse(halves[0] ?? "");
	const tail = halves.length === 2 ? parse(halves[1] ?? "") : [];
	const missing = IPV6_GROUPS - head.length - tail.length;
	if (missing < 0 || (halves.length === 1 && missing !== 0)) {
		return null;
	}
	return [...head, ...new Array<string>(missing).fill("0"), ...tail];
}

/**
 * Rate-limit key of a client address: IPv4 as is, IPv6 by its /64 prefix
 * (one subscriber usually holds a whole /64).
 */
export function ipRateKey(ip: string): string {
	const address = normalizeIp(ip).split("%")[0] ?? "";
	if (!address.includes(":")) {
		return address;
	}
	const groups = ipv6Groups(address.toLowerCase());
	if (!groups) {
		return address.toLowerCase();
	}
	const prefix = groups
		.slice(0, IPV6_PREFIX_GROUPS)
		.map((group) => Number.parseInt(group || "0", 16).toString(16));
	return `${prefix.join(":")}::/64`;
}
