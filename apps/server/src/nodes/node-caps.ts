import { randomUUID } from "node:crypto";

import { Node } from "@alchemy/db/models/node.model";
import {
	acquirePlatformLock,
	releasePlatformLock,
} from "@alchemy/db/models/platform-lock.model";
import { NODE_API_ERRORS, NODE_LIVE_STATUSES } from "@alchemy/shared/nodes";

import { maxLiveOf, type NodeApiConfig } from "../config-nodes";
import { conflict, serviceUnavailable } from "../lib/errors";
import { sleep } from "../lib/sleep";
import type { NodeProvisioner } from "./node-provider";

/**
 * The caps on live nodes (every status but released): per service
 * (`NODE_API_MAX_LIVE`), per account of a service
 * (`NODE_API_MAX_PER_ACCOUNT`) and per provider, every service together
 * (Azure: `AZURE_MAX_NODES`). The count and the insert of the new node run
 * under one lease shared by every API process, so two requests at once
 * cannot both take the last place.
 */

/** The lease every node request takes while it counts and inserts. */
export const NODE_ADMISSION_LOCK = "node-admission";
/** How long a stopped process can hold the lease before another takes it over. */
const LEASE_MS = 30_000;
/** How long a request waits for the lease (other requests hold it for a few reads and one insert). */
const WAIT_MS = 10_000;
const POLL_MS = 25;

export interface CapScope {
	accountId: string;
	provider: Pick<NodeProvisioner, "maxLive" | "name">;
	service: string;
}

const live = (filter: Record<string, unknown>): Promise<number> =>
	Node.countDocuments({
		...filter,
		status: { $in: NODE_LIVE_STATUSES },
	}).exec();

/** 409 past the service's cap, the provider's, then the account's. */
export async function assertNodeCaps(
	api: NodeApiConfig,
	scope: CapScope
): Promise<void> {
	const { accountId, provider, service } = scope;
	const serviceMax = maxLiveOf(api, service);
	const serviceLive = await live({ service });
	if (serviceLive >= serviceMax) {
		throw conflict(
			`The service already has ${serviceLive} live nodes (limit ${serviceMax})`,
			NODE_API_ERRORS.serviceCapReached
		);
	}
	if (provider.maxLive !== undefined) {
		const providerLive = await live({ provider: provider.name });
		if (providerLive >= provider.maxLive) {
			throw conflict(
				`Provider ${provider.name} already has ${providerLive} live nodes (limit ${provider.maxLive}, every service together)`,
				NODE_API_ERRORS.serviceCapReached
			);
		}
	}
	const accountLive = await live({ accountId, service });
	if (accountLive >= api.maxPerAccount) {
		throw conflict(
			`Account ${accountId} already has ${accountLive} nodes (limit ${api.maxPerAccount}); release one first`,
			NODE_API_ERRORS.capReached
		);
	}
}

/**
 * Run `insert` once the caps allow one more live node, with the count and
 * the insert under {@link NODE_ADMISSION_LOCK}. 503 when the lease cannot
 * be had in time (the request is safe to send again with its key).
 */
export async function admitUnderCaps<T>(
	api: NodeApiConfig,
	scope: CapScope,
	insert: () => Promise<T>
): Promise<T> {
	const holder = randomUUID();
	const deadline = Date.now() + WAIT_MS;
	while (!(await acquirePlatformLock(NODE_ADMISSION_LOCK, holder, LEASE_MS))) {
		if (Date.now() >= deadline) {
			throw serviceUnavailable(
				"Node requests are busy; send the request again with the same Idempotency-Key"
			);
		}
		await sleep(POLL_MS);
	}
	try {
		await assertNodeCaps(api, scope);
		return await insert();
	} finally {
		await releasePlatformLock(NODE_ADMISSION_LOCK, holder);
	}
}
