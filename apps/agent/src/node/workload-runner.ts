import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type {
	NodeAgentStatus,
	NodeAgentWorkload,
	NodeLimits,
	NodeWorkloadState,
} from "@alchemy/shared/nodes";
import { NODE_STATUS_INTERVAL_MS } from "@alchemy/shared/nodes";

import { createLogger, registerSecret } from "../log";
import {
	httpsKey,
	httpsRun,
	type TlsProbe,
	tlsProbe as tlsHandshake,
} from "./https-front";
import type { NodeHost } from "./node-host";
import { CpuWindow, type EgressMeter } from "./usage";
import {
	type ContainerRun,
	sidecarRuns,
	WORKLOAD_CONTAINER,
	workloadRun,
} from "./workload-args";

const log = createLogger("node:workload");

const BYTES_PER_GB = 1e9;
export const HEALTH_INTERVAL_MS = 10_000;
export const USAGE_INTERVAL_MS = 60_000;
/** A failed pull or start is tried again this long after. */
export const RETRY_MS = 120_000;
const PROBE_TIMEOUT_MS = 5000;

/** Probes the workload's health URL; true for an HTTP answer below 400. */
export type Probe = (url: string) => Promise<boolean>;

const httpProbe: Probe = async (url) => {
	try {
		const response = await fetch(url, {
			redirect: "manual",
			signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
		});
		await response.body?.cancel();
		return response.status < 400;
	} catch {
		return false;
	}
};

/** `text` with each secret replaced (an error that leaves the node). */
export function scrub(text: string, secrets: readonly string[]): string {
	let out = text;
	for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
		if (secret.length >= 4) {
			out = out.split(secret).join("[redacted]");
		}
	}
	return out;
}

const secretsOf = (workload: NodeAgentWorkload): string[] => [
	...Object.values(workload.env),
	...workload.sidecars.flatMap((sidecar) => Object.values(sidecar.env)),
];

export interface WorkloadRunnerOptions {
	host: NodeHost;
	meter: EgressMeter;
	/** Called with every report (on change and every NODE_STATUS_INTERVAL_MS). */
	onStatus: (status: NodeAgentStatus) => void;
	probe?: Probe;
	/** Where the caps of the last workload are kept (no env), to apply them at boot. */
	stateFile: string;
	/** Says whether the node's HTTPS name answers (./https-front.ts; tests answer). */
	tlsProbe?: TlsProbe;
}

/**
 * Runs a Ryu node's workload: applies its caps, pulls its images by
 * digest, (re)creates its containers when their config changed (the data
 * volume stays), probes its health and meters its usage, and reports. With
 * an HTTPS front (./https-front.ts) it runs that container too and reports
 * when the node's name first answers. One reconcile at a time; a failed
 * one is tried again after {@link RETRY_MS}.
 * Stopping the agent leaves the containers running (Docker restarts them;
 * the next agent takes over).
 */
export class WorkloadRunner {
	private readonly options: WorkloadRunnerOptions;
	private readonly probe: Probe;
	private readonly tlsProbe: TlsProbe;
	private readonly cpu = new CpuWindow();
	private desired: NodeAgentWorkload | null = null;
	private state: NodeWorkloadState = "pending";
	private healthyAt: number | null = null;
	private httpsReadyAt: number | null = null;
	private restarts = 0;
	private failure: NodeAgentStatus["failure"] = null;
	private usage = { cpuSecondsLast24h: 0, egressBytesThisMonth: 0 };
	private limitHit: NodeAgentStatus["limitHit"] = null;
	private reconciling: Promise<void> = Promise.resolve();
	private timers: ReturnType<typeof setInterval>[] = [];
	private retry: ReturnType<typeof setTimeout> | null = null;

	constructor(options: WorkloadRunnerOptions) {
		this.options = options;
		this.probe = options.probe ?? httpProbe;
		this.tlsProbe = options.tlsProbe ?? tlsHandshake;
	}

	/** The report of now. */
	status(): NodeAgentStatus {
		return {
			failure: this.failure,
			generation: this.desired?.generation ?? 0,
			healthyAt: this.healthyAt,
			httpsReadyAt: this.httpsReadyAt,
			limitHit: this.limitHit,
			restarts: this.restarts,
			state: this.state,
			type: "node.status",
			usage: { ...this.usage },
		};
	}

	private report(): void {
		if (this.desired) {
			this.options.onStatus(this.status());
		}
	}

	private setState(state: NodeWorkloadState): void {
		if (state !== this.state) {
			this.state = state;
			this.report();
		}
	}

	/** Apply the caps of the last workload (before the control plane is reached) and start the loops. */
	async start(): Promise<void> {
		const limits = await this.savedLimits();
		if (limits) {
			await this.applyCaps(limits).catch((error) =>
				log.error("caps of the last workload not applied", error)
			);
		}
		this.timers = [
			setInterval(
				() => this.checkHealth().catch(() => undefined),
				HEALTH_INTERVAL_MS
			),
			setInterval(() => this.meter().catch(() => undefined), USAGE_INTERVAL_MS),
			setInterval(() => this.report(), NODE_STATUS_INTERVAL_MS),
		];
		await this.meter().catch(() => undefined);
	}

	stop(): void {
		for (const timer of this.timers) {
			clearInterval(timer);
		}
		this.timers = [];
		if (this.retry) {
			clearTimeout(this.retry);
			this.retry = null;
		}
	}

	/** Run this workload (null: none, its containers are removed). Resolves when applied. */
	apply(workload: NodeAgentWorkload | null): Promise<void> {
		if (workload) {
			for (const secret of secretsOf(workload)) {
				registerSecret(secret);
			}
			if (workload.https?.keyPem) {
				registerSecret(workload.https.keyPem);
			}
		}
		if (workload?.generation !== this.desired?.generation) {
			this.healthyAt = null;
			this.failure = null;
		}
		// Another front (a new name, certificate or CA) has to answer anew.
		if (
			httpsKey(workload?.https ?? null) !==
			httpsKey(this.desired?.https ?? null)
		) {
			this.httpsReadyAt = null;
		}
		this.desired = workload;
		this.reconciling = this.reconciling
			.then(() => this.reconcile())
			.catch((error) => log.error("workload reconcile failed", error));
		return this.reconciling;
	}

	private scheduleRetry(): void {
		if (this.retry) {
			clearTimeout(this.retry);
		}
		this.retry = setTimeout(() => {
			this.retry = null;
			this.apply(this.desired).catch(() => undefined);
		}, RETRY_MS);
	}

	private async savedLimits(): Promise<NodeLimits | null> {
		try {
			const saved = JSON.parse(
				await readFile(this.options.stateFile, "utf8")
			) as {
				limits?: NodeLimits;
			};
			return saved.limits ?? null;
		} catch {
			return null;
		}
	}

	private async saveLimits(limits: NodeLimits): Promise<void> {
		const file = this.options.stateFile;
		await mkdir(dirname(file), { mode: 0o700, recursive: true });
		await writeFile(`${file}.tmp`, JSON.stringify({ limits }), { mode: 0o600 });
		await rename(`${file}.tmp`, file);
	}

	private async applyCaps(limits: NodeLimits): Promise<void> {
		const { host, meter } = this.options;
		await host.applySlice(limits);
		await host.applyEgress(limits);
		const total = await meter.total();
		await host.setEgressCut(total >= limits.egressGbPerMonth * BYTES_PER_GB);
	}

	/** Caps, then the network under the egress policy; false (and a retry) when either is missing. */
	private async prepare(workload: NodeAgentWorkload): Promise<boolean> {
		try {
			await this.applyCaps(workload.limits);
			await this.saveLimits(workload.limits);
			if (!(await this.options.host.ensureNetwork())) {
				throw new Error("the egress policy is not on the workload bridge");
			}
			await this.options.host.ensureDataVolume();
			return true;
		} catch (error) {
			// Never run the workload without its caps and egress policy.
			log.error("workload not started: caps or network missing", error);
			this.setState("exited");
			this.scheduleRetry();
			return false;
		}
	}

	/**
	 * Pull the images of the changed containers; on a failure report
	 * `image_pull_failed` (the old containers keep running) and retry later.
	 */
	private async pullAll(
		workload: NodeAgentWorkload,
		changed: readonly ContainerRun[],
		oldRunning: boolean
	): Promise<boolean> {
		this.setState("pulling");
		for (const run of changed) {
			const image = run.command[0] as string;
			const error = await this.options.host.pull(image);
			if (error !== null) {
				this.failure = {
					code: "image_pull_failed",
					message: scrub(
						`Could not pull ${image}: ${error}`,
						secretsOf(workload)
					).slice(0, 500),
				};
				this.setState(oldRunning ? "running" : "exited");
				this.report();
				this.scheduleRetry();
				return false;
			}
		}
		return true;
	}

	private async reconcile(): Promise<void> {
		const { host } = this.options;
		const workload = this.desired;
		if (!workload) {
			for (const name of await host.managed()) {
				await host.remove(name);
			}
			await host.clearHttpsConfig();
			return;
		}
		if (!(await this.prepare(workload))) {
			return;
		}
		const front = httpsRun(workload, host.httpsDirs);
		const runs = [
			workloadRun(workload),
			...sidecarRuns(workload),
			...(front ? [front] : []),
		];
		const current = await host.status(WORKLOAD_CONTAINER);
		const changed: ContainerRun[] = [];
		for (const run of runs) {
			const status =
				run.name === WORKLOAD_CONTAINER ? current : await host.status(run.name);
			if (status?.hash !== run.hash) {
				changed.push(run);
			}
		}
		if (changed.length > 0) {
			if (!(await this.pullAll(workload, changed, current?.running === true))) {
				return;
			}
			for (const run of changed) {
				await host.start(run);
			}
			// Pulled and started: the health check decides from here.
			this.state = "pending";
		}
		const wanted = new Set(runs.map((run) => run.name));
		for (const name of await host.managed()) {
			if (!wanted.has(name)) {
				await host.remove(name);
			}
		}
		if (!front) {
			// No front (any more): its certificate key does not stay on the disk.
			await host.clearHttpsConfig();
		}
		this.failure = null;
		await this.checkHealth();
		this.report();
	}

	/** The health of the workload, then of its HTTPS front. */
	async checkHealth(): Promise<void> {
		await this.checkWorkload();
		await this.checkHttps();
	}

	/**
	 * Probe the node's HTTPS name until it answers once: `httpsReadyAt` is
	 * the first handshake with a certificate for the name since this front
	 * was handed over.
	 */
	private async checkHttps(): Promise<void> {
		const https = this.desired?.https;
		if (!https || this.httpsReadyAt !== null || this.state === "pulling") {
			return;
		}
		if (await this.tlsProbe(https)) {
			// The front may have been replaced while the probe ran.
			if (this.desired?.https && httpsKey(this.desired.https) === httpsKey(https)) {
				this.httpsReadyAt = Date.now();
				log.info("the node's HTTPS name answers", { host: https.host });
				this.report();
			}
		}
	}

	/**
	 * Probe the main container: running and healthy, unhealthy, or exited.
	 * `healthyAt` is the first passing probe of the current generation.
	 */
	private async checkWorkload(): Promise<void> {
		const workload = this.desired;
		if (!workload || this.state === "pulling") {
			return;
		}
		const status = await this.options.host.status(WORKLOAD_CONTAINER);
		this.restarts = status?.restarts ?? 0;
		if (!(status?.running && status.ip)) {
			this.setState("exited");
			return;
		}
		const healthy = await this.probe(
			`http://${status.ip}:${workload.port}${workload.healthPath}`
		);
		// Only the container of this generation makes it healthy (an old one
		// keeps running while a new image cannot be pulled).
		const current = status.hash === workloadRun(workload).hash;
		if (healthy && current && this.healthyAt === null) {
			this.healthyAt = Date.now();
			this.state = "running";
			this.report();
			return;
		}
		this.setState(healthy ? "running" : "unhealthy");
	}

	/** Sample the egress counter and the CPU time; cut egress at the monthly cap. */
	async meter(): Promise<void> {
		const { host, meter } = this.options;
		const counter = await host.egressCounterBytes();
		const total =
			counter === null ? await meter.total() : await meter.sample(counter);
		const usec = await host.cpuUsageUsec();
		this.usage = {
			cpuSecondsLast24h:
				usec === null ? this.usage.cpuSecondsLast24h : this.cpu.sample(usec),
			egressBytesThisMonth: total,
		};
		const limits = this.desired?.limits ?? (await this.savedLimits());
		if (!limits) {
			return;
		}
		const over = total >= limits.egressGbPerMonth * BYTES_PER_GB;
		await host.setEgressCut(over);
		const hit = over ? "egress" : null;
		if (hit !== this.limitHit) {
			this.limitHit = hit;
			this.report();
		}
	}
}
