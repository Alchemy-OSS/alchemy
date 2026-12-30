import { closeDb } from "@alchemy/db";
import { HOST_KEY_MISMATCH_CODE } from "@alchemy/shared/fleet";
import { getPlan } from "@alchemy/shared/plans";
import { initLogger } from "evlog";
import { websocket } from "hono/bun";

import { createApp } from "./app";
import { AccountAddonMeter } from "./billing/account-addon-meter";
import { MongoAccountAddonStore } from "./billing/account-addon-store";
import { stopUnpaidServers } from "./billing/unpaid-plan";
import { UsageMeter } from "./billing/usage";
import { loadConfig } from "./config";
import { createAppRuntime, disposeAppRuntime } from "./effect/runtime";
import { ENV } from "./env.server";
import { BUILD_SHA } from "./lib/build-info";
import { createLogDrains, setActiveLogDrains } from "./lib/log-drains";
import { createLogger, errorMessage } from "./lib/logger";
import { standbyFetch } from "./lib/standby";
import { migratePulledLinkActivity } from "./migrations/pulled-link-activity";
import { migrateRconPasswords } from "./migrations/rcon-passwords";
import { migrateJobLogs } from "./migrations/redact-job-logs";
import { migrateTrialAllowance } from "./migrations/trial-allowance";
import { AdminRoutedDriver } from "./provisioner/drivers/admin-router";
import { AlchemyDriver } from "./provisioner/drivers/alchemy";
import { AzureDriver } from "./provisioner/drivers/azure";
import { LocalDriver } from "./provisioner/drivers/local";
import { NoneDriver } from "./provisioner/drivers/none";
import { OvhDriver } from "./provisioner/drivers/ovh";
import { ovhGameDnsFor } from "./provisioner/drivers/ovh-game-dns";
import type { ProvisionDriver } from "./provisioner/drivers/types";
import { ProvisionerWorker } from "./provisioner/worker";
import { MAX_UPLOAD_BYTES } from "./routes/files";
import { readiness } from "./routes/health";
import { createServices } from "./services";
import { adminDriversFor } from "./services/admin-server-wiring";
import { GameFirewallResolver } from "./services/game-firewalls";
import { startMachineChecks } from "./services/machine-gone";
import { MaintenanceLoop } from "./services/maintenance";
import { refreshOpenLocations } from "./services/open-locations";
import { withPaidHosts } from "./services/paid-host-wiring";
import { PlatformWatchdog, sendOpsEvent } from "./services/platform-watchdog";
import { releaseDeletedServerNames } from "./services/server-delete";
import { SleepBackupService } from "./services/sleep-backup";
import { startSteamUpdateWatch } from "./services/steam-update-watch";
import { startValueEvictionChecks } from "./services/value-evictions";
import { MAX_IPS_PER_WAKER, resolveWakerServerId } from "./services/wakers";
import type { RuntimeState } from "./types";

const log = createLogger("boot");

interface Runtime {
	stop: () => Promise<void>;
}

/** Previous instance under `bun --hot` (module re-executed in the same process). */
const RUNTIME_KEY = Symbol.for("alchemy.server.runtime");
const globalRef = globalThis as unknown as Record<symbol, Runtime | undefined>;
await globalRef[RUNTIME_KEY]?.stop().catch(() => undefined);

const config = loadConfig(ENV);
// v6 OBS-1: wide events also go to the LOG_DRAIN drains (validated by loadConfig).
const logDrains = createLogDrains(config.logDrains, process.env);
setActiveLogDrains(logDrains);
initLogger({
	// Every event names the build it came from (error reports quote it).
	env: { commitHash: BUILD_SHA, service: "alchemy-server" },
	...(logDrains.drain ? { drain: logDrains.drain } : {}),
});
if (logDrains.kinds.length > 0) {
	log.info("log drains enabled", { drains: logDrains.kinds });
}
const deps = await createServices(config);
const runtimeState: RuntimeState = {
	draining: false,
	loops: {},
	startedAt: new Date(),
};
deps.runtime = runtimeState;
// Routes written as Effects run on one ManagedRuntime over these services.
createAppRuntime(deps);
const app = createApp(deps);

/** Bun's per-message cap; agent frames are bounded further by the hub (v3 H10). */
const WEBSOCKET_MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;

const gameFirewalls = GameFirewallResolver.forToken(
	config.gameFirewallIds,
	config.provisionerDriver === "alchemy" ? config.hcloudToken : null
);
/**
 * v5 H5: the least-loaded live waker of the server's zone; when every one
 * is full the hibernate goes ahead without wake-on-connect and operators
 * get an email (at most hourly per zone).
 */
const wakerFor = (location: string, serverId?: string) =>
	resolveWakerServerId(config, location, new Date(), {
		onFull: (info) => {
			deps.capacity
				.emailOperators(
					`Wakers full in ${info.zone}`,
					`Every waker of ${info.zone} routes ${MAX_IPS_PER_WAKER} Floating IPs (${info.wakers.map((waker) => `${waker.serverId}: ${waker.assigned}`).join(", ")}). Servers hibernating in ${info.location} have no wake-on-connect until a waker frees up. Add a waker: PLATFORM_WAKER_LOCATIONS=${info.zone}:<n> on the CustomerBase stack.`
				)
				.catch(() => undefined);
		},
		serverId: serverId ?? null,
	});
/** The provisioner's driver (PROVISIONER_DRIVER). */
function selectDriver(): ProvisionDriver {
	if (config.provisionerDriver === "alchemy") {
		return new AlchemyDriver({
			controlPlaneUrl: config.publicApiUrl,
			dnsZone: config.dnsZone,
			hcloudToken: config.hcloudToken ?? "",
			hostKeys: config.infraHostKeys,
			repoRoot: config.repoRoot,
			resolveGameFirewallId: (gameId) => gameFirewalls.idFor(gameId),
			resolveWakerServerId: wakerFor,
			sshKeys: config.sshKeys,
			stableIp: config.stableIp,
		});
	}
	if (config.provisionerDriver === "azure" && config.azure && deps.azureVms) {
		return new AzureDriver({
			agentBuildId: () => config.agentBuildId,
			azure: config.azure,
			controlPlaneUrl: config.publicApiUrl,
			sshKeys: config.sshKeys,
			startsPaused: config.startsPaused,
			value: deps.valueCapacity,
			vms: deps.azureVms,
		});
	}
	if (config.provisionerDriver === "ovh" && config.ovh && deps.ovhNodes) {
		return new OvhDriver({
			cloud: deps.ovhNodes,
			controlPlaneUrl: config.publicApiUrl,
			dns: ovhGameDnsFor(config),
			ovh: config.ovh,
			sshKeys: config.sshKeys,
			startsPaused: config.startsPaused,
		});
	}
	if (config.provisionerDriver === "none") {
		return new NoneDriver({ dataRoot: config.localDataRoot });
	}
	return new LocalDriver({
		agentBuildId: () => config.agentBuildId,
		controlPlaneUrl: config.publicApiUrl,
		dataRoot: config.localDataRoot,
		e2ePidFile: config.e2e.testRoutes,
		repoRoot: config.repoRoot,
		resolveWakerServerId: wakerFor,
	});
}
// Paid servers run on their Hetzner Cloud (#115) or OVH VPS (#116) host; Flex (#117) with waker DNS (#49).
const platformDriver = withPaidHosts(
	selectDriver(),
	deps.paidHosts,
	config,
	deps.adminServers ?? null,
	deps.flex?.dnsFor(wakerFor) ?? null
);
// Complimentary servers (`POST /api/admin/servers`) run on their own cloud.
const driver = new AdminRoutedDriver(
	platformDriver,
	adminDriversFor(config, deps.adminServers ?? null, deps.azureVms ?? null)
);

/** v3 H7: never stream or store these in job logs. */
const platformSecrets = [
	config.hcloudToken,
	config.azure?.clientSecret,
	config.hetznerNodes?.token,
	config.adminServers.hetzner?.token,
	config.paidHetzner?.token,
	config.paidOvh?.applicationKey,
	config.paidOvh?.applicationSecret,
	config.paidOvh?.consumerKey,
	config.paidOvh?.sshKey,
	config.ovh?.applicationKey,
	config.ovh?.applicationSecret,
	config.ovh?.consumerKey,
	config.nodeHttps?.cloudflare?.token,
	config.nodeHttps?.cert?.keyPem,
	process.env.PROVISIONER_HCLOUD_TOKEN,
	process.env.PLATFORM_HCLOUD_TOKEN,
	config.databaseUrl,
	config.wakerToken,
	config.alchemyState.url,
	config.betterAuthSecret,
	...config.platformSecrets.map((secret) => secret.value),
	config.wakerTokenPrevious,
	config.polarAccessToken,
	config.polarWebhookSecret,
	config.resendApiKey,
	config.useSendApiKey,
	config.googleApiKey,
	config.anthropicApiKey,
	config.openrouterApiKey,
	config.backupS3?.secretAccessKey,
	config.curseforgeApiKey,
	config.turnstile.secretKey,
	config.adminToken,
];

const { hetzner } = deps;
const worker = new ProvisionerWorker({
	// v5 M3: only wakes start while the Hetzner API budget is low.
	budget: hetzner
		? {
				admittedActions: () => hetzner.budget.admittedActions(),
				isStale: () => hetzner.budget.isStale(),
				refresh: async () => {
					await hetzner.reader.get("/locations");
				},
			}
		: null,
	bus: deps.bus,
	// v5 B3: capacity waits and the same-memory fallback type of wakes.
	capacity:
		config.provisionerDriver === "alchemy"
			? {
					fallbackServerType: async (server) => {
						const plan = getPlan(server.planId);
						return plan
							? await deps.availability.fallbackServerType(
									plan,
									server.location
								)
							: null;
					},
					onFallback: async (info) => {
						log.error("capacity fallback wake (other server type)", info);
						await deps.capacity.emailOperators(
							"Capacity fallback wake",
							`Server ${info.serverId} (${info.planId}, ${info.location}) woke on ${info.fallbackType} because its plan's server type is sold out. A CX fallback is slower than the plan's CPX type, an older CPX type costs more; check Hetzner stock and the plan's location list.`
						);
					},
				}
			: null,
	driver,
	globalConcurrency: config.provisionerGlobalConcurrency,
	hub: deps.hub,
	maxConcurrentJobs: config.provisionerMaxConcurrentJobs,
	// v7 L5: a pinned SSH host key did not match (never retried).
	onHostKeyMismatch: (info) =>
		sendOpsEvent(
			{
				config,
				emailOperators: (subject, text) =>
					deps.capacity.emailOperators(subject, text),
			},
			{
				key: `${HOST_KEY_MISMATCH_CODE}:${info.serverId}`,
				message: `The ${info.action} job ${info.jobId} of server ${info.serverId} stopped: the VM's SSH host key does not match the pinned key (${info.message}). Possible on-path attacker or an out-of-band VM replacement. Inspect the VM before redeploying.`,
				title: `SSH host key mismatch (server ${info.serverId})`,
			}
		),
	queue: deps.queue,
	secrets: platformSecrets,
	// v8: a backup before each sleep (setting autoBackupOnSleep, default on).
	sleepBackup: new SleepBackupService({ bus: deps.bus, hub: deps.hub }),
	store: deps.store,
});
const usage =
	config.billingMode === "usage" && deps.billing.polar
		? new UsageMeter(deps.billing.polar)
		: null;
if (usage && deps.billing.polar) {
	// Account add-ons paid with the plan (priority support) go on the
	// account's usage invoice, reported under the same lease.
	const accountAddons = new AccountAddonMeter(
		deps.billing.polar,
		new MongoAccountAddonStore()
	);
	usage.reportAlso((now) => accountAddons.tick(now));
}

// v6 OBS-2/OBS-3: watchdog alerts (stale wakers, backlogs, state backup,
// replacing the H13 boot warning) and the status page history.
const watchdog = new PlatformWatchdog({
	config,
	emailOperators: (subject, text) =>
		deps.capacity.emailOperators(subject, text),
	readiness: () => readiness(deps),
});
const maintenance = new MaintenanceLoop(deps);
runtimeState.loops = {
	maintenance,
	provisioner: worker,
	scheduler: deps.scheduler,
	watchdog,
	...(usage ? { usage } : {}),
};

// #67: a release standby (API_STANDBY=1) only answers HTTP while the main
// API restarts: no agents, jobs, loops, migrations or provisioner.
const standby = process.env.API_STANDBY === "1";
let stopMachineChecks: () => void = () => undefined;
let stopSteamWatch: () => void = () => undefined;
let stopValueEvictions: () => void = () => undefined;
async function startBackground(): Promise<void> {
	deps.hub.start();
	// v3 H11: bill the restart gap at the persisted state before agents or
	// HTTP can change any status, then meter on the interval.
	await usage
		?.settle()
		.catch((error) =>
			log.error("usage settle failed", { error: errorMessage(error) })
		);
	usage?.start();
	// #35: before any job or schedule runs, stop the servers nobody pays for
	// (created while billing was off).
	await stopUnpaidServers(deps).catch((error) =>
		log.error("stopping unpaid servers failed", { error: errorMessage(error) })
	);
	// Credits wallet: settled charges go to Polar's credits meter (only with a Polar credits port).
	deps.credits.outbox?.start();
	// #117: each Flex hour is charged before it runs; no credit, no hour.
	deps.flex?.meter.start();
	deps.scheduler.start();
	deps.notifier?.start();
	// v4 loops: trial metering, metrics flush, domain verifier, rollouts, backup sweep.
	deps.trial.start();
	deps.metrics.start();
	if (config.dnsZone) {
		deps.domains.start();
	}
	deps.fleet.start();
	deps.offsite.start();
	// v5: capacity alerts, account purges, retired-plan notices, waitlist retention.
	maintenance.start();
	stopMachineChecks = startMachineChecks({ ...deps, driver });
	// #99: Value servers that Azure evicted from Spot move to regular capacity.
	if (deps.valueCapacity && deps.azureVms) {
		stopValueEvictions = startValueEvictionChecks({
			queue: deps.queue,
			valueCapacity: deps.valueCapacity,
			vms: deps.azureVms,
		});
	}
	// #93: game update detection and the owners' update policies.
	stopSteamWatch = startSteamUpdateWatch(deps);
	// v3 H1: before the HTTP server listens (no agent can say hello with a
	// weak RCON password); connected agents get the config on their next ready.
	await migrateRconPasswords({
		hub: deps.hub,
		secret: config.runtimeSecret,
		store: deps.store,
	}).catch((error) =>
		log.error("rcon password migration failed", { error: errorMessage(error) })
	);
	// v3 H7/H8: pre-v3 job logs are redacted before any route serves them.
	await migrateJobLogs({ secrets: platformSecrets }).catch((error) =>
		log.error("job log migration failed", { error: errorMessage(error) })
	);
	// #89 L8: links of file downloads from before #70 lose login and query.
	await migratePulledLinkActivity().catch((error) =>
		log.error("pulled link migration failed", { error: errorMessage(error) })
	);
	// v5: pre-v5 trial balances (20 h) are clamped to the 12-hour allowance.
	await migrateTrialAllowance().catch((error) =>
		log.error("trial allowance migration failed", {
			error: errorMessage(error),
		})
	);
	// v4 F5: deleted servers no longer hold vanity labels or custom domains.
	await releaseDeletedServerNames().catch((error) =>
		log.error("releasing names of deleted servers failed", {
			error: errorMessage(error),
		})
	);
	// The live price book and sale pauses before the HTTP server serves a
	// price; then the price watch (startup run, every 6 hours, follow-ups).
	await deps.priceWatch?.refresh().catch((error) =>
		log.error("price book load failed; seed prices in use", {
			error: errorMessage(error),
		})
	);
	// Open locations (OPEN_PRICE_ZONES, the Polar zone products and meters)
	// before the HTTP server answers; on a failure only Europe stays open.
	await refreshOpenLocations(config).catch((error) =>
		log.error("open locations refresh failed; only Europe is open", {
			error: errorMessage(error),
		})
	);
	deps.priceWatch?.start();
	watchdog.start();
	// The worker starts after the HTTP server is listening (local agents dial back immediately).
	setTimeout(() => {
		worker
			.start()
			.catch((error) =>
				log.error("provisioner failed to start", { error: errorMessage(error) })
			);
	}, 250);
	// Ryu nodes a stopped process left mid-operation (internal node API), and
	// the minute sweep of node deadlines and stale steps.
	deps.nodes?.startSweeper();
	deps.nodes
		?.resume()
		.then((count) => {
			if (count > 0) {
				log.info("nodes picked up at boot", { count });
			}
		})
		.catch((error) =>
			log.error("node resume failed", { error: errorMessage(error) })
		);
}
if (standby) {
	await refreshOpenLocations(config).catch(() => undefined);
	await deps.priceWatch?.refresh().catch(() => undefined);
} else {
	await startBackground();
}

log.info(standby ? "control plane standby ready" : "control plane ready", {
	billing: config.billingMode,
	driver: driver.name,
	port: config.port,
	publicApiUrl: config.publicApiUrl,
});

const runtime: Runtime = {
	async stop() {
		usage?.stop();
		await deps.credits.outbox?.stop();
		await deps.flex?.meter.stop();
		maintenance.stop();
		stopMachineChecks();
		stopSteamWatch();
		stopValueEvictions();
		await watchdog.stop();
		await deps.priceWatch?.stop();
		deps.trial.stop();
		deps.domains.stop();
		deps.fleet.stop();
		deps.offsite.stop();
		await deps.metrics.stop().catch(() => undefined);
		await deps.scheduler.stop();
		await worker.stop();
		await deps.notifier?.stop();
		await deps.hub.stop();
		deps.nodes?.stopSweeper();
		await deps.nodes?.settle();
		await driver.shutdown?.();
		await logDrains.flush();
		await disposeAppRuntime(deps).catch(() => undefined);
		await closeDb().catch(() => undefined);
	},
};
globalRef[RUNTIME_KEY] = runtime;

let shuttingDown = false;
/**
 * SIGTERM (systemd stop during a release, v3 H12): readiness fails at once,
 * the provisioner stops claiming and waits up to PROVISIONER_DRAIN_MS for
 * running `alchemy deploy`s, then everything stops. SIGINT (local Ctrl-C)
 * stops immediately; interrupted jobs are requeued either way.
 */
const shutdown = (signal: "SIGINT" | "SIGTERM") => {
	if (shuttingDown) {
		return;
	}
	shuttingDown = true;
	runtimeState.draining = true;
	// The watchdog stops (and hands its lease over) when draining starts,
	// not after the drain: it would resolve every open alert meanwhile.
	watchdog.stop().catch(() => undefined);
	log.info("shutting down", {
		drainMs: signal === "SIGTERM" ? config.provisionerDrainMs : 0,
		runningJobs: worker.runningJobs,
		signal,
	});
	const drain =
		signal === "SIGTERM"
			? worker.drain(config.provisionerDrainMs)
			: Promise.resolve({ aborted: 0 });
	drain
		.catch(() => undefined)
		.then(() => runtime.stop())
		.catch(() => undefined)
		.finally(() => process.exit(0));
};
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
if (platformDriver instanceof LocalDriver) {
	process.once("exit", () => platformDriver.killAllSync());
}

export default {
	fetch: standby ? standbyFetch(app.fetch) : app.fetch,
	idleTimeout: 120,
	// Uploads up to 2 GiB per request (+ multipart framing).
	maxRequestBodySize: MAX_UPLOAD_BYTES + 8 * 1024 * 1024,
	port: config.port,
	websocket: { ...websocket, maxPayloadLength: WEBSOCKET_MAX_PAYLOAD_BYTES },
};
