import { createAuth } from "@alchemy/auth";
import { createPolarClient } from "@alchemy/auth/lib/payments";
import { createDb, syncIndexes } from "@alchemy/db";
import { agentBuildId } from "@alchemy/infra/bundle-hash";
import { MAX_CONCURRENT_UPLOADS_PER_USER } from "@alchemy/shared/api";
import { planAddonPayments } from "./billing/plan-addon-polar";
import {
	PlanAddonWebhooks,
	withPlanAddonWebhooks,
} from "./billing/plan-addon-webhooks";
import { planStoragePayments } from "./billing/plan-storage-polar";
import {
	PlanStorageWebhooks,
	withPlanStorageWebhooks,
} from "./billing/plan-storage-webhooks";
import { linkBeforeCheckout } from "./billing/polar-customer-link";
import {
	installCheckoutPreparation,
	installPolarCustomerLinks,
	mongoPolarCustomerLinks,
	withSharedCustomerEvents,
	withSharedCustomers,
} from "./billing/polar-shared-customer";
import { BillingService } from "./billing/service";
import {
	TransferWebhooks,
	withTransferWebhooks,
} from "./billing/transfer-webhooks";
import { type AppConfig, loadConfig } from "./config";
import type { CreditsServices } from "./credits";
import { creditPackWebhooksFor, creditsFor } from "./credits/wiring";
import { ENV } from "./env.server";
import { createFeatureServices } from "./feature-services";
import { createFlex } from "./flex/wiring";
import { createAccountEmails } from "./lib/account-email";
import {
	createEmailTransport,
	createPasswordResetSender,
	createVerificationSender,
} from "./lib/email";
import { createLimits } from "./lib/limits";
import { createLogger, errorMessage } from "./lib/logger";
import { UploadSlots } from "./lib/upload-slots";
import { azureVmsFor } from "./nodes/azure-services";
import { HetznerNodes } from "./nodes/hetzner-nodes";
import { createNodeService } from "./nodes/node-wiring";
import { ovhNodesFor } from "./nodes/ovh-nodes";
import { Notifier } from "./notifications/notifier";
import { createPriceWatch } from "./price-watch/wiring";
import { createJobQueue } from "./provisioner/held-starts";
import { ServerBus } from "./realtime/bus";
import { Scheduler } from "./scheduler/scheduler";
import { revokeAccountCredentials } from "./services/account-deletion";
import { recordAccountAuthEvent } from "./services/account-security";
import { adminServersFor } from "./services/admin-server-wiring";
import { ApiKeyService } from "./services/api-keys";
import { ModrinthClient } from "./services/modrinth";
import {
	hostRenewsFor,
	paidHostsFor,
	placeHostFor,
} from "./services/paid-host-wiring";
import { type OpsEvent, sendOpsEvent } from "./services/platform-watchdog";
import { ServerStore } from "./services/server-store";
import { createStaffSignIn } from "./services/staff-sign-in";
import { valueCapacityFor } from "./services/value-capacity";
import {
	type AgentHookObservers,
	createAgentHooks,
} from "./tunnel/agent-hooks";
import { TunnelHub } from "./tunnel/hub";
import type { AppDeps } from "./types";

const log = createLogger("services");

/** Wire every long-lived service. Connects to MongoDB. */
export async function createServices(
	config: AppConfig = loadConfig(ENV)
): Promise<AppDeps> {
	const db = await createDb({ DATABASE_URL: config.databaseUrl });
	await syncIndexes();

	const bus = new ServerBus();
	// v4 F4: the build agents are compared against (outdated detection).
	if (!config.agentBuildId) {
		try {
			config.agentBuildId = agentBuildId(config.repoRoot);
		} catch (error) {
			log.warn("agent build id unavailable; outdated detection is off", {
				error: errorMessage(error),
			});
		}
	}
	const store = new ServerStore(bus, {
		// GameServerDto.addons: which add-ons the platform sells.
		addonConfig: config,
		agentBuildId: config.agentBuildId,
		dnsZone: config.dnsZone,
	});
	const queue = createJobQueue(config, store);
	// #53: accounts paying through another product's Polar customer.
	installPolarCustomerLinks(mongoPolarCustomerLinks);
	const polar = config.polarAccessToken
		? withSharedCustomerEvents(
				createPolarClient({
					POLAR_ACCESS_TOKEN: config.polarAccessToken,
					POLAR_SERVER: config.polarServer,
				})
			)
		: null;
	// #89: a checkout names the customer the account really pays through.
	installCheckoutPreparation(
		polar ? linkBeforeCheckout(polar, config.polarProducts) : undefined
	);
	// Issue #115: paid servers' hosts, picked once their payment cleared.
	const paidHosts = paidHostsFor(config);
	// Mail and chat of the operators; `features` exists once an event comes.
	const alertOperators = (event: OpsEvent): Promise<void> =>
		sendOpsEvent(
			{
				config,
				emailOperators: (subject, text) =>
					features.capacity.emailOperators(subject, text),
			},
			event
		);
	const billing = new BillingService({
		alert: alertOperators,
		hostRenews: hostRenewsFor(paidHosts),
		mode: config.billingMode,
		placeHost: placeHostFor(paidHosts),
		polar,
		products: config.polarProducts,
		queue,
		store,
		successUrl: config.polarSuccessUrl,
	});
	const email = createEmailTransport(config);
	const sendVerificationEmail = createVerificationSender(
		email,
		config.nodeEnv,
		config.publicWebUrl
	);
	// v6 U6: the same mailer sends password reset links.
	const sendResetPassword = createPasswordResetSender(
		email,
		config.nodeEnv,
		config.publicWebUrl
	);
	// Set once the services below exist; a password is only replaced at
	// request time, long after that.
	let revokeCredentials: ((userId: string) => Promise<void>) | null = null;
	// Same: the credits wallet is built after the webhooks that change it.
	let builtCredits: CreditsServices | null = null;
	const auth = createAuth(
		{
			BETTER_AUTH_SECRET: config.betterAuthSecret,
			// v7 L3a: versioned keyring (passed only when it is a real rotation).
			BETTER_AUTH_SECRETS: config.platformSecrets,
			BETTER_AUTH_URL: config.betterAuthUrl,
			CORS_ORIGIN: config.corsOrigins[0] ?? config.betterAuthUrl,
			POLAR_ACCESS_TOKEN: config.polarAccessToken,
			POLAR_SERVER: config.polarServer,
			POLAR_SUCCESS_URL: config.polarSuccessUrl,
			POLAR_WEBHOOK_SECRET: config.polarWebhookSecret,
		},
		db,
		{
			// Email change links and notices, and the password change notice.
			accountEmails: createAccountEmails(email, config.publicWebUrl),
			cookieSameSite: config.authCookieSameSite,
			desktopOrigins: config.corsOrigins.slice(1),
			nativeOrigins: config.nativeAppOrigins,
			nodeEnv: config.nodeEnv,
			// v6 L8: sign-ins, password and 2FA changes in the audit log.
			onAccountEvent: async (event) => {
				// v6: a password reset (or change) deletes sessions: open
				// sockets of those sessions re-check and close.
				if (event.type === "account.password_changed") {
					bus.publishSessionsRevoked(event.userId);
				}
				await recordAccountAuthEvent(event);
			},
			// A reset signs every session out; API keys and the SFTP password
			// must not outlive the old password either.
			onPasswordReplaced: async ({ userId }) => {
				await revokeCredentials?.(userId);
			},
			polarProducts: config.polarProducts,
			staff: { adminEmails: config.adminEmails },
			...(sendResetPassword ? { sendResetPassword } : {}),
			...(sendVerificationEmail ? { sendVerificationEmail } : {}),
			// A linked customer's events read as its Alchemy account's (#53).
			// Then transfer payments first: they are paid by the server's next owner.
			webhooks: withSharedCustomers(
				creditPackWebhooksFor(
					config,
					withTransferWebhooks(
						withPlanStorageWebhooks(
							withPlanAddonWebhooks(
								billing.webhookHandlers(),
								new PlanAddonWebhooks({
									payments: planAddonPayments({ billing, config }),
									queue,
									store,
								})
							),
							new PlanStorageWebhooks({
								payments: planStoragePayments({ billing, config }),
								queue,
								store,
							})
						),
						new TransferWebhooks({ billing, bus })
					),
					() => builtCredits
				)
			),
		}
	);
	let hub: TunnelHub | null = null;
	const observers: AgentHookObservers = {};
	hub = new TunnelHub(
		createAgentHooks({
			bus,
			getHub: () => hub as TunnelHub,
			observers,
			queue,
			// v7 L3a: generated fallbacks stay stable across a rotation.
			secret: config.runtimeSecret,
			store,
		}),
		{ startsPaused: config.startsPaused }
	);
	const features = createFeatureServices(
		{ billing, bus, config, email, hub, queue, store },
		observers
	);
	const apiKeys = ApiKeyService.fromAuth(auth);
	revokeCredentials = async (userId) => {
		const revoked = await revokeAccountCredentials(
			{ apiKeys, bus, sftp: features.sftp },
			userId
		);
		log.info("credentials revoked after a password change", {
			...revoked,
			userId,
		});
	};
	// Null Polar ports until a credit pack product is configured: with billing
	// on, the wallet then refuses every paid spend with `credits_unavailable`.
	const credits = creditsFor({
		alert: alertOperators,
		config,
		polar,
	});
	builtCredits = credits;
	// #117: Flex hours, paid from the credits wallet.
	const flex = createFlex({
		config,
		email,
		hub,
		queue,
		store,
		wallet: credits.wallet,
	});
	const azureVms = config.azure ? azureVmsFor(config.azure) : null;
	const ovhNodes = config.ovh ? ovhNodesFor(config.ovh) : null;
	return {
		...features,
		adminServers: adminServersFor(config, azureVms),
		apiKeys,
		auth,
		azureVms,
		billing,
		bus,
		config,
		credits,
		email,
		flex,
		hub,
		limits: createLimits(),
		modrinth: new ModrinthClient({
			userAgent: `alchemy-game-cloud/2.0 (${config.publicWebUrl})`,
		}),
		nodes: createNodeService(config, {
			azureVms,
			hetznerNodes: config.hetznerNodes
				? new HetznerNodes({ client: { token: config.hetznerNodes.token } })
				: null,
			ovhNodes,
		}),
		notifier: new Notifier({
			allowPrivateHosts: config.e2e.allowPrivateHosts,
			email,
			logEmailsWithoutTransport: config.nodeEnv === "development",
			secret: config.platformSecrets,
			webUrl: config.publicWebUrl,
		}),
		ovhNodes,
		paidHosts,
		// Live Hetzner price watch: price book, sale pauses, Polar sync, notices.
		priceWatch: createPriceWatch({
			capacity: features.capacity,
			config,
			email,
			hetzner: features.hetzner,
			polar,
		}),
		queue,
		scheduler: new Scheduler({
			billing,
			bus,
			flex,
			hub,
			offsite: features.offsite,
			queue,
			steamUpdates: { bus, config, hub, store },
			store,
		}),
		staffSignIn: createStaffSignIn(config),
		store,
		uploads: new UploadSlots(MAX_CONCURRENT_UPLOADS_PER_USER),
		valueCapacity: valueCapacityFor(config),
	};
}
