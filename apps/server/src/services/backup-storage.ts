import {
	GameServer,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import type { AddonPrice } from "@alchemy/shared/addon-prices";
import {
	type BackupRetentionRule,
	defaultRetentionRule,
	type RetentionLimits,
	retentionPlan,
	retentionRuleProblem,
} from "@alchemy/shared/backup-retention";
import {
	allowanceFull,
	type BackupAllowance,
	type BackupStorageAddon,
	type BackupStorageDto,
	type BackupStorageQuantityResponse,
	type BackupUsage,
	backupAllowance,
	backupStorageFullMessage,
	backupStorageInUseMessage,
	backupStorageMaxGb,
	backupStoragePayModes,
	backupStoragePrice,
	backupUsage,
	lowestExtraGb,
	offsiteRoom,
	type SetBackupStorageQuantityInput,
	type UpdateBackupStorageInput,
} from "@alchemy/shared/backup-storage";
import type { OffsiteBackupSummary } from "@alchemy/shared/backups-offsite";
import { getPlan, serverLimits } from "@alchemy/shared/plans";
import { plural } from "@alchemy/shared/plural";
import type { Types } from "mongoose";

import {
	backupStorageOffered,
	writeServerBackupStorageGb,
} from "../addons/backup-storage";
import type { RenewalStep } from "../addons/credits-renewal";
import { badRequest, conflict, notFound } from "../lib/errors";
import { logActivity } from "./activity";
import type {
	BackupStorageBilling,
	QuantityChangeResult,
} from "./backup-storage-billing";
import {
	BACKUP_STORAGE_ACTIVITY,
	removeUnpaidQuantity,
	saveQuantityOrRevert,
} from "./backup-storage-save";
import {
	type BackupListSource,
	type BackupStorageSettings,
	type BackupStorageStore,
	dropGoneMarks,
	type StoredBackup,
} from "./backup-storage-store";

/**
 * Backup storage of a server (add-on `backup-storage`): the allowance and
 * its usage, the retention rule of offsite copies, "keep" marks and the
 * add-on GB. The offsite service asks it before every copy
 * ({@link BackupStorageService.assertRoom}), after every copy
 * ({@link BackupStorageService.applyRetention}) and before a scheduled
 * backup ({@link BackupStorageService.autoOffsite}).
 */

/** The server fields this service reads. */
export type BackupStorageServer = Pick<
	GameServerFields,
	"planId" | "trial" | "userId"
> & { _id: Types.ObjectId };

/** Whether offsite copies work for a server, as `GET /backups` reports it. */
export type OffsiteStatus = (
	server: BackupStorageServer,
	slotsUsed: number
) => Pick<OffsiteBackupSummary, "enabled" | "reason">;

export interface BackupStorageDeps {
	/** Refuses (402) more add-on GB while the owner has an unpaid invoice. */
	assertCanBuy?: (ownerId: string) => Promise<void>;
	backups: BackupListSource;
	billing: BackupStorageBilling;
	/** Loads a server by id (scheduled backups know only the id). */
	loadServer?: (serverId: string) => Promise<BackupStorageServer | null>;
	/** Injected clock (tests). */
	now?: () => Date;
	/** Whether the platform sells the add-on (default: catalog and price file). */
	offered?: () => boolean;
	offsiteStatus: OffsiteStatus;
	/** The price row (default: the price file). */
	price?: AddonPrice;
	recordActivity?: typeof logActivity;
	store: BackupStorageStore;
	/** Mirrors the add-on GB onto the server record. */
	writeRecordGb?: (serverId: string, gb: number) => Promise<void>;
}

/** What one server has and uses right now. */
interface Measured {
	allowance: BackupAllowance;
	backups: StoredBackup[];
	limits: RetentionLimits;
	rule: BackupRetentionRule;
	settings: BackupStorageSettings;
	usage: BackupUsage;
}

async function loadServerById(
	serverId: string
): Promise<BackupStorageServer | null> {
	return await GameServer.findById(serverId)
		.select({ planId: 1, trial: 1, userId: 1 })
		.lean<BackupStorageServer>()
		.exec();
}

export class BackupStorageService {
	private readonly deps: BackupStorageDeps;

	constructor(deps: BackupStorageDeps) {
		this.deps = deps;
	}

	private now(): Date {
		return this.deps.now?.() ?? new Date();
	}

	private price(): AddonPrice {
		return this.deps.price ?? backupStoragePrice();
	}

	private offered(): boolean {
		return (
			this.deps.offered?.() ?? backupStorageOffered({ price: this.price() })
		);
	}

	private record(input: Parameters<typeof logActivity>[0]): Promise<void> {
		return (this.deps.recordActivity ?? logActivity)(input);
	}

	/** Kept backups and how long a copy lives, from the plan (trial: none). */
	limits(server: BackupStorageServer): RetentionLimits {
		const plan = getPlan(server.planId);
		if (!plan) {
			return { keptBackups: 0, retentionDays: 0 };
		}
		const limits = serverLimits(plan, server.trial?.active === true);
		return {
			keptBackups: limits.backupSlots,
			retentionDays: limits.backupRetentionDays,
		};
	}

	/** The stored rule when it still fits the plan, else the plan's default. */
	private rule(
		settings: BackupStorageSettings,
		limits: RetentionLimits
	): BackupRetentionRule {
		const stored = settings.retention;
		return stored && retentionRuleProblem(stored, limits) === null
			? stored
			: defaultRetentionRule(limits);
	}

	private async measure(server: BackupStorageServer): Promise<Measured> {
		const serverId = server._id.toString();
		const [settings, backups] = await Promise.all([
			this.deps.store.get(serverId),
			this.deps.backups.list(serverId),
		]);
		const limits = this.limits(server);
		return {
			allowance: backupAllowance({
				extraGb: settings.extraGb,
				keptBackups: limits.keptBackups,
				price: this.price(),
				trial: server.trial?.active === true,
			}),
			backups,
			limits,
			rule: this.rule(settings, limits),
			settings,
			usage: backupUsage(backups),
		};
	}

	/** Offsite copies the rule removes at `now`. */
	private toRemove(
		measured: Measured,
		protect: readonly string[] = []
	): string[] {
		return retentionPlan({
			copies: measured.backups.filter((backup) => backup.remote),
			kept: [...measured.settings.keptBackupIds, ...protect],
			now: this.now().getTime(),
			rule: measured.rule,
		}).remove;
	}

	/** `GET /backup-storage`. */
	async dto(server: BackupStorageServer): Promise<BackupStorageDto> {
		const measured = await this.measure(server);
		const { allowance, settings, usage } = measured;
		const trial = server.trial?.active === true;
		let reason: BackupStorageAddon["reason"] = null;
		if (trial) {
			reason = "trial";
		} else if (!this.offered()) {
			reason = "not_offered";
		}
		const price = this.price();
		const { enabled, reason: offsiteReason } = this.deps.offsiteStatus(
			server,
			usage.offsite.count
		);
		return {
			addon: {
				available: reason === null,
				centsPerGbMonth: price.monthlyCents,
				maxGb: backupStorageMaxGb(price),
				payModes:
					reason === null
						? backupStoragePayModes(this.deps.billing.billingMode)
						: [],
				payWith: settings.extraGb > 0 ? settings.payWith : null,
				reason,
			},
			allowance,
			autoOffsite: settings.autoOffsite,
			full: allowanceFull(allowance, usage),
			keptBackupIds: settings.keptBackupIds,
			offsite: { enabled, reason: offsiteReason },
			retention: measured.rule,
			retentionDays: measured.limits.retentionDays,
			retentionWouldRemove: this.toRemove(measured),
			usage,
		};
	}

	/** Every write route is refused on a trial server. */
	private assertNotTrial(server: BackupStorageServer): void {
		if (server.trial?.active === true) {
			throw conflict(
				"Backup space needs a paid plan. Upgrade the plan first.",
				"addon_not_offered"
			);
		}
	}

	/** Answers `PATCH /backup-storage` (retention rule, automatic offsite copies). */
	async updateSettings(
		server: BackupStorageServer,
		input: UpdateBackupStorageInput,
		userId: string
	): Promise<BackupStorageDto> {
		this.assertNotTrial(server);
		if (input.retention) {
			const problem = retentionRuleProblem(
				input.retention,
				this.limits(server)
			);
			if (problem) {
				throw badRequest(problem);
			}
		}
		const serverId = server._id.toString();
		await this.deps.store.update(serverId, {
			...(input.autoOffsite === undefined
				? {}
				: { autoOffsite: input.autoOffsite }),
			...(input.retention ? { retention: input.retention } : {}),
		});
		await this.record({
			message: "Backup storage settings changed",
			metadata: { ...input },
			serverId,
			type: BACKUP_STORAGE_ACTIVITY,
			userId,
		});
		return await this.dto(server);
	}

	/** Answers `PATCH /backup-storage/backups/:backupId` (mark or unmark "keep"). */
	async setKeep(
		server: BackupStorageServer,
		backupId: string,
		keep: boolean
	): Promise<BackupStorageDto> {
		this.assertNotTrial(server);
		const serverId = server._id.toString();
		const backups = await this.deps.backups.list(serverId);
		if (keep && !backups.some((backup) => backup.id === backupId)) {
			throw notFound("Backup not found");
		}
		await this.deps.store.setKept(serverId, backupId, keep);
		return await this.dto(server);
	}

	/** Answers `PATCH /backup-storage/quantity` (add-on GB and how they are paid). */
	async setQuantity(
		server: BackupStorageServer,
		input: SetBackupStorageQuantityInput,
		userId: string
	): Promise<BackupStorageQuantityResponse> {
		this.assertNotTrial(server);
		const serverId = server._id.toString();
		const payer = { accountId: server.userId, serverId };
		// Security B3: read, pay and save as one change (409 `busy` for a second).
		return await this.deps.billing.exclusive(payer, async () => {
			const settings = await this.deps.store.get(serverId);
			if (input.gb > settings.extraGb && !this.offered()) {
				throw conflict(
					"Extra backup storage is not offered on this platform",
					"addon_not_offered"
				);
			}
			if (input.gb > settings.extraGb) {
				await this.deps.assertCanBuy?.(server.userId);
			}
			if (input.gb < settings.extraGb) {
				await this.assertCopiesFit(server, input.gb);
			}
			const result = await this.deps.billing.change({
				changeNumber: settings.quantityChanges + 1,
				current: settings.payWith,
				fromGb: settings.extraGb,
				payer,
				toGb: input.gb,
				...(input.payWith ? { requested: input.payWith } : {}),
			});
			await saveQuantityOrRevert({
				before: settings,
				gb: input.gb,
				result,
				serverId,
				store: this.deps.store,
				writeRecordGb: this.deps.writeRecordGb ?? writeServerBackupStorageGb,
			});
			return await this.quantityAnswer(server, settings, input, result, userId);
		});
	}

	/** Security B4: the GB may go down only as far as the offsite copies use. */
	private async assertCopiesFit(
		server: BackupStorageServer,
		gb: number
	): Promise<void> {
		const { allowance, usage } = await this.measure(server);
		const lowest = lowestExtraGb(allowance, usage);
		if (gb < lowest) {
			throw conflict(
				backupStorageInUseMessage(lowest, usage),
				"backup_storage_in_use"
			);
		}
	}

	private async quantityAnswer(
		server: BackupStorageServer,
		settings: BackupStorageSettings,
		input: SetBackupStorageQuantityInput,
		result: QuantityChangeResult,
		userId: string
	): Promise<BackupStorageQuantityResponse> {
		const serverId = server._id.toString();
		if (input.gb !== settings.extraGb) {
			await this.record({
				message:
					input.gb === 0
						? "Extra backup storage removed"
						: `Extra backup storage set to ${input.gb} GB`,
				metadata: {
					chargedCents: result.chargedCents,
					fromGb: settings.extraGb,
					payWith: result.payWith,
					refundedCents: result.refundedCents,
					toGb: input.gb,
				},
				serverId,
				type: BACKUP_STORAGE_ACTIVITY,
				userId,
			});
		}
		return {
			chargedCents: result.chargedCents,
			refundedCents: result.refundedCents,
			storage: await this.dto(server),
		};
	}

	/**
	 * Before an offsite copy of `incomingBytes` starts: refuses it (409
	 * `backup_storage_full`, with a `backup.failed` activity entry that
	 * notifies the owner) when it does not fit, counting the copies it
	 * replaces (`freedBytes`). Nothing local is touched.
	 */
	async assertRoom(
		server: BackupStorageServer,
		backupId: string,
		incomingBytes: number,
		freedBytes: number
	): Promise<void> {
		const { allowance, settings, usage } = await this.measure(server);
		const room = offsiteRoom({ allowance, freedBytes, incomingBytes, usage });
		const serverId = server._id.toString();
		if (room.ok) {
			if (settings.fullSince) {
				await this.deps.store.update(serverId, { fullSince: null });
			}
			return;
		}
		// verify-A: the owner is told once per full period, not on every run.
		const repeat = settings.fullSince !== null;
		if (!repeat) {
			await this.deps.store.update(serverId, { fullSince: this.now() });
		}
		const message = backupStorageFullMessage(room);
		await this.record({
			message: `Offsite copy refused. ${message}`,
			metadata: {
				allowedBytes: room.allowedBytes,
				backupId,
				neededBytes: room.neededBytes,
				offsite: true,
				reason: "backup_storage_full",
				...(repeat ? { repeat: true } : {}),
			},
			serverId: server._id.toString(),
			type: "backup.failed",
		});
		throw conflict(message, "backup_storage_full");
	}

	/** Maintenance: one monthly credits renewal pass; GB whose credits ran out go. */
	renewCredits(): Promise<RenewalStep[]> {
		return this.deps.billing.renewDue((subscription) =>
			removeUnpaidQuantity({
				record: this.deps.recordActivity ?? logActivity,
				store: this.deps.store,
				subscription,
				writeRecordGb: this.deps.writeRecordGb ?? writeServerBackupStorageGb,
			})
		);
	}

	/** Backup ids marked "Always keep": slot rotation never removes them. */
	async keptBackupIds(serverId: string): Promise<string[]> {
		return (await this.deps.store.get(serverId)).keptBackupIds;
	}

	async forgetGoneMarks(serverId: string): Promise<void> {
		await dropGoneMarks(this.deps, serverId);
	}

	/** Whether a scheduled backup of this server is copied offsite by itself. */
	async autoOffsite(serverId: string): Promise<boolean> {
		const server = await (this.deps.loadServer ?? loadServerById)(serverId);
		if (!server || this.limits(server).keptBackups < 1) {
			return false;
		}
		return (await this.deps.store.get(serverId)).autoOffsite;
	}

	/**
	 * After an offsite copy completed: removes the copies the retention rule
	 * does not keep (never the newest, never one marked "keep"), through
	 * `removeRemote`. The copy just made (`copiedId`) is kept too, so an older
	 * backup is not removed again at once. Returns the removed ids.
	 */
	async applyRetention(
		server: BackupStorageServer,
		copiedId: string,
		removeRemote: (backupId: string) => Promise<void>
	): Promise<string[]> {
		const measured = await this.measure(server);
		if (measured.limits.keptBackups < 1) {
			return [];
		}
		const removed: string[] = [];
		for (const backupId of this.toRemove(measured, [copiedId])) {
			await removeRemote(backupId);
			removed.push(backupId);
		}
		if (removed.length > 0) {
			await this.record({
				message: `Retention rule removed ${plural(removed.length, "older offsite copy", "older offsite copies")}`,
				metadata: { backupIds: removed, reason: "retention", scope: "remote" },
				serverId: server._id.toString(),
				type: "backup.delete",
			});
		}
		return removed;
	}
}
