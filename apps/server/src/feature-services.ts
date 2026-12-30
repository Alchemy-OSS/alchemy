import { join } from "node:path";

import { assertOwnerPaid } from "./billing/account-unpaid";
import { createHetznerReader } from "./lib/hetzner-api";
import { HetznerAvailability } from "./lib/hetzner-availability";
import { HetznerBudget } from "./lib/hetzner-budget";
import { BackupStorageService } from "./services/backup-storage";
import { defaultBackupStorageBilling } from "./services/backup-storage-billing";
import {
	MongoBackupListSource,
	MongoBackupStorageStore,
} from "./services/backup-storage-store";
import { CapacityGauge } from "./services/capacity-gauge";
import { type DomainResolver, DomainService } from "./services/domains";
import { FastDlService } from "./services/fastdl/service";
import { FleetService } from "./services/fleet";
import { MetricsService } from "./services/metrics";
import { ModpackService } from "./services/modpacks";
import { OffsiteBackupService } from "./services/offsite-backups";
import { PluginSources } from "./services/plugin-sources";
import { createPublicFileDriver } from "./services/public-files/config";
import { SftpService } from "./services/sftp";
import { SourceModUpstream } from "./services/source-mods";
import { TrialService } from "./services/trial";
import { applyPaidTrialUpgrade } from "./services/trial-upgrade";
import { TurnstileVerifier, warnTurnstileKeys } from "./services/turnstile";
import { VersionCatalog } from "./services/versions";
import { wakerLoads } from "./services/wakers";
import { XpromoService } from "./services/xpromo";
import type { AgentHookObservers } from "./tunnel/agent-hooks";
import type { AppDeps } from "./types";

export type FeatureServices = Pick<
	AppDeps,
	| "availability"
	| "capacity"
	| "hetzner"
	| "domains"
	| "fastDl"
	| "fleet"
	| "metrics"
	| "modpacks"
	| "offsite"
	| "plugins"
	| "sftp"
	| "sourceMods"
	| "trial"
	| "turnstile"
	| "versions"
	| "xpromo"
>;

export interface FeatureServiceOptions {
	/**
	 * Upstream fetch (version lists, modpack / plugin search, Turnstile,
	 * Renown's tentpole calendar).
	 */
	fetch?: typeof fetch;
	/**
	 * v5: Hetzner API requests (availability, capacity gauge). Only used
	 * with the alchemy driver and HCLOUD_TOKEN.
	 */
	hetznerFetch?: typeof fetch;
	/** DNS lookups of the custom domain verifier. */
	resolver?: DomainResolver;
	/** Bucket requests (offsite backups). */
	s3Fetch?: typeof fetch;
}

/**
 * Build the v4 services and connect them to the tunnel (`observers` is the
 * object passed to `createAgentHooks`) and the bus.
 */
export function createFeatureServices(
	base: Pick<
		AppDeps,
		"billing" | "bus" | "config" | "email" | "hub" | "queue" | "store"
	>,
	observers: AgentHookObservers,
	options: FeatureServiceOptions = {}
): FeatureServices {
	const { bus, config, hub, queue, store } = base;
	const userAgent = `alchemy-game-cloud/4.0 (${config.publicWebUrl})`;
	warnTurnstileKeys(config.turnstile);
	const turnstile = new TurnstileVerifier(
		config.turnstile.secretKey,
		options.fetch
	);
	// Add-on backup storage: allowance, retention and automatic offsite copies.
	const backupStorage: BackupStorageService = new BackupStorageService({
		assertCanBuy: (ownerId) => assertOwnerPaid(base.billing, ownerId),
		backups: new MongoBackupListSource(),
		billing: defaultBackupStorageBilling(
			config.billingMode,
			config.polarLiveAddonMeters
		),
		offsiteStatus: (server, slotsUsed) => offsite.summary(server, slotsUsed),
		store: new MongoBackupStorageStore(),
	});
	const offsite: OffsiteBackupService = new OffsiteBackupService({
		bus,
		config: config.backupS3,
		fetch: options.s3Fetch,
		hub,
		storage: backupStorage,
	});
	const sftp = new SftpService({ dnsZone: config.dnsZone, hub });
	// v5 B3/B5/M3: live stock, account usage and the API budget of the
	// customer project (alchemy driver, or tests injecting `hetznerFetch`).
	const hetznerBudget = new HetznerBudget({
		reserve: config.hetznerRateLimitReserve,
	});
	const hetzner =
		config.hcloudToken &&
		(config.provisionerDriver === "alchemy" || options.hetznerFetch)
			? createHetznerReader({
					budget: hetznerBudget,
					fetch: options.hetznerFetch,
					token: config.hcloudToken,
				})
			: null;
	// v5 B5: the platform project's usage counts against the same account
	// limits (its own rate limit, so no shared budget).
	const platformHetzner =
		hetzner && config.platformHcloudToken
			? createHetznerReader({
					fetch: options.hetznerFetch,
					token: config.platformHcloudToken,
				})
			: null;
	const metrics = new MetricsService();
	observers.onBackup = (serverId, backup) =>
		offsite.onBackupEvent(serverId, backup);
	observers.onStats = (serverId, stats) => metrics.record(serverId, stats);
	observers.onRequest = async (serverId, method, params) => {
		if (method === "sftp.auth") {
			return await sftp.authenticate(
				serverId,
				params as Parameters<SftpService["authenticate"]>[1]
			);
		}
		throw new Error(`Unhandled agent request ${method}`);
	};
	// v4 F9: a member whose access changed must log in again.
	bus.onAccessChange((serverId, userId) => {
		sftp.revoke(serverId, [userId]).catch(() => undefined);
	});
	// #88: revokes stored while the agent was away (the maintenance sweep
	// retries a failed flush and logs it).
	observers.onReady = (serverId, server) => {
		if (server?.sftpRevokePending?.length) {
			sftp.flushDeferredRevokes(serverId).catch(() => undefined);
		}
	};
	const trial = new TrialService({
		billing: base.billing,
		bus,
		config,
		email: base.email,
		queue,
		store,
		turnstile,
	});
	// v4 F10: a paid trial-upgrade checkout ends the trial and applies the plan.
	base.billing.setTrialUpgradeHandler((serverId, planId) =>
		applyPaidTrialUpgrade(
			{
				billing: base.billing,
				hub,
				queue,
				store,
				trial: { endTrial: (server, extra) => trial.endTrial(server, extra) },
			},
			serverId,
			planId
		)
	);
	return {
		availability: new HetznerAvailability({
			reader: hetzner,
			soldOut: config.e2e.soldOut,
		}),
		capacity: new CapacityGauge({
			config,
			email: base.email,
			platformReader: platformHetzner,
			reader: hetzner,
			wakers: () => wakerLoads(config),
		}),
		domains: new DomainService({
			dnsZone: config.dnsZone,
			resolver: options.resolver,
			store,
		}),
		fastDl: new FastDlService({
			// A production API without a bucket has no lasting public place for files.
			driver:
				config.publicFiles || config.nodeEnv !== "production"
					? createPublicFileDriver({
							fetchImpl: options.s3Fetch,
							localDataRoot: config.localDataRoot,
							s3: config.publicFiles ?? null,
						})
					: null,
			hub,
			publicApiUrl: config.publicApiUrl,
			tempRoot: join(config.localDataRoot, "fastdl-tmp"),
		}),
		fleet: new FleetService({ config, queue }),
		hetzner: hetzner ? { budget: hetznerBudget, reader: hetzner } : null,
		metrics,
		modpacks: new ModpackService({
			curseforgeApiKey: config.curseforgeApiKey,
			fetch: options.fetch,
			userAgent,
		}),
		offsite,
		plugins: new PluginSources({ fetch: options.fetch, userAgent }),
		sftp,
		sourceMods: new SourceModUpstream({ fetch: options.fetch, userAgent }),
		trial,
		turnstile,
		versions: new VersionCatalog({ fetch: options.fetch, userAgent }),
		xpromo: new XpromoService({
			enabled: config.xpromoEnabled,
			fetch: options.fetch,
			renownApiUrl: config.renownApiUrl,
		}),
	};
}
