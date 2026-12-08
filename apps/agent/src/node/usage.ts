import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * Usage of a Ryu node's workload: the egress bytes of the current month
 * (UTC), kept on disk so a restart or a reboot neither forgets nor
 * double counts them, and the CPU seconds of the last 24 hours (in
 * memory: after an agent restart the window starts again).
 */

const DAY_MS = 24 * 60 * 60_000;
const BOOT_ID_PATH = "/proc/sys/kernel/random/boot_id";

/** `2026-12`: the month a sample counts toward (UTC). */
export const monthKey = (now: Date): string => now.toISOString().slice(0, 7);

interface EgressState {
	/** Boot the counter value is from (a new boot restarts the counter at 0). */
	bootId: string | null;
	/** Counter value at the last sample. */
	lastCounter: number;
	month: string;
	total: number;
}

export interface EgressMeterOptions {
	/** Reads the host's boot id (tests fake reboots). */
	bootId?: () => Promise<string | null>;
	file: string;
}

/** The workload's egress bytes this month, from the iptables counter. */
export class EgressMeter {
	private readonly options: EgressMeterOptions;
	private state: EgressState | null = null;

	constructor(options: EgressMeterOptions) {
		this.options = options;
	}

	private bootId(): Promise<string | null> {
		return (
			this.options.bootId?.() ??
			readFile(BOOT_ID_PATH, "utf8").then(
				(text) => text.trim(),
				() => null
			)
		);
	}

	private async load(): Promise<EgressState | null> {
		if (this.state) {
			return this.state;
		}
		try {
			const raw = JSON.parse(
				await readFile(this.options.file, "utf8")
			) as EgressState;
			if (
				typeof raw.month === "string" &&
				Number.isFinite(raw.total) &&
				Number.isFinite(raw.lastCounter)
			) {
				this.state = raw;
			}
		} catch {
			// No state yet.
		}
		return this.state;
	}

	/** Bytes this month so far (0 before the first sample of the month). */
	async total(now = new Date()): Promise<number> {
		const state = await this.load();
		return state && state.month === monthKey(now) ? state.total : 0;
	}

	/**
	 * Add what the counter saw since the last sample and answer the month's
	 * total. A counter lower than before, or from another boot, was reset:
	 * all of it is new.
	 */
	async sample(counter: number, now = new Date()): Promise<number> {
		const previous = await this.load();
		const bootId = await this.bootId();
		const sameBoot =
			previous !== null &&
			previous.bootId === bootId &&
			counter >= previous.lastCounter;
		const delta = sameBoot ? counter - previous.lastCounter : counter;
		const month = monthKey(now);
		const total =
			(previous && previous.month === month ? previous.total : 0) + delta;
		this.state = { bootId, lastCounter: counter, month, total };
		await mkdir(dirname(this.options.file), { mode: 0o700, recursive: true });
		const temp = `${this.options.file}.tmp`;
		await writeFile(temp, JSON.stringify(this.state), { mode: 0o600 });
		await rename(temp, this.options.file);
		return total;
	}
}

/** CPU seconds of the workload over the last 24 hours, from `cpu.stat` samples. */
export class CpuWindow {
	private readonly samples: { at: number; usec: number }[] = [];

	/** Add a sample (cumulative microseconds) and answer the seconds of the window. */
	sample(usec: number, now = Date.now()): number {
		this.samples.push({ at: now, usec });
		const cutoff = now - DAY_MS;
		while ((this.samples[1]?.at ?? now) <= cutoff) {
			this.samples.shift();
		}
		let total = 0;
		for (let index = 1; index < this.samples.length; index += 1) {
			const before = this.samples[index - 1]?.usec ?? 0;
			const after = this.samples[index]?.usec ?? 0;
			// A lower value is a reset (reboot): all of it is new.
			total += after >= before ? after - before : after;
		}
		return Math.round(total / 1000) / 1000;
	}
}
