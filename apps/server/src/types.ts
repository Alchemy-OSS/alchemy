import type { Auth } from "@alchemy/auth";
import type { ApiKeyScope } from "@alchemy/shared/api-keys";
import type { ReleaseFeature } from "@alchemy/shared/release";
import type { EvlogVariables } from "evlog/hono";

import type { BillingService } from "./billing/service";
import type { AppConfig } from "./config";
import type { CreditsServices } from "./credits";
import type { FlexService } from "./flex/wiring";
import type { EmailTransport } from "./lib/email";
import type { HetznerReader } from "./lib/hetzner-api";
import type { HetznerAvailability } from "./lib/hetzner-availability";
import type { HetznerBudget } from "./lib/hetzner-budget";
import type { TokenBucketLimiter } from "./lib/rate-limit";
import type { UploadSlots } from "./lib/upload-slots";
import type { AzureVms } from "./nodes/azure-vm";
import type { NodeService } from "./nodes/node-service";
import type { OvhNodes } from "./nodes/ovh-nodes";
import type { Notifier } from "./notifications/notifier";
import type { PriceWatch } from "./price-watch/job";
import type { JobQueue } from "./provisioner/queue";
import type { ServerBus } from "./realtime/bus";
import type { Scheduler } from "./scheduler/scheduler";
import type { AdminServerWiring } from "./services/admin-server-wiring";
import type { ApiKeyService } from "./services/api-keys";
import type { CapacityGauge } from "./services/capacity-gauge";
import type { DomainService } from "./services/domains";
import type { FastDlService } from "./services/fastdl/service";
import type { FleetService } from "./services/fleet";
import type { ImageRegistryReader } from "./services/image-registry";
import type { MetricsService } from "./services/metrics";
import type { ModpackService } from "./services/modpacks";
import type { ModrinthClient } from "./services/modrinth";
import type { OffsiteBackupService } from "./services/offsite-backups";
import type { PaidHosts } from "./services/paid-host-wiring";
import type { PluginSources } from "./services/plugin-sources";
import type { ServerStore } from "./services/server-store";
import type { SftpService } from "./services/sftp";
import type { SourceModUpstream } from "./services/source-mods";
import type { StaffSignIn } from "./services/staff-sign-in";
import type { TrialService } from "./services/trial";
import type { TurnstileVerifier } from "./services/turnstile";
import type { ValueCapacity } from "./services/value-capacity";
import type { VersionCatalog } from "./services/versions";
import type { XpromoService } from "./services/xpromo";
import type { TunnelHub } from "./tunnel/hub";

export type SessionUser = Auth["$Infer"]["Session"]["user"];

/**
 * Who authenticated a request (v4 F3): a session (`keyId` null) or a
 * personal API key with its scope (intersected with live access).
 */
export interface Principal {
	keyId: string | null;
	scope: ApiKeyScope | null;
	/** v6: the Better Auth session of a session request (absent for keys). */
	sessionId?: string | null;
	userId: string;
}

export interface AppEnv {
	Variables: EvlogVariables["Variables"] & {
		principal?: Principal;
		/** `x-request-id` of the request (see lib/request-id.ts). */
		requestId: string;
		user: SessionUser;
	};
}

export interface AppDeps {
	/**
	 * Complimentary servers (`/api/admin/servers`): the providers an operator
	 * may pick and the agent bundle their VMs download; absent or null when
	 * none is configured.
	 */
	adminServers?: AdminServerWiring | null;
	/** v4 F3: personal API keys (Better Auth apiKey plugin). */
	apiKeys: ApiKeyService;
	auth: Auth;
	/** v5 B3: live Hetzner stock per plan × location. */
	availability: HetznerAvailability;
	/** Azure VM operations (AZURE_*); absent or null when Azure is not configured. */
	azureVms?: AzureVms | null;
	billing: BillingService;
	bus: ServerBus;
	/** v5 B5: Hetzner account limits gauge. */
	capacity: CapacityGauge;
	config: AppConfig;
	/** Credits wallet (30 Nov 2026): AI gate, wallet, usage outbox, agent purchases port. */
	credits: CreditsServices;
	/** v4 F5: custom domains. */
	domains: DomainService;
	/** Invitation emails; null without an email key (USESEND_API_KEY or RESEND_API_KEY) and EMAIL_FROM. */
	email: EmailTransport | null;
	/** FastDL of Source games (issue #81). */
	fastDl?: FastDlService | null;
	/** v4 F4: fleet view and rollouts. */
	fleet: FleetService;
	/** Flex plans (#117): hourly credit billing; absent in unit tests that skip it. */
	flex?: FlexService;
	/**
	 * v5 M3: the customer project's API reader and request budget; null
	 * without a Hetzner token (local driver).
	 */
	hetzner: { budget: HetznerBudget; reader: HetznerReader } | null;
	hub: TunnelHub;
	/** Reads public container images (issue #24); absent: the registries themselves. */
	imageRegistry?: Pick<ImageRegistryReader, "resolve">;
	limits: {
		/** Failed agent / waker authentications, per client IP (v3 H10). */
		authFailures: TokenBucketLimiter;
		/** Checkout reopen (F7c), per user. */
		checkout: TokenBucketLimiter;
		/** Console commands (REST + WS + AI tool). */
		commands: TokenBucketLimiter;
		/** File mutations and uploads. */
		files: TokenBucketLimiter;
		/** Invitations, per owner. */
		invites: TokenBucketLimiter;
		/** Notification test deliveries, per user (v3 F1). */
		notificationTests: TokenBucketLimiter;
		/** v4 F5: subdomain availability checks, per user. */
		subdomains: TokenBucketLimiter;
		/** v5: waitlist sign-ups, per client IP. */
		waitlist: TokenBucketLimiter;
		/** Waker wake requests, per server. */
		wake: TokenBucketLimiter;
		/** Renown cross-promo clicks, per user (in memory only). */
		xpromoClicks: TokenBucketLimiter;
	};
	/** v4 F11: per-minute metrics history. */
	metrics: MetricsService;
	/** v4 F6: modpack search proxies (Modrinth, CurseForge, FTB). */
	modpacks: ModpackService;
	modrinth: ModrinthClient;
	/** Ryu nodes of the internal node API; absent or null when it is not configured. */
	nodes?: NodeService | null;
	/** Event notifications (v3 F1); null disables the notification routes. */
	notifier: Notifier | null;
	/** v4 F2: backup records and offsite copies (disabled without BACKUP_S3_*). */
	offsite: OffsiteBackupService;
	/** OVH VM operations (OVH_*); absent or null when OVH is not configured. */
	ovhNodes?: OvhNodes | null;
	/** Issue #115: hosts of paid servers (Hetzner Cloud); absent: off. */
	paidHosts?: PaidHosts;
	/** v4 F6: Hangar / Spiget plugin sources. */
	plugins: PluginSources;
	/**
	 * The live Hetzner price watch (price book, sale pauses, Polar sync,
	 * notices); absent in tests that do not need it.
	 */
	priceWatch?: PriceWatch;
	queue: JobQueue;
	/**
	 * Which unfinished features are released; absent means the catalog's
	 * rule (`@alchemy/shared/release`), the only one production uses. Tests
	 * open hidden features to exercise their code.
	 */
	released?: (feature: ReleaseFeature) => boolean;
	/** Process-level state for /health/ready (v3 H12); set by index.ts. */
	runtime?: RuntimeState;
	/** Scheduled tasks (F2); set once the services are wired. */
	scheduler: Scheduler;
	/** v4 F9: SFTP credentials and logins. */
	sftp: SftpService;
	/** Newest builds of SourceMod, Metamod and the plugin catalog. */
	sourceMods: SourceModUpstream;
	/** #119: how admins signed in, for the admin area and critical actions. */
	staffSignIn: StaffSignIn;
	store: ServerStore;
	/** v4 F10: free trials. */
	trial: TrialService;
	/** v4 F10/F12: Cloudflare Turnstile (no-op without a secret). */
	turnstile: TurnstileVerifier;
	/** Concurrent multipart uploads per user (F7a). */
	uploads: UploadSlots;
	/** Issue #99: live Value stock (Azure Spot); absent or null where no Value is sold. */
	valueCapacity?: ValueCapacity | null;
	/** v4 F7: Minecraft version lists. */
	versions: VersionCatalog;
	/** Renown cross-promo: the tentpole calendar (fetched, cached, bundled fallback). */
	xpromo: XpromoService;
}

/** A periodic loop reported by /health/ready (stale after 3x its interval). */
export interface LoopSource {
	readonly intervalMs: number;
	readonly lastTickAt: Date | null;
}

/** Boot-time state the readiness probe reads (v3 H12). */
export interface RuntimeState {
	/** SIGTERM received: the provisioner drains and readiness fails. */
	draining: boolean;
	/** Loops running in this process; absent ones are not checked. */
	loops: {
		/** v5 platform chores. */
		maintenance?: LoopSource;
		provisioner?: LoopSource;
		scheduler?: LoopSource;
		usage?: LoopSource;
		/** v6 OBS-3: platform watchdog (alerts, status samples). */
		watchdog?: LoopSource;
	};
	/** Process start (a loop that never ticked is stale after 3x its interval). */
	startedAt: Date;
}
