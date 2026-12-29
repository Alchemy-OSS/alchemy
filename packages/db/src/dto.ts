import {
	complimentaryDto,
	serverLocation,
} from "@alchemy/shared/admin-servers";
import {
	type GameServerDto,
	type NotificationChannelDto,
	NotificationChannelDtoSchema,
} from "@alchemy/shared/api";
import {
	type CrashSummaryDto,
	crashSignatureMatches,
} from "@alchemy/shared/crashes";
import { type GameDefinition, getGame } from "@alchemy/shared/games";
import {
	hasPermission,
	type InviteDto,
	type InviteStatus,
	type MemberDto,
	normalizePermissions,
	OWNER_ACCESS,
	type ServerAccess,
} from "@alchemy/shared/permissions";
import type { PlanId } from "@alchemy/shared/plans";
import { scheduleTriggerDtoFields } from "@alchemy/shared/schedule-triggers";
import {
	type ScheduleCreator,
	type ScheduleDto,
	type ScheduleStep,
	ScheduleStepSchema,
} from "@alchemy/shared/schedules";
import { TRIAL } from "@alchemy/shared/trial";

import { isAdopted } from "./adopted";
import { machineDtoFields } from "./machine-cpu";
import type {
	GameServerFields,
	GameServerLastCrash,
} from "./models/game-server.model";
import type { NotificationChannelFields } from "./models/notification-channel.model";
import type { ScheduleFields } from "./models/schedule.model";
import type { ServerInviteFields } from "./models/server-invite.model";
import type { ServerMemberFields } from "./models/server-member.model";
import { maskVariables } from "./variables";

/** A stored document or lean object with its id. */
export type WithId<T> = T & { _id: { toString: () => string } };

export interface ConnectAddressOptions {
	/** Hetzner DNS zone (GS_DNS_ZONE); when set the address is `<label|slug>.<zone>:<port>`. */
	dnsZone?: string | null;
}

export interface GameServerDtoOptions extends ConnectAddressOptions {
	/** The calling user's access (F5); defaults to the owner's. */
	access?: ServerAccess;
	/**
	 * v4 F4: build id of the current agent bundle; when set, a connected
	 * agent with another build is reported as `agentOutdated`.
	 */
	agentBuildId?: string | null;
}

type AddressFields = Pick<
	GameServerFields,
	"gameId" | "ipv4" | "localPort" | "slug"
> &
	Partial<
		Pick<GameServerFields, "customDomains" | "machineGoneAt" | "subdomain">
	>;

/** `<label|slug>.<zone>` (v4 F5), or null without a DNS zone. */
export function platformHostname(
	server: Pick<GameServerFields, "slug"> &
		Partial<Pick<GameServerFields, "subdomain">>,
	dnsZone: string | null | undefined
): string | null {
	if (!dnsZone) {
		return null;
	}
	return `${server.subdomain || server.slug}.${dnsZone}`;
}

/** Host players connect to: a verified custom domain, the platform hostname, else the IP. */
export function connectHost(
	server: AddressFields,
	options: ConnectAddressOptions = {}
): string | null {
	if (server.machineGoneAt) {
		return null;
	}
	const verified = (server.customDomains ?? []).find(
		(domain) => domain.status === "verified"
	);
	if (verified) {
		return verified.host;
	}
	return platformHostname(server, options.dnsZone) ?? server.ipv4 ?? null;
}

/** Public address players connect to, or null when the server has no address yet. */
export function connectAddress(
	server: AddressFields,
	options: ConnectAddressOptions = {}
): string | null {
	if (server.localPort) {
		return `127.0.0.1:${server.localPort}`;
	}
	const game = getGame(server.gameId);
	const port =
		game?.ports.find((p) => p.name === "game")?.port ?? game?.ports[0]?.port;
	const host = connectHost(server, options);
	if (!host) {
		return null;
	}
	return port ? `${host}:${port}` : host;
}

export const iso = (d: Date | null | undefined): string | null =>
	d ? new Date(d).toISOString() : null;

/** v7 P1: `GameServerDto.lastCrash` from the stored summary. */
export function toCrashSummaryDto(
	lastCrash: GameServerLastCrash
): CrashSummaryDto {
	const matches = crashSignatureMatches(lastCrash.signatureIds ?? []);
	const action = matches.find((match) => match.action)?.action;
	return {
		...(action ? { action } : {}),
		at: new Date(lastCrash.at).toISOString(),
		id: lastCrash.id,
		lastAt: new Date(lastCrash.lastAt).toISOString(),
		state: lastCrash.state,
		titles: matches.map((match) => match.title),
	};
}

/**
 * `lastCrash` for callers with `console.read` once the server crashed;
 * absent otherwise (older clients and members without the permission).
 */
function lastCrashField(
	server: Pick<GameServerFields, "lastCrash">,
	access: ServerAccess
): Pick<GameServerDto, "lastCrash"> {
	if (!(server.lastCrash && hasPermission(access, "console.read"))) {
		return {};
	}
	return { lastCrash: toCrashSummaryDto(server.lastCrash) };
}

/**
 * The machine's name and addresses. The stored ones stay when the machine
 * is gone (a driver must know there was one), but nobody sees them.
 */
function machineFields(
	server: Pick<GameServerFields, "hostname" | "ipv4" | "ipv6"> &
		Partial<Pick<GameServerFields, "machineGoneAt">>
): Pick<GameServerDto, "hostname" | "ipv4" | "ipv6" | "machineGone"> {
	if (server.machineGoneAt) {
		return { hostname: null, ipv4: null, ipv6: null, machineGone: true };
	}
	const { hostname = null, ipv4 = null, ipv6 = null } = server;
	return { hostname, ipv4, ipv6 };
}

/** Map a GameServer document (hydrated or lean) to the public DTO. Secrets are masked. */
export function toGameServerDto(
	server: WithId<GameServerFields>,
	options: GameServerDtoOptions = {}
): GameServerDto {
	const staticIp = serverStaticIp(server);
	const access = options.access ?? OWNER_ACCESS;
	const dto: GameServerDto = {
		...v4Fields(server, options),
		...lastCrashField(server, access),
		...machineFields(server),
		access,
		...(isAdopted(server) ? { adopted: true } : {}),
		agentConnected: Boolean(server.agentConnected),
		// v8: backup before sleep, on unless turned off.
		autoBackupOnSleep: server.autoBackupOnSleep !== false,
		// v4 F10: trial servers always auto-hibernate after TRIAL.idleMinutes.
		autoHibernate: server.trial?.active
			? { enabled: true, idleMinutes: TRIAL.idleMinutes }
			: {
					enabled: server.autoHibernate?.enabled ?? true,
					idleMinutes: server.autoHibernate?.idleMinutes ?? 15,
				},
		autoWake: { enabled: server.autoWake?.enabled ?? false },
		billing: {
			currentPeriodEnd: iso(server.billing?.currentPeriodEnd),
			mode: server.billing?.mode ?? "free",
			subscriptionId: server.billing?.subscriptionId ?? null,
		},
		...machineDtoFields(server),
		complimentary: complimentaryDto(server.complimentary),
		connectAddress: connectAddress(server, options),
		createdAt: iso(server.createdAt) ?? new Date(0).toISOString(),
		eula: serverEulaDto(server),
		...(server.externalRef ? { externalRef: server.externalRef } : {}),
		gameId: server.gameId,
		group: server.group ?? null,
		id: server._id.toString(),
		lastSeenAt: iso(server.lastSeenAt),
		location: serverLocation(server),
		name: server.name,
		pendingPlanId: (server.pendingPlanId as PlanId | null | undefined) ?? null,
		planId: server.planId,
		powerState: server.powerState ?? null,
		slug: server.slug,
		// v5 B2.
		staticIp,
		// `staticIpPending` is no longer sent: no add-on waits for a checkout
		// of its own (it was only present when true, so absent reads false).
		status: server.status,
		statusMessage: server.statusMessage ?? null,
		updatedAt: iso(server.updatedAt) ?? new Date(0).toISOString(),
		variables: maskVariables(server.gameId, server.variables),
	};
	return dto;
}

/**
 * v5 B2: whether the server has the Static IP add-on (a Floating IP).
 * Trials never do; servers created before v5 (no stored flag) all do.
 */
export function serverStaticIp(
	server: Partial<Pick<GameServerFields, "staticIp" | "trial">>
): boolean {
	if (server.trial?.active) {
		return false;
	}
	return server.staticIp ?? true;
}

/**
 * v5 B7: a server of an EULA game created before v5 (no stored `eula`):
 * it keeps the EULA env for automatic starts until a user restarts it.
 */
export function eulaLegacy(
	server: Pick<GameServerFields, "eula" | "gameId">
): boolean {
	const game = getGame(server.gameId);
	return Boolean(game?.eula) && !server.eula;
}

/** v5 B7: whether the EULA of the server's game was accepted (true without one). */
export function eulaAccepted(
	server: Pick<GameServerFields, "eula" | "gameId">,
	game: GameDefinition | undefined = getGame(server.gameId)
): boolean {
	return !game?.eula || Boolean(server.eula?.acceptedAt);
}

/** `GameServerDto.eula` (v5 B7): null for games without an EULA. */
export function serverEulaDto(
	server: Pick<GameServerFields, "eula" | "gameId">
): GameServerDto["eula"] {
	const game = getGame(server.gameId);
	if (!game?.eula) {
		return null;
	}
	const acceptedAt = server.eula?.acceptedAt ?? null;
	return {
		acceptedAt: iso(acceptedAt),
		acceptedBy: server.eula?.acceptedBy ?? null,
		required: acceptedAt === null,
		url: game.eula.url,
	};
}

/** The optional v4 fields of `GameServerDto` (F4, F5, F9, F10, F12, F13). */
function v4Fields(
	server: WithId<GameServerFields>,
	options: GameServerDtoOptions
): Pick<
	GameServerDto,
	| "agentOutdated"
	| "extraPorts"
	| "platformHostname"
	| "publicStatus"
	| "sftpEnabled"
	| "subdomain"
	| "trial"
> {
	const buildId = server.agent?.buildId ?? null;
	return {
		...(options.agentBuildId && server.agentConnected
			? { agentOutdated: buildId !== options.agentBuildId }
			: {}),
		extraPorts: (server.extraPorts ?? []).map((port) => ({
			label: port.label,
			port: port.port,
			preset: port.preset ?? null,
			protocol: port.protocol,
		})),
		platformHostname: server.machineGoneAt
			? null
			: platformHostname(server, options.dnsZone),
		publicStatus: {
			enabled: Boolean(server.publicStatus?.enabled),
			publicWake: Boolean(server.publicStatus?.publicWake),
			showPlayerNames: Boolean(server.publicStatus?.showPlayerNames),
		},
		sftpEnabled: Boolean(server.sftpEnabled),
		subdomain: server.subdomain ?? null,
		trial: trialDto(server),
	};
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * `GameServerDto.trial` (v4 F10): null for paid servers. The deletion date
 * is shown only from the warning on (TRIAL.deletionWarningDays before, when
 * the owner is also emailed), so a freshly hibernated trial server does not
 * read as "scheduled for deletion" for a month.
 */
export function trialDto(
	server: Pick<GameServerFields, "status" | "trial">,
	now: number = Date.now()
): GameServerDto["trial"] {
	const { trial } = server;
	if (!trial?.active) {
		return null;
	}
	const idle = server.status === "hibernated" || server.status === "suspended";
	const anchor = trial.lastActiveAt
		? new Date(trial.lastActiveAt).getTime()
		: null;
	const deletionAt =
		idle && anchor !== null ? anchor + TRIAL.inactiveDeleteDays * DAY_MS : null;
	const warned =
		deletionAt !== null &&
		(Boolean(trial.deletionWarnedAt) ||
			deletionAt - now <= TRIAL.deletionWarningDays * DAY_MS);
	return {
		deletionScheduledAt:
			warned && deletionAt !== null ? new Date(deletionAt).toISOString() : null,
		freeHoursRemaining:
			Math.max(0, Math.floor(((trial.freeMinutesRemaining ?? 0) / 60) * 10)) /
			10,
	};
}

/** User fields joined onto members / invites / activity. */
export interface UserSummary {
	email: string;
	id: string;
	image: string | null;
	name: string;
}

export function toMemberDto(
	member: WithId<ServerMemberFields>,
	user: UserSummary | null
): MemberDto {
	return {
		createdAt: iso(member.createdAt) ?? new Date(0).toISOString(),
		email: user?.email ?? "",
		id: member._id.toString(),
		image: user?.image ?? null,
		name: user?.name ?? "Unknown user",
		permissions: normalizePermissions(member.permissions ?? []),
		role: "member",
		userId: member.userId,
	};
}

/** The owner as the first entry of the members list. */
export function ownerMemberDto(
	server: WithId<Pick<GameServerFields, "createdAt" | "userId">>,
	user: UserSummary | null
): MemberDto {
	return {
		createdAt: iso(server.createdAt) ?? new Date(0).toISOString(),
		email: user?.email ?? "",
		id: `owner:${server._id.toString()}`,
		image: user?.image ?? null,
		name: user?.name ?? "Owner",
		permissions: [],
		role: "owner",
		userId: server.userId,
	};
}

/** Stored status plus the derived "expired" state. */
export function inviteStatus(
	invite: Pick<ServerInviteFields, "expiresAt" | "status">,
	now = new Date()
): InviteStatus {
	if (invite.status === "pending" && new Date(invite.expiresAt) <= now) {
		return "expired";
	}
	return invite.status;
}

export function toInviteDto(
	invite: WithId<ServerInviteFields>,
	invitedByName: string,
	now = new Date()
): InviteDto {
	return {
		createdAt: iso(invite.createdAt) ?? new Date(0).toISOString(),
		email: invite.email,
		expiresAt: iso(invite.expiresAt) ?? new Date(0).toISOString(),
		id: invite._id.toString(),
		invitedBy: invitedByName,
		permissions: normalizePermissions(invite.permissions ?? []),
		status: inviteStatus(invite, now),
	};
}

function creatorOf(user: UserSummary | null): ScheduleCreator | null {
	return user ? { id: user.id, name: user.name } : null;
}

/** Stored steps that no longer parse (contract drift) are dropped, never thrown. */
function parseSteps(steps: unknown): ScheduleStep[] {
	if (!Array.isArray(steps)) {
		return [];
	}
	const out: ScheduleStep[] = [];
	for (const step of steps) {
		const parsed = ScheduleStepSchema.safeParse(step);
		if (parsed.success) {
			out.push(parsed.data);
		}
	}
	return out;
}

/**
 * Map a schedule. `creator` (v3 H6) is the resolved creator: null when the
 * user no longer exists (or the schedule predates creator tracking). When
 * omitted, `createdBy` is left out of the DTO.
 */
export function toScheduleDto(
	schedule: WithId<ScheduleFields>,
	creator?: UserSummary | null
): ScheduleDto {
	const run = schedule.lastRun;
	const createdBy: ScheduleCreator | null | undefined =
		creator === undefined ? undefined : creatorOf(creator);
	return {
		createdAt: iso(schedule.createdAt) ?? new Date(0).toISOString(),
		...(createdBy === undefined ? {} : { createdBy }),
		cron: schedule.cron,
		enabled: Boolean(schedule.enabled),
		id: schedule._id.toString(),
		lastRun: run
			? {
					finishedAt: iso(run.finishedAt),
					log: run.log ?? "",
					...(run.reason ? { reason: run.reason } : {}),
					startedAt: iso(run.startedAt) ?? new Date(0).toISOString(),
					status: run.status,
					trigger: run.trigger,
				}
			: null,
		name: schedule.name,
		nextRunAt: schedule.enabled ? iso(schedule.nextRunAt) : null,
		onlyWhenEmpty: Boolean(schedule.onlyWhenEmpty),
		serverId: schedule.serverId.toString(),
		steps: parseSteps(schedule.steps),
		timezone: schedule.timezone ?? "UTC",
		...scheduleTriggerDtoFields(schedule.trigger, schedule.triggerDropped),
		updatedAt: iso(schedule.updatedAt) ?? new Date(0).toISOString(),
	};
}

/** Notification channel DTO (v3 F1); `targetPreview` is the masked target. */
export function toNotificationChannelDto(
	channel: WithId<NotificationChannelFields>,
	targetPreview: string
): NotificationChannelDto {
	// Reasons the contract does not list yet (e.g. "creator_lost_permission"
	// on an older shared package) read as a plain pause.
	const reason = NotificationChannelDtoSchema.shape.disabledReason.safeParse(
		channel.disabledReason ?? null
	);
	return {
		createdAt: iso(channel.createdAt) ?? new Date(0).toISOString(),
		disabledReason: reason.success ? reason.data : null,
		enabled: Boolean(channel.enabled),
		events: [...(channel.events ?? [])],
		failCount: channel.failCount ?? 0,
		id: channel._id.toString(),
		kind: channel.kind,
		lastDeliveredAt: iso(channel.lastDeliveredAt),
		lastError: channel.lastError ?? null,
		name: channel.name ?? null,
		serverId: channel.serverId?.toString() ?? "",
		targetPreview,
		updatedAt: iso(channel.updatedAt) ?? new Date(0).toISOString(),
	};
}
