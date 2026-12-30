import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import {
	CreateDatabaseInputSchema,
	LoadDatabaseDumpInputSchema,
	UpdateDatabaseInputSchema,
} from "@alchemy/shared/databases";
import { Hono } from "hono";

import { tooManyRequests } from "../lib/errors";
import { createLogger } from "../lib/logger";
import { billingOrPreview } from "../lib/preview";
import { TokenBucketLimiter } from "../lib/rate-limit";
import { extendRequestTimeout } from "../lib/request-timeout";
import { readJson } from "../lib/validate";
import { offPlatform } from "../provisioner/drivers/admin-router";
import { assertPermission, serverFor } from "../services/access";
import { logActivity } from "../services/activity";
import {
	type DatabaseRecordStore,
	type DatabaseServerRef,
	DatabaseService,
} from "../services/databases";
import { databasesBilling } from "../services/databases-billing";
import { mongoDatabaseStore } from "../services/databases-store";
import { requireUser } from "../services/session";
import type { AppDeps, AppEnv } from "../types";

/** Database changes one user may make: a burst of 30, refilled over an hour. */
const WRITES_PER_HOUR = 30;
/** A first create pulls the engine image and waits for it to answer. */
const CREATE_TIMEOUT_MS = 15 * 60_000;
/** Loading a dump streams it into the engine. */
const LOAD_DUMP_TIMEOUT_MS = 60 * 60_000;

function serverRef(
	server: GameServerDoc,
	config: AppDeps["config"]
): DatabaseServerRef {
	return {
		id: server._id.toString(),
		// Complimentary and adopted servers have a real machine whatever
		// the platform's own driver is.
		simulated: config.provisionerDriver === "local" && !offPlatform(server),
		status: server.status,
		trial: server.trial?.active === true,
	};
}

/**
 * Databases add-on: a MySQL (MariaDB), PostgreSQL or Redis database beside
 * the game, on the server's own VM. Managing needs `settings`; create and
 * delete change what the owner pays, so they need `billing` on top.
 */
export function createDatabaseRoutes(
	deps: AppDeps,
	options: { store?: DatabaseRecordStore } = {}
) {
	const { config, hub } = deps;
	const service = new DatabaseService({
		activity: logActivity,
		agent: {
			call: (serverId, method, params) =>
				hub.call(serverId, method, params, {
					timeoutMs:
						method === "database.loadDump"
							? LOAD_DUMP_TIMEOUT_MS
							: CREATE_TIMEOUT_MS,
				}),
			hasFeature: (serverId, feature) => hub.hasFeature(serverId, feature),
			isConnected: (serverId) => hub.isConnected(serverId),
		},
		billing: () => billingOrPreview(config, databasesBilling()),
		log: createLogger("databases"),
		store: options.store ?? mongoDatabaseStore,
	});
	const writes = new TokenBucketLimiter({
		capacity: WRITES_PER_HOUR,
		refillPerSecond: WRITES_PER_HOUR / 3600,
	});
	const limitWrites = (userId: string) => {
		const wait = writes.take(userId);
		if (wait > 0) {
			throw tooManyRequests(wait);
		}
	};

	const app = new Hono<AppEnv>();
	app.use("*", requireUser(deps));

	app.get("/:id/databases", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(await service.list(serverRef(server, config)));
	});

	app.post("/:id/databases", async (c) => {
		const { access, server } = await serverFor(c, "settings");
		assertPermission(access, "billing");
		limitWrites(c.var.user.id);
		const input = await readJson(c, CreateDatabaseInputSchema);
		extendRequestTimeout(c, CREATE_TIMEOUT_MS);
		const created = await service.create(
			serverRef(server, config),
			input,
			c.var.user.id
		);
		// The answer holds a password: it must never be cached.
		c.header("Cache-Control", "no-store");
		return c.json(created, 201);
	});

	app.get("/:id/databases/:databaseId", async (c) => {
		const { server } = await serverFor(c, "settings");
		return c.json(
			await service.get(serverRef(server, config), c.req.param("databaseId"))
		);
	});

	app.patch("/:id/databases/:databaseId", async (c) => {
		const { server } = await serverFor(c, "settings");
		limitWrites(c.var.user.id);
		const input = await readJson(c, UpdateDatabaseInputSchema);
		return c.json(
			await service.update(
				serverRef(server, config),
				c.req.param("databaseId"),
				input,
				c.var.user.id
			)
		);
	});

	app.delete("/:id/databases/:databaseId", async (c) => {
		const { access, server } = await serverFor(c, "settings");
		assertPermission(access, "billing");
		limitWrites(c.var.user.id);
		extendRequestTimeout(c, CREATE_TIMEOUT_MS);
		return c.json(
			await service.remove(
				serverRef(server, config),
				c.req.param("databaseId"),
				c.var.user.id
			)
		);
	});

	app.post("/:id/databases/:databaseId/rotate-password", async (c) => {
		const { server } = await serverFor(c, "settings");
		limitWrites(c.var.user.id);
		extendRequestTimeout(c, CREATE_TIMEOUT_MS);
		const rotated = await service.rotatePassword(
			serverRef(server, config),
			c.req.param("databaseId"),
			c.var.user.id
		);
		// The answer holds a password: it must never be cached.
		c.header("Cache-Control", "no-store");
		return c.json(rotated);
	});

	app.post("/:id/databases/:databaseId/load-dump", async (c) => {
		const { server } = await serverFor(c, "settings");
		limitWrites(c.var.user.id);
		const input = await readJson(c, LoadDatabaseDumpInputSchema);
		extendRequestTimeout(c, LOAD_DUMP_TIMEOUT_MS);
		return c.json(
			await service.loadDump(
				serverRef(server, config),
				c.req.param("databaseId"),
				input,
				c.var.user.id
			)
		);
	});

	return app;
}
