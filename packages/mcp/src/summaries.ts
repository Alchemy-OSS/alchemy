import type {
	ActivityInfo,
	BackupInfo,
	FileEntryInfo,
	ScheduleInfo,
	ServerInfo,
	StatsInfo,
} from "./api";
import { cleanLine, LIMITS } from "./safety";
import {
	ADDRESS_CHARS,
	ENUM_CHARS,
	gigabytes,
	isoTime,
	items,
	line,
	megabytes,
	num,
} from "./tool-kit";

/**
 * The shapes the hand-written tools answer with: only the fields an
 * assistant needs, each checked and cleaned again.
 */

export function serverSummary(server: ServerInfo) {
	return {
		address: line(server.connectAddress, ADDRESS_CHARS),
		game: line(server.gameId, ENUM_CHARS),
		id: line(server.id),
		location: line(server.location, ENUM_CHARS),
		name: line(server.name),
		plan: line(server.planId, ENUM_CHARS),
		powerState: line(server.powerState, ENUM_CHARS),
		status: line(server.status, ENUM_CHARS),
	};
}

export function liveSummary(state: unknown, stats: StatsInfo | null) {
	return {
		cpuPercent: num(stats?.cpuPercent),
		diskTotalGb: gigabytes(stats?.diskTotalBytes),
		diskUsedGb: gigabytes(stats?.diskUsedBytes),
		gameState: line(state, ENUM_CHARS),
		memoryLimitMb: megabytes(stats?.memoryLimitBytes),
		memoryUsedMb: megabytes(stats?.memoryBytes),
		playersMax: num(stats?.players?.max),
		playersOnline: num(stats?.players?.online),
		uptimeSeconds: num(stats?.uptimeSeconds),
	};
}

export function fileSummary(entry: FileEntryInfo) {
	return {
		modifiedAt: isoTime(entry.modifiedAt),
		name: line(entry.name, LIMITS.fileNameChars),
		sizeBytes: num(entry.size),
		textFile: entry.editable === true,
		type: line(entry.type, ENUM_CHARS),
	};
}

export function backupSummary(backup: BackupInfo) {
	return {
		createdAt: line(backup.createdAt, ENUM_CHARS),
		error: line(backup.error, LIMITS.errorChars),
		id: line(backup.id),
		location: line(backup.location, ENUM_CHARS),
		name: line(backup.name, LIMITS.backupNameChars),
		sizeMb: megabytes(backup.sizeBytes),
		status: line(backup.status, ENUM_CHARS),
	};
}

export function scheduleSummary(schedule: ScheduleInfo) {
	const run = schedule.lastRun;
	return {
		cron: line(schedule.cron),
		enabled: schedule.enabled === true,
		id: line(schedule.id),
		lastRun: run
			? {
					finishedAt: line(run.finishedAt, ENUM_CHARS),
					log: cleanLine(run.log, LIMITS.scheduleLogChars, true),
					startedAt: line(run.startedAt, ENUM_CHARS),
					status: line(run.status, ENUM_CHARS),
				}
			: null,
		name: line(schedule.name),
		nextRunAt: line(schedule.nextRunAt, ENUM_CHARS),
		onlyWhenEmpty: schedule.onlyWhenEmpty === true,
		steps: items(schedule.steps)
			.slice(0, LIMITS.scheduleSteps)
			.map((step) => ({
				action: line(step.action, ENUM_CHARS) ?? undefined,
				command:
					step.command === undefined
						? undefined
						: cleanLine(step.command, LIMITS.commandChars, true),
				seconds: num(step.seconds) ?? undefined,
				type: line(step.type, ENUM_CHARS),
			})),
		timezone: line(schedule.timezone),
	};
}

export function activitySummary(entry: ActivityInfo) {
	return {
		actorName: line(entry.actor?.name),
		actorType: line(entry.actorType, ENUM_CHARS),
		at: line(entry.createdAt, ENUM_CHARS),
		message: cleanLine(entry.message, LIMITS.activityMessageChars, true),
		type: line(entry.type),
	};
}

export function planSummary(raw: unknown) {
	const plan = (typeof raw === "object" && raw !== null ? raw : {}) as Record<
		string,
		unknown
	>;
	const texts = (value: unknown) =>
		Array.isArray(value)
			? value.slice(0, 20).map((item) => cleanLine(item, ENUM_CHARS))
			: [];
	return {
		dedicatedCpu: plan.dedicatedCpu === true,
		id: line(plan.id, ENUM_CHARS),
		locations: texts(plan.locations),
		memoryMb: num(plan.memoryMb),
		monthlyPriceUsdCents: num(plan.priceMonthlyCents),
		name: line(plan.name),
		// Absent on older APIs, where every plan can be bought.
		openForNewServers: plan.sellable !== false,
		runningHourPriceUsdCents: num(plan.priceHourlyCents),
		sleepingHourPriceUsdCents: num(plan.priceHibernatedHourlyCents),
		storageGb: num(plan.volumeGb),
		supportedGames: texts(plan.supportedGames),
		vcpu: num(plan.vcpu),
	};
}
