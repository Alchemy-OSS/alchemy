import { ProvisionJob } from "@alchemy/db/models/provision-job.model";
import type { ProvisionAction } from "@alchemy/shared/api";
import type { Types } from "mongoose";

import { heldWhileStartsPaused } from "./lifecycle";

/**
 * Which queued job `JobQueue.claimNext()` claims: the scan of the queue
 * and the claim order of the jobs it read.
 */

/** How many queued jobs one scan of `claimNext()` reads. */
export const CLAIM_SCAN_LIMIT = 500;

/** `claimNext()`'s candidate query (uses the {status, createdAt} index). */
export function claimCandidatesQuery(
	excluded: readonly Types.ObjectId[],
	limit = CLAIM_SCAN_LIMIT
) {
	return ProvisionJob.find({
		serverId: { $nin: excluded },
		status: "queued",
	})
		.sort({ createdAt: 1 })
		.limit(limit)
		.select({
			_id: 1,
			action: 1,
			createdAt: 1,
			pauseExempt: 1,
			priority: 1,
			runAfter: 1,
			scope: 1,
			serverId: 1,
		});
}

export interface ClaimCandidate {
	_id: Types.ObjectId;
	action?: ProvisionAction;
	createdAt: Date;
	pauseExempt?: boolean | null;
	priority?: number | null;
	runAfter: Date;
	scope?: "network" | null;
	serverId: Types.ObjectId;
}

/**
 * v4 F4: the head (oldest queued job) of every server, runnable now, in
 * claim order `{priority, runAfter, createdAt}`. Per-server order is kept:
 * only heads are eligible. With `holdStarts` (starts paused) a head that
 * is held ({@link heldWhileStartsPaused}) is not runnable; it keeps its
 * place, so the jobs queued behind it wait with it (a user hibernate, a
 * suspension and a delete cancel their server's queued jobs first and so
 * never wait behind a held start).
 */
export function orderClaimCandidates(
	candidates: readonly ClaimCandidate[],
	now: Date,
	/** v5 M3: only heads with these actions (null = all). */
	actions: readonly ProvisionAction[] | null = null,
	holdStarts = false
): ClaimCandidate[] {
	const heads = new Map<string, ClaimCandidate>();
	/** The job queued right behind each head (candidates are oldest first). */
	const seconds = new Map<string, ClaimCandidate>();
	for (const candidate of candidates) {
		const key = candidate.serverId.toString();
		if (!heads.has(key)) {
			heads.set(key, candidate);
		} else if (!seconds.has(key)) {
			seconds.set(key, candidate);
		}
	}
	return [...heads.entries()]
		.filter(
			([key, candidate]) =>
				!(holdStarts && heldWhileStartsPaused(candidate, seconds.get(key)))
		)
		.map(([, candidate]) => candidate)
		.filter(
			(candidate) =>
				candidate.runAfter <= now &&
				(actions === null ||
					(candidate.action !== undefined &&
						actions.includes(candidate.action)))
		)
		.sort(
			(a, b) =>
				(a.priority ?? 0) - (b.priority ?? 0) ||
				a.runAfter.getTime() - b.runAfter.getTime() ||
				a.createdAt.getTime() - b.createdAt.getTime()
		);
}

/** What a scan may claim. */
export interface ScanOptions {
	/** v5 M3: only heads with these actions (null = all). */
	actions: readonly ProvisionAction[] | null;
	/** Starts paused: held heads ({@link heldWhileStartsPaused}) wait. */
	holdStarts: boolean;
	/** Queued jobs one query reads ({@link CLAIM_SCAN_LIMIT}). */
	limit: number;
}

/**
 * The runnable heads of every server not in `busy`, in claim order
 * ({@link orderClaimCandidates}). One query reads the oldest `limit`
 * queued jobs; when it is full and none of them can run now (held while
 * starts are paused, not due yet, or an action not admitted), the servers
 * it saw are left out and the next jobs are read, so a long run of jobs
 * that wait never hides one that can run. Each further query leaves out
 * at least one more server, so the loop ends.
 */
export async function scanClaimable(
	busy: readonly Types.ObjectId[],
	now: Date,
	options: ScanOptions
): Promise<ClaimCandidate[]> {
	const excluded = [...busy];
	for (;;) {
		const scanned = await claimCandidatesQuery(excluded, options.limit)
			.lean<ClaimCandidate[]>()
			.exec();
		const ordered = orderClaimCandidates(
			scanned,
			now,
			options.actions,
			options.holdStarts
		);
		if (ordered.length > 0 || scanned.length < options.limit) {
			return ordered;
		}
		// Every server seen waits; its whole queue is left out (its head is
		// its oldest queued job, so nothing behind it may run first).
		const seen = new Map<string, Types.ObjectId>();
		for (const job of scanned) {
			seen.set(job.serverId.toString(), job.serverId);
		}
		excluded.push(...seen.values());
	}
}
