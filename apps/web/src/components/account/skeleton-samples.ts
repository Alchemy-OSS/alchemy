import type {
	AccountAuditEntryDto,
	AccountSecurityDto,
} from "@alchemy/shared/account-security";
import type {
	AccountWebhookDelivery,
	AccountWebhookResponse,
} from "@alchemy/shared/account-webhook";
import type { AccountDto, GameServerDto } from "@alchemy/shared/api";
import type { ApiKeyDto } from "@alchemy/shared/api-keys";
import type { PrioritySupportDto } from "@alchemy/shared/priority-support";
import type { SftpCredentialDto } from "@alchemy/shared/sftp";

import type { SessionRow } from "@/lib/account-security";

// Sample data for the account pages' loading skeletons. Skullet lays the
// real content out from it, unseen, to get the skeleton's shape. Each is
// only ever passed as a `sample` prop: never shown, never a fallback, never
// an empty state.

const SAMPLE_TIME = "2026-01-01T00:00:00.000Z";

export const SAMPLE_ACCOUNT: AccountDto = {
	isAdmin: false,
	trial: {
		eligible: false,
		freeHoursRemaining: 0,
		freeHoursTotal: 0,
		reason: "disabled",
		serverId: null,
	},
	user: {
		email: "sample.user@example.com",
		emailVerified: true,
		id: "sample-user",
		name: "Sample user",
	},
};

export const SAMPLE_API_KEYS: ApiKeyDto[] = [
	{
		createdAt: SAMPLE_TIME,
		enabled: true,
		expiresAt: null,
		id: "sample-key-1",
		lastUsedAt: SAMPLE_TIME,
		name: "Sample bot key",
		scope: {
			ownerKey: false,
			permissions: ["console.read", "console.write", "power"],
			serverIds: "*",
		},
		start: "agc_sample",
	},
	{
		createdAt: SAMPLE_TIME,
		enabled: true,
		expiresAt: "2099-01-01T00:00:00.000Z",
		id: "sample-key-2",
		lastUsedAt: null,
		name: "Sample deploy key",
		scope: {
			ownerKey: false,
			permissions: ["files.read", "files.write"],
			serverIds: ["sample-server-1", "sample-server-2"],
		},
		start: "agc_sample",
	},
];

/** Servers in the API key dialog's scope list (only id and name are drawn). */
export const SAMPLE_SCOPE_SERVERS: Pick<GameServerDto, "id" | "name">[] = [
	{ id: "sample-server-1", name: "Sample survival server" },
	{ id: "sample-server-2", name: "Sample weekend world" },
];

const SAMPLE_AUDIT_BASE = {
	actor: { email: null, id: "sample-user", name: "Sample user" },
	actorType: "user",
	createdAt: SAMPLE_TIME,
	ip: "192.0.2.10",
	keyId: null,
	metadata: {},
	userAgent: null,
} satisfies Partial<AccountAuditEntryDto>;

export const SAMPLE_AUDIT: AccountAuditEntryDto[] = [
	{
		...SAMPLE_AUDIT_BASE,
		id: "sample-audit-1",
		message: "Started the server",
		serverId: "sample-server-1",
		serverName: "Sample survival server",
		type: "server.start",
	},
	{
		...SAMPLE_AUDIT_BASE,
		id: "sample-audit-2",
		message: "Signed in with a password",
		serverId: null,
		serverName: null,
		type: "account.sign_in",
	},
	{
		...SAMPLE_AUDIT_BASE,
		id: "sample-audit-3",
		message: "Changed the startup variables",
		serverId: "sample-server-1",
		serverName: "Sample survival server",
		type: "server.settings",
	},
];

export const SAMPLE_PRIORITY_SUPPORT: PrioritySupportDto = {
	marked: true,
	offered: true,
	on: true,
	paidUntil: null,
	payWith: "plan",
};

export const SAMPLE_SECURITY: AccountSecurityDto = {
	backupCodesRemaining: null,
	twoFactorEnabled: false,
};

export const SAMPLE_SESSIONS: SessionRow[] = [
	{
		client: "Web",
		clientKind: "web",
		current: true,
		device: "Firefox on Windows",
		id: "sample-session-1",
		ip: "192.0.2.10",
		lastActiveAt: SAMPLE_TIME,
	},
	{
		client: "Mobile app",
		clientKind: "native",
		current: false,
		device: "Safari on iPhone",
		id: "sample-session-2",
		ip: "192.0.2.20",
		lastActiveAt: SAMPLE_TIME,
	},
];

export const SAMPLE_SFTP: SftpCredentialDto = {
	createdAt: SAMPLE_TIME,
	exists: true,
	lastUsedAt: SAMPLE_TIME,
	sftpId: "sample1",
};

export const SAMPLE_ACCOUNT_WEBHOOK: AccountWebhookResponse = {
	webhook: {
		createdAt: SAMPLE_TIME,
		id: "sample-webhook",
		lastDeliveredAt: SAMPLE_TIME,
		lastError: null,
		targetPreview: "https://hooks.example.com/…",
		updatedAt: SAMPLE_TIME,
	},
};

const SAMPLE_DELIVERY: AccountWebhookDelivery = {
	attempts: 1,
	createdAt: SAMPLE_TIME,
	event: "server.deployed",
	id: "sample-delivery-1",
	lastError: null,
	nextAttemptAt: null,
	occurredAt: SAMPLE_TIME,
	sentAt: SAMPLE_TIME,
	serverId: "0123456789abcdef01234567",
	status: "sent",
};

export const SAMPLE_WEBHOOK_DELIVERIES: AccountWebhookDelivery[] = [
	SAMPLE_DELIVERY,
	{ ...SAMPLE_DELIVERY, event: "billing.paid", id: "sample-delivery-2" },
	{ ...SAMPLE_DELIVERY, event: "server.created", id: "sample-delivery-3" },
];
