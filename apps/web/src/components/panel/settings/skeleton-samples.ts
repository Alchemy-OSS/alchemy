import type { NotificationChannelDto } from "@alchemy/shared/api";
import type { CustomDomainDto } from "@alchemy/shared/domains";
import {
	FASTDL_MAX_FILE_BYTES,
	FASTDL_MAX_FILES,
	FASTDL_MAX_TOTAL_BYTES,
	type FastDlDto,
} from "@alchemy/shared/fastdl";
import type { SftpServerInfoDto } from "@alchemy/shared/sftp";
import type { SteamUpdatesDto } from "@alchemy/shared/steam-updates";
import type { UnresponsiveSettingsDto } from "@alchemy/shared/unresponsive";
import type { ServerVersionDto } from "@alchemy/shared/versions";
import type { WakeLinkDto } from "@alchemy/shared/wake-link";

// Sample data for the loading skeletons of the Settings cards. Each one is
// only ever passed as the `sample` of a SkeletonOf: Skullet measures the
// layout it gives and never shows it.

const SAMPLE_TIME = "2026-01-05T09:00:00.000Z";

export const SAMPLE_CUSTOM_DOMAINS: CustomDomainDto[] = [
	{
		createdAt: SAMPLE_TIME,
		host: "play.example.com",
		lastCheckedAt: SAMPLE_TIME,
		lastError: null,
		records: [],
		status: "verified",
		verifiedAt: SAMPLE_TIME,
	},
	{
		createdAt: SAMPLE_TIME,
		host: "sample.example.com",
		lastCheckedAt: SAMPLE_TIME,
		lastError: null,
		records: [],
		status: "verified",
		verifiedAt: SAMPLE_TIME,
	},
];

export const SAMPLE_FASTDL: FastDlDto = {
	enabled: false,
	fileCount: 0,
	lastError: null,
	lastSyncAt: null,
	limits: {
		maxFileBytes: FASTDL_MAX_FILE_BYTES,
		maxFiles: FASTDL_MAX_FILES,
		maxTotalBytes: FASTDL_MAX_TOTAL_BYTES,
	},
	skipped: [],
	skippedCount: 0,
	sourceBytes: 0,
	state: "off",
	storedBytes: 0,
	unavailable: null,
	url: null,
};

export const SAMPLE_NOTIFICATION_CHANNELS: NotificationChannelDto[] = [
	{
		createdAt: SAMPLE_TIME,
		disabledReason: null,
		enabled: true,
		events: ["server.crashed", "backup.failed", "disk.low"],
		failCount: 0,
		id: "sample-channel-1",
		kind: "discord",
		lastDeliveredAt: SAMPLE_TIME,
		lastError: null,
		name: "Sample alerts",
		serverId: "sample-server",
		targetPreview: "https://example.com/••••",
		updatedAt: SAMPLE_TIME,
	},
	{
		createdAt: SAMPLE_TIME,
		disabledReason: null,
		enabled: true,
		events: ["server.crashed", "server.crash_loop"],
		failCount: 0,
		id: "sample-channel-2",
		kind: "email",
		lastDeliveredAt: null,
		lastError: null,
		name: null,
		serverId: "sample-server",
		targetPreview: "s••••@example.com",
		updatedAt: SAMPLE_TIME,
	},
];

export const SAMPLE_SFTP_INFO: SftpServerInfoDto = {
	enabled: true,
	host: "sample-server.example.com",
	hostKeyFingerprint: "SHA256:samplesamplesamplesamplesamplesamplesamples",
	port: 2022,
	readOnly: false,
	reason: null,
	username: "sample.sample-server",
};

export const SAMPLE_STEAM_UPDATES: SteamUpdatesDto = {
	autoUpdateSwitch: true,
	beta: null,
	detection: {
		detectedAt: null,
		installedVersion: "9420337",
		lastCheckedAt: SAMPLE_TIME,
		latestVersion: "9420337",
		scheduledFor: null,
		supported: true,
		updateAvailable: false,
	},
	settings: {
		autoUpdate: true,
		backInMinutes: null,
		branch: "",
		maxDelayMinutes: 15,
		policy: "empty_or_delay",
		warnAtMinutes: [10, 5, 1],
		warnMessage: "Server restarts for a game update in {minutes} min.",
	},
	updatePending: false,
	updateRequestedAt: null,
	validate: "once",
};

export const SAMPLE_UNRESPONSIVE: UnresponsiveSettingsDto = {
	action: "notify",
	agentSupported: true,
	failedChecks: 5,
	startupGraceSeconds: 300,
	windowSeconds: 120,
};

export const SAMPLE_SERVER_VERSION: ServerVersionDto = {
	configured: "LATEST",
	lastRunVersion: "1.21.4",
	type: "PAPER",
};

export const SAMPLE_WAKE_LINK: WakeLinkDto = { createdAt: null, url: null };
