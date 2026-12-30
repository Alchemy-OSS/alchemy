import {
	GameServer,
	type GameServerDoc,
	type GameServerFields,
} from "@alchemy/db/models/game-server.model";
import {
	IDEMPOTENCY_HEADER,
	IdempotencyKeySchema,
} from "@alchemy/shared/route-queries";
import type { Context } from "hono";

import { canonicalHash } from "../lib/canonical-hash";
import { badRequest, conflict } from "../lib/errors";
import { waitWithLease } from "../lib/server-action-lock";
import { generateSlug } from "../lib/slug";
import { newServerEventFields } from "../services/account-events";

/**
 * #64: POST /api/servers applies once per user intent.
 *
 * - An optional `Idempotency-Key` header (8 to 128 of `A-Z a-z 0-9 _ - : .`)
 *   is stored on the server it creates; a retry with the same key gets that
 *   server back (200) instead of a second one. A unique index on
 *   `{ userId, idempotencyKey }` backs it in the database. The key stands
 *   for one request: with another body it is refused (409, #89 N2).
 * - Creates of one account run one at a time across every API process, so
 *   two parallel requests cannot both pass the server limit or the stock
 *   check and create two servers.
 */

/** Long enough for the stock checks and the Polar checkout (15 s timeout). */
export const CREATE_LEASE_MS = 45_000;

function readIdempotencyKey(header: string | undefined): string | null {
	const key = header?.trim();
	if (!key) {
		return null;
	}
	if (!IdempotencyKeySchema.safeParse(key).success) {
		throw badRequest(
			"Idempotency-Key must be 8 to 128 letters, digits, '_', '-', ':' or '.'"
		);
	}
	return key;
}

/** A create request's key and body hash, as stored on its server. */
export interface CreateIntent {
	idempotencyHash: string;
	idempotencyKey: string;
}

/** The key of a create request with its body's hash; null without a key. */
export async function readCreateIntent(
	c: Context
): Promise<CreateIntent | null> {
	const idempotencyKey = readIdempotencyKey(c.req.header(IDEMPOTENCY_HEADER));
	if (!idempotencyKey) {
		return null;
	}
	// Hono keeps the body it read: the route still parses it after this.
	const text = await c.req.text();
	let body: unknown = text;
	try {
		body = JSON.parse(text);
	} catch {
		// Not JSON: hashed as it is; the route refuses it.
	}
	return { idempotencyHash: canonicalHash(body), idempotencyKey };
}

/**
 * The server an earlier request with this key created, if any. Throws 409
 * `idempotency_conflict` when that request had another body. A server from
 * before the hash was stored answers its key as it did.
 */
export async function createdWithKey(
	userId: string,
	intent: CreateIntent | null
): Promise<GameServerDoc | null> {
	if (!intent) {
		return null;
	}
	const { idempotencyHash, idempotencyKey } = intent;
	const created = await GameServer.findOne({ idempotencyKey, userId }).exec();
	if (created?.idempotencyHash && created.idempotencyHash !== idempotencyHash) {
		throw conflict(
			"This idempotency key was used with a different request",
			"idempotency_conflict"
		);
	}
	return created;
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
				...(fields.userId ? newServerEventFields(fields.userId) : {}),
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
