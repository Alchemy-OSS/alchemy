import type { AddonPayWith } from "@alchemy/shared/addon-catalog";
import {
	type BackupRetentionRule,
	BackupRetentionRuleSchema,
	retentionRuleProblem,
} from "@alchemy/shared/backup-retention";
import {
	type BackupStorageAddon,
	type BackupStorageDto,
	BYTES_PER_GB,
	backupStorageInUseMessage,
	formatBackupGb,
	lowestExtraGb,
} from "@alchemy/shared/backup-storage";
import { formatCents } from "@alchemy/shared/plans";
import { plural } from "@alchemy/shared/plural";

import { panelKeys } from "@/lib/panel/queries";

/**
 * Pure helpers of the backup space card in the Backups tab (add-on
 * `backup-storage`): usage lines, the retention form and the extra GB
 * dialog. Rules and the contract live in `@alchemy/shared/backup-storage`
 * and `@alchemy/shared/backup-retention`.
 */

/** Nested under the backups key, so refreshing backups refreshes it too. */
export const backupStorageKey = (serverId: string) =>
	[...panelKeys.backups(serverId), "storage"] as const;

export interface UsageView {
	/** "Your plan includes 10 GB, plus 20 GB you added." */
	allowanceLabel: string;
	keptLabel: string;
	localLabel: string;
	offsiteLabel: string;
	/** Null when the GB are not limited (no meter). */
	offsitePercent: number | null;
}

/** The usage lines of the card. */
export function usageView(dto: BackupStorageDto): UsageView {
	const { allowance, usage } = dto;
	const used = formatBackupGb(usage.offsite.bytes);
	const total = allowance.totalGb;
	let offsitePercent: number | null = null;
	if (total !== null) {
		const allowed = total * BYTES_PER_GB;
		if (allowed > 0) {
			offsitePercent = (usage.offsite.bytes / allowed) * 100;
		} else {
			offsitePercent = usage.offsite.bytes > 0 ? 100 : 0;
		}
	}
	let allowanceLabel =
		"Offsite copies are limited by the number of backups your plan keeps.";
	if (allowance.includedGb !== null) {
		allowanceLabel =
			allowance.extraGb > 0
				? `Your plan includes ${allowance.includedGb} GB, plus ${allowance.extraGb} GB you added.`
				: `Your plan includes ${allowance.includedGb} GB.`;
	}
	return {
		allowanceLabel,
		keptLabel: `${usage.offsite.count} of ${plural(allowance.keptBackups, "kept backup", "kept backups")}`,
		localLabel: `${formatBackupGb(usage.local.bytes)} in ${plural(usage.local.count, "local backup", "local backups")} on the server's own disk`,
		offsiteLabel:
			total === null
				? `${used} used by offsite copies`
				: `${used} of ${total} GB used by offsite copies`,
		offsitePercent,
	};
}

/**
 * Why extra backup space cannot be bought on this server, in plain words;
 * null when there is nothing to tell (a platform that does not sell it
 * says nothing about it).
 */
export function addonUnavailableText(
	reason: BackupStorageAddon["reason"]
): string | null {
	return reason === "trial"
		? "Extra backup space needs a paid plan. Upgrade the plan first."
		: null;
}

// ---------------------------------------------------------------------------
// Retention form
// ---------------------------------------------------------------------------

export const RETENTION_KIND_LABELS: Record<
	BackupRetentionRule["kind"],
	string
> = {
	"daily-weekly": "Keep one a day and one a week",
	"keep-last": "Keep the newest backups",
};

/** The form keeps what the owner types as text. */
export interface RetentionDraft {
	count: string;
	dailyDays: string;
	kind: BackupRetentionRule["kind"];
	weeklyWeeks: string;
}

/** The draft of a stored rule (the other kind's fields get sensible starts). */
export function retentionDraft(
	rule: BackupRetentionRule,
	keptBackups: number
): RetentionDraft {
	if (rule.kind === "keep-last") {
		return {
			count: String(rule.count),
			dailyDays: "7",
			kind: rule.kind,
			weeklyWeeks: "0",
		};
	}
	return {
		count: String(Math.max(1, keptBackups)),
		dailyDays: String(rule.dailyDays),
		kind: rule.kind,
		weeklyWeeks: String(rule.weeklyWeeks),
	};
}

const WHOLE_NUMBER = /^\d+$/;

function whole(text: string): number | null {
	const trimmed = text.trim();
	return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null;
}

/**
 * What no rule removes, and what the plan removes all the same: its offsite
 * lifetime (`retentionDays`, 0 for no end) ignores "keep" marks (#190).
 */
export function retentionNote(retentionDays: number): string {
	const rule =
		"This rule never removes the newest copy or copies you mark to keep.";
	return retentionDays > 0
		? `${rule} Your plan still removes every offsite copy after ${plural(retentionDays, "day", "days")}, also the copies you keep.`
		: rule;
}

export type RetentionDraftResult =
	| { ok: true; rule: BackupRetentionRule }
	| { message: string; ok: false };

/** The rule of a draft, or why it does not fit the plan. */
export function ruleFromDraft(
	draft: RetentionDraft,
	limits: { keptBackups: number; retentionDays: number }
): RetentionDraftResult {
	const candidate =
		draft.kind === "keep-last"
			? { count: whole(draft.count), kind: draft.kind }
			: {
					dailyDays: whole(draft.dailyDays),
					kind: draft.kind,
					weeklyWeeks: whole(draft.weeklyWeeks),
				};
	const parsed = BackupRetentionRuleSchema.safeParse(candidate);
	if (!parsed.success) {
		return {
			message:
				draft.kind === "keep-last"
					? `Enter how many backups to keep, from 1 to ${Math.max(1, limits.keptBackups)}.`
					: "Enter at least 1 day, and 0 or more weeks.",
			ok: false,
		};
	}
	const problem = retentionRuleProblem(parsed.data, limits);
	return problem
		? { message: `${problem}.`, ok: false }
		: { ok: true, rule: parsed.data };
}

// ---------------------------------------------------------------------------
// Extra GB dialog
// ---------------------------------------------------------------------------

export const PAY_WITH_LABELS: Record<AddonPayWith, string> = {
	credits: "With credits",
	plan: "With my plan",
};

/** A backup storage answer that sells extra GB (the add-on is released). */
export type SellableBackupStorage = BackupStorageDto & {
	addon: BackupStorageAddon;
};

/** The answer when it sells extra GB, else null (add-on not released). */
export function sellableStorage(
	dto: BackupStorageDto
): SellableBackupStorage | null {
	return dto.addon ? { ...dto, addon: dto.addon } : null;
}

/** The way of paying the dialog starts with. */
export function initialPayWith(
	dto: SellableBackupStorage
): AddonPayWith | null {
	return dto.addon.payWith ?? dto.addon.payModes[0] ?? null;
}

/** Why the typed GB cannot be saved, or null. */
export function quantityProblem(
	dto: SellableBackupStorage,
	text: string,
	payWith: AddonPayWith | null
): string | null {
	const gb = whole(text);
	if (gb === null) {
		return "Enter a whole number of GB.";
	}
	if (dto.addon.maxGb !== null && gb > dto.addon.maxGb) {
		return `At most ${dto.addon.maxGb} GB can be added to one server.`;
	}
	const lowest = lowestExtraGb(dto.allowance, dto.usage);
	if (gb < dto.allowance.extraGb && gb < lowest) {
		return backupStorageInUseMessage(lowest, dto.usage);
	}
	const starting = dto.allowance.extraGb === 0 && gb > 0;
	if (starting && dto.addon.payModes.length > 0 && payWith === null) {
		return "Choose how to pay.";
	}
	return null;
}

/** One sentence about what the typed GB cost, or null when it cannot be read. */
export function quantityPreview(
	dto: SellableBackupStorage,
	text: string
): string | null {
	const gb = whole(text);
	if (gb === null) {
		return null;
	}
	if (gb === 0) {
		return dto.allowance.extraGb > 0
			? "Your extra backup space is removed. New copies must fit what your plan includes."
			: "No extra backup space.";
	}
	const included = dto.allowance.includedGb ?? 0;
	const total = `${included + gb} GB of backup space in total`;
	if (dto.addon.payModes.length === 0) {
		return `${gb} GB of extra backup space, ${total}.`;
	}
	const monthly = formatCents(gb * dto.addon.centsPerGbMonth);
	return `${gb} GB of extra backup space for ${monthly} a month, ${total}. A change counts from the minute you save it.`;
}
