/**
 * App-wide services as Effect layers. Each one wraps an object that
 * `services.ts` (or the tests) already built; nothing is parsed, connected
 * or constructed twice here.
 *
 * Pattern: `Context.Service<Self, Shape>()(key)` as in
 * `apps/agent/src/service.ts` (`AgentDeployment`) and effect 4.0.6
 * `ai-docs/src/01_effect/03_services/01_service.ts`.
 */
import { GameServer } from "@alchemy/db/models/game-server.model";
import { PlatformStatusSample } from "@alchemy/db/models/platform-status-sample.model";
import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import { Schedule } from "@alchemy/db/models/schedule.model";
import { ServerInvite } from "@alchemy/db/models/server-invite.model";
import { ServerMember } from "@alchemy/db/models/server-member.model";
import { UsageRecord } from "@alchemy/db/models/usage-record.model";
import { WakerNode } from "@alchemy/db/models/waker-node.model";
import { Context, Layer } from "effect";
import mongoose from "mongoose";

import type { BillingService } from "../billing/service";
import type { AppConfig } from "../config";
import type { EmailTransport } from "../lib/email";
import { createLogger, type Logger as ScopedLogger } from "../lib/logger";
import type { Notifier } from "../notifications/notifier";
import type { JobQueue } from "../provisioner/queue";
import type { ServerBus } from "../realtime/bus";
import type { ServerStore } from "../services/server-store";
import type { TunnelHub } from "../tunnel/hub";
import type { AppDeps } from "../types";

/** The config `loadConfig` parsed at boot (never parsed again). */
export class ServerConfig extends Context.Service<ServerConfig, AppConfig>()(
	"alchemy/server/ServerConfig"
) {}

/** The models routes on Effect read through the database service. */
export const DATABASE_MODELS = {
	GameServer,
	PlatformStatusSample,
	ProvisionJob,
	Schedule,
	ServerInvite,
	ServerMember,
	UsageRecord,
	WakerNode,
} as const;

export interface DatabaseShape {
	/** The mongoose connection `createDb` opened (shared, not reopened). */
	readonly connection: mongoose.Connection;
	readonly models: typeof DATABASE_MODELS;
}

/** MongoDB: the existing mongoose connection and models. */
export class Database extends Context.Service<Database, DatabaseShape>()(
	"alchemy/server/Database"
) {}

export interface ProvisionerShape {
	readonly queue: JobQueue;
	readonly store: ServerStore;
}

/** The provisioner's job queue and the server store it writes through. */
export class Provisioner extends Context.Service<
	Provisioner,
	ProvisionerShape
>()("alchemy/server/Provisioner") {}

/** Polar billing (`BillingService`). */
export class Billing extends Context.Service<Billing, BillingService>()(
	"alchemy/server/Billing"
) {}

export interface NotificationsShape {
	/** Transactional email; null without an email key (USESEND_API_KEY or RESEND_API_KEY) and EMAIL_FROM. */
	readonly email: EmailTransport | null;
	/** Event notifications; null disables them. */
	readonly notifier: Notifier | null;
}

export class Notifications extends Context.Service<
	Notifications,
	NotificationsShape
>()("alchemy/server/Notifications") {}

export interface AgentTunnelShape {
	/** Live server events (agent status, players, access) for sockets. */
	readonly bus: ServerBus;
	/** RPC to the agents on the game VMs. */
	readonly hub: TunnelHub;
}

export class AgentTunnel extends Context.Service<
	AgentTunnel,
	AgentTunnelShape
>()("alchemy/server/AgentTunnel") {}

export interface LoggerShape {
	/** The evlog logger of `lib/logger.ts` for a scope. */
	readonly forScope: (scope: string) => ScopedLogger;
}

export class Logger extends Context.Service<Logger, LoggerShape>()(
	"alchemy/server/Logger"
) {}

/**
 * Every service of `AppDeps` (limits, offsite backups, scheduler, ...)
 * for code not yet split into its own Effect service.
 */
export class Deps extends Context.Service<Deps, AppDeps>()(
	"alchemy/server/Deps"
) {}

export type AppServices =
	| AgentTunnel
	| Billing
	| Database
	| Deps
	| Logger
	| Notifications
	| Provisioner
	| ServerConfig;

/** The app layer over already built services (no acquisition, no finalizers). */
export function appLayer(deps: AppDeps): Layer.Layer<AppServices> {
	return Layer.mergeAll(
		Layer.succeed(ServerConfig, deps.config),
		Layer.succeed(Database, {
			connection: mongoose.connection,
			models: DATABASE_MODELS,
		}),
		Layer.succeed(Provisioner, { queue: deps.queue, store: deps.store }),
		Layer.succeed(Billing, deps.billing),
		Layer.succeed(Notifications, {
			email: deps.email,
			notifier: deps.notifier,
		}),
		Layer.succeed(AgentTunnel, { bus: deps.bus, hub: deps.hub }),
		Layer.succeed(Logger, { forScope: createLogger }),
		Layer.succeed(Deps, deps)
	);
}
