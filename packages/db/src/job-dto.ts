import {
	JOB_LOG_TAIL_BYTES,
	type JobDetailDto,
	type JobSummaryDto,
	type ProvisionJobDto,
} from "@alchemy/shared/api";

import { iso, type WithId } from "./dto";
import type { ProvisionJobFields } from "./models/provision-job.model";

/** Provisioning job DTOs (v3 H7/H8): the job list, one job, its log tail. */

export function toProvisionJobDto(
	job: WithId<ProvisionJobFields>
): ProvisionJobDto {
	return {
		action: job.action,
		attempts: job.attempts,
		createdAt: iso(job.createdAt) ?? new Date(0).toISOString(),
		error: job.error ?? null,
		finishedAt: iso(job.finishedAt),
		id: job._id.toString(),
		log: job.log ?? "",
		serverId: job.serverId.toString(),
		startedAt: iso(job.startedAt),
		status: job.status,
	};
}

/** Last `JOB_LOG_TAIL_BYTES` characters of a log, starting at a line boundary. */
export function jobLogTail(log: string): string {
	if (log.length <= JOB_LOG_TAIL_BYTES) {
		return log;
	}
	const tail = log.slice(log.length - JOB_LOG_TAIL_BYTES);
	const newline = tail.indexOf("\n");
	return newline >= 0 && newline < tail.length - 1
		? tail.slice(newline + 1)
		: tail;
}

export interface JobSummaryOptions {
	/** Include the redacted log tail (callers with `settings` or the owner, v3 H7). */
	includeLogTail?: boolean;
}

/**
 * `GET /jobs` item (v3 H7/H8): no raw log. Works on documents loaded with
 * `.select("-log")` (`logTail` is a separate field; older jobs without it
 * fall back to the tail of `log` when that was loaded).
 */
export function toJobSummaryDto(
	job: WithId<
		Omit<ProvisionJobFields, "log" | "logTail"> & {
			log?: string;
			logTail?: string;
		}
	>,
	options: JobSummaryOptions = {}
): JobSummaryDto {
	const dto: JobSummaryDto = {
		action: job.action,
		attempts: job.attempts,
		createdAt: iso(job.createdAt) ?? new Date(0).toISOString(),
		finishedAt: iso(job.finishedAt),
		id: job._id.toString(),
		serverId: job.serverId.toString(),
		startedAt: iso(job.startedAt),
		status: job.status,
	};
	if (job.errorClass) {
		dto.errorClass = job.errorClass;
	}
	if (job.scope === "network") {
		dto.scope = "network";
	}
	if (options.includeLogTail) {
		dto.logTail = job.logTail || jobLogTail(job.log ?? "");
	}
	return dto;
}

/** `GET /jobs/:jobId` (v3 H7, `settings`): summary + error + full redacted log. */
export function toJobDetailDto(job: WithId<ProvisionJobFields>): JobDetailDto {
	return {
		...toJobSummaryDto(job, { includeLogTail: true }),
		error: job.error ?? null,
		log: job.log ?? "",
	};
}
