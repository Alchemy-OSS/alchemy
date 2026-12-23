import { formatRecoveryCode } from "@alchemy/db/staff-store";
import type { GenericEndpointContext } from "better-auth";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { z } from "zod";

/**
 * The backup codes Better Auth's two-factor plugin keeps for an account with
 * an authenticator, read and changed the way the plugin does it itself.
 */

interface TwoFactorRow {
	backupCodes: string;
	id: string;
	secret: string;
}

const BackupCodesSchema = z.array(z.string());

export function findTwoFactor(ctx: GenericEndpointContext, userId: string) {
	return ctx.context.adapter.findOne<TwoFactorRow>({
		model: "twoFactor",
		where: [{ field: "userId", value: userId }],
	});
}

/** Better Auth's backup codes of a user; null when they cannot be read. */
async function readBackupCodes(
	ctx: GenericEndpointContext,
	row: TwoFactorRow | null
): Promise<string[] | null> {
	if (!row?.backupCodes) {
		return null;
	}
	try {
		const text = await symmetricDecrypt({
			data: row.backupCodes,
			key: ctx.context.secretConfig,
		});
		return BackupCodesSchema.parse(JSON.parse(text));
	} catch {
		return null;
	}
}

export async function backupCodes(
	ctx: GenericEndpointContext,
	row: TwoFactorRow | null
): Promise<string[]> {
	return (await readBackupCodes(ctx, row)) ?? [];
}

/**
 * Store what `change` makes of a user's backup codes, unless another request
 * changed them meanwhile. False when nothing was stored.
 */
async function changeBackupCodes(
	ctx: GenericEndpointContext,
	userId: string,
	change: (codes: string[]) => string[] | null
): Promise<boolean> {
	const row = await findTwoFactor(ctx, userId);
	const codes = await readBackupCodes(ctx, row);
	const next = codes && change(codes);
	if (!(row && next)) {
		return false;
	}
	const updated = await ctx.context.adapter.incrementOne<TwoFactorRow>({
		increment: {},
		model: "twoFactor",
		set: {
			backupCodes: await symmetricEncrypt({
				data: JSON.stringify(next),
				key: ctx.context.secretConfig,
			}),
		},
		where: [
			{ field: "id", value: row.id },
			{ field: "backupCodes", value: row.backupCodes },
		],
	});
	return updated !== null;
}

/** Use up one of the backup codes, once even in parallel. */
export function takeBackupCode(
	ctx: GenericEndpointContext,
	userId: string,
	code: string
): Promise<boolean> {
	return changeBackupCodes(ctx, userId, (codes) =>
		codes.includes(code) ? codes.filter((item) => item !== code) : null
	);
}

export function addBackupCode(
	ctx: GenericEndpointContext,
	userId: string,
	code: string
): Promise<boolean> {
	return changeBackupCodes(ctx, userId, (codes) => [...codes, code]);
}

/** Drop the recovery codes a sign-in left here: a new set replaces them. */
export function dropRecoveryCodes(
	ctx: GenericEndpointContext,
	userId: string
): Promise<boolean> {
	return changeBackupCodes(ctx, userId, (codes) => {
		const kept = codes.filter((code) => formatRecoveryCode(code) !== code);
		return kept.length < codes.length ? kept : null;
	});
}
