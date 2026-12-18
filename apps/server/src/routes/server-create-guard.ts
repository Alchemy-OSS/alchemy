import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import { badRequest, conflict } from "../lib/errors";
import { waitWithLease } from "../lib/server-action-lock";
import { generateSlug } from "../lib/slug";

/**
 * #64: POST /api/servers applies once per user intent.
 *
 * - An optional `Idempotency-Key` header (8 to 128 of `A-Z a-z 0-9 _ - : .`)
 *   is stored on the server it creates; a retry with the same key gets that
 *   server back (200) instead of a second one. A unique index on
 *   `{ userId, idempotencyKey }` backs it in the database.
 * - Creates of one account run one at a time across every API process, so
 *   two parallel requests cannot both pass the server limit or the stock
 *   check and create two servers.
 */
const IDEMPOTENCY_KEY = /^[\w:.-]{8,128}$/;

/** Long enough for the stock checks and the Polar checkout (15 s timeout). */
export const CREATE_LEASE_MS = 45_000;

export function readIdempotencyKey(header: string | undefined): string | null {
	const key = header?.trim();
	if (!key) {
		return null;
	}
	if (!IDEMPOTENCY_KEY.test(key)) {
		throw badRequest(
			"Idempotency-Key must be 8 to 128 letters, digits, '_', '-', ':' or '.'"
		);
	}
	return key;
}

/** The server an earlier request with this key created, if any. */
export async function createdWithKey(
	userId: string,
	key: string | null
): Promise<GameServerDoc | null> {
	if (!key) {
		return null;
	}
	return await GameServer.findOne({ idempotencyKey: key, userId }).exec();
}

export function oneCreateAtATime<T>(
	userId: string,
	run: () => Promise<T>
): Promise<T> {
	return waitWithLease(`server-create:${userId}`, CREATE_LEASE_MS, run);
}

const MAX_SLUG_ATTEMPTS = 5;

/** Insert a server, retrying on (unlikely) slug collisions. */
export async function insertWithUniqueSlug(
	fields: Omit<
		Partial<GameServerFields>,
		"autoHibernate" | "autoWake" | "billing" | "slug" | "variables"
	> & {
		autoHibernate?: GameServerFields["autoHibernate"] | undefined;
		autoWake: { enabled: boolean };
		billing: {
			mode: GameServerFields["billing"]["mode"];
		};
		gameId: GameServerFields["gameId"];
		variables: Record<string, string>;
	}
): Promise<GameServerDoc> {
	for (let attempt = 0; attempt < MAX_SLUG_ATTEMPTS; attempt += 1) {
		try {
			const { autoHibernate, ...rest } = fields;
			return await GameServer.create({
				...rest,
				...(autoHibernate ? { autoHibernate } : {}),
				slug: generateSlug(fields.gameId),
			});
		} catch (error) {
			const duplicate = error as {
				code?: number;
				keyPattern?: Record<string, unknown>;
			};
			if (duplicate.code !== 11_000) {
				throw error;
			}
			// #64: the same create key won a race; never a second server.
			if (duplicate.keyPattern?.idempotencyKey !== undefined) {
				throw conflict(
					"A server was already created with this Idempotency-Key",
					"idempotency_key_used"
				);
			}
		}
	}
	throw conflict("Could not allocate a unique server address, please retry");
}
