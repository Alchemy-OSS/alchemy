import { isAdopted } from "@alchemy/db/adopted";
import type { GameServerDoc } from "@alchemy/db/models/game-server.model";
import type { UpdateServerInputSchema } from "@alchemy/shared/api";
import type { GameDefinition } from "@alchemy/shared/games";
import { hasPermission, type ServerAccess } from "@alchemy/shared/permissions";
import { getPlan, serverLimits } from "@alchemy/shared/plans";
import { formatExtraPortsEnv, validateExtraPorts } from "@alchemy/shared/ports";
import type { z } from "zod";

import { adoptedRefusal } from "../lib/adopted";
import { ApiHttpError, badRequest, conflict, forbidden } from "../lib/errors";
import { subdomainAvailability } from "../services/domains";
import { capacityUnavailable } from "../services/server-rules";
import type { AppDeps } from "../types";

/**
 * The network part of `PATCH /api/servers/:id` (v4): vanity subdomain (F5),
 * public status page (F12), extra ports (F13), SFTP (F9) and the player
 * ports of a complimentary server (`inbound`). Each planner
 * validates its field and records what to write, whether the runtime
 * config changed and whether DNS or the firewall needs a network redeploy.
 */

export type UpdateInput = z.infer<typeof UpdateServerInputSchema>;

export interface NetworkUpdate {
	changes: string[];
	/** The runtime config changed (extra ports, SFTP). */
	configChanged: boolean;
	/** DNS / firewall changed: queue a network redeploy. */
	redeploy: boolean;
	set: Record<string, unknown>;
	unset: Record<string, "">;
}

/**
 * v4 PATCH fields: vanity subdomain (F5), public status (F12), extra ports
 * (F13) and SFTP (F9). Validates and returns what to write and apply.
 */
export async function planNetworkUpdate(
	server: GameServerDoc,
	game: GameDefinition,
	input: UpdateInput,
	config: AppDeps["config"]
): Promise<NetworkUpdate> {
	const out: NetworkUpdate = {
		changes: [],
		configChanged: false,
		redeploy: false,
		set: {},
		unset: {},
	};
	const plan = getPlan(server.planId);
	const limits = plan
		? serverLimits(plan, Boolean(server.trial?.active))
		: null;
	const subdomain = await planSubdomain(out, server, input, config);
	planPublicStatus(out, server, input, subdomain);
	planExtraPorts(out, server, game, input, limits?.maxExtraPorts ?? 0);
	planSftp(out, server, input, limits?.sftp ?? false);
	planInbound(out, server, input);
	// Alchemy did not create an adopted server's DNS or firewall.
	if (out.redeploy && isAdopted(server)) {
		throw adoptedRefusal("change their subdomain, ports or firewall");
	}
	return out;
}

/** F5: claim or release the vanity label; returns the label after the PATCH. */
async function planSubdomain(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput,
	config: AppDeps["config"]
): Promise<string | null> {
	const current = server.subdomain ?? null;
	if (input.subdomain === undefined || input.subdomain === current) {
		return current;
	}
	out.changes.push("subdomain");
	out.redeploy = true;
	if (input.subdomain === null) {
		out.unset.subdomain = "";
		return null;
	}
	if (!config.dnsZone) {
		throw conflict("Subdomains need a platform DNS zone", "domains_disabled");
	}
	const availability = await subdomainAvailability(
		input.subdomain,
		config.dnsZone,
		server._id.toString()
	);
	if (!availability.available) {
		const taken = availability.reason === "taken";
		throw conflict(
			taken ? "That name is already taken" : "That name cannot be used",
			taken ? "subdomain_taken" : "subdomain_invalid"
		);
	}
	out.set.subdomain = availability.label;
	return availability.label;
}

/** F12: the public page needs a label; releasing the label turns it off. */
function planPublicStatus(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput,
	subdomain: string | null
): void {
	if (!input.publicStatus) {
		if (subdomain === null && server.publicStatus?.enabled) {
			out.set["publicStatus.enabled"] = false;
		}
		return;
	}
	if (input.publicStatus.enabled && !subdomain) {
		throw badRequest(
			"Claim a subdomain first: it is the public page's address"
		);
	}
	const next = {
		enabled: input.publicStatus.enabled,
		publicWake: input.publicStatus.publicWake,
		showPlayerNames: input.publicStatus.showPlayerNames,
	};
	const current = {
		enabled: Boolean(server.publicStatus?.enabled),
		publicWake: Boolean(server.publicStatus?.publicWake),
		showPlayerNames: Boolean(server.publicStatus?.showPlayerNames),
	};
	if (JSON.stringify(next) !== JSON.stringify(current)) {
		out.set.publicStatus = next;
		out.changes.push("public status");
	}
}

/**
 * v5 B4/B5: the first extra ports of a server create its "Extras"
 * Firewall (games share one Firewall each, SFTP included), so turning them
 * on is refused (409 `capacity_unavailable`) when one more Firewall would
 * reach the refuse ratio. Changing an existing list adds none.
 */
export async function assertExtraPortsCapacity(
	deps: AppDeps,
	server: GameServerDoc,
	network: NetworkUpdate
): Promise<void> {
	const next = network.set.extraPorts as unknown[] | undefined;
	const adds =
		(server.extraPorts?.length ?? 0) === 0 && (next?.length ?? 0) > 0;
	if (adds && (await deps.capacity.blockingNeeded({ firewalls: 1 }))) {
		throw capacityUnavailable({
			location: server.location,
			planId: server.planId,
			reason: "account_limit",
		});
	}
}

/** F13: validate the full list against the game and the plan. */
function planExtraPorts(
	out: NetworkUpdate,
	server: GameServerDoc,
	game: GameDefinition,
	input: UpdateInput,
	allowed: number
): void {
	if (input.extraPorts === undefined) {
		return;
	}
	const validated = validateExtraPorts(game, input.extraPorts);
	if (!validated.ok) {
		const { ok: _ok, ...details } = validated;
		throw new ApiHttpError(400, "ports_invalid", validated.message, details);
	}
	if (validated.ports.length > allowed) {
		throw new ApiHttpError(
			400,
			"ports_invalid",
			allowed === 0
				? "Extra ports are not available on this plan"
				: `At most ${allowed} extra ports on this plan`,
			{ code: "too_many", message: "Too many extra ports" }
		);
	}
	const before = formatExtraPortsEnv(server.extraPorts ?? []);
	const after = formatExtraPortsEnv(validated.ports);
	const labels = (ports: readonly { label: string }[]) =>
		JSON.stringify(ports.map((port) => port.label));
	if (
		before === after &&
		labels(server.extraPorts ?? []) === labels(validated.ports)
	) {
		return;
	}
	out.set.extraPorts = validated.ports;
	out.changes.push("extra ports");
	out.configChanged = true;
	out.redeploy ||= before !== after;
}

/**
 * Closing a server needs `settings`. Opening one that was closed puts it on
 * the internet, so it is the owner's alone (`delete`, which no member gets).
 */
export function assertCanOpen(
	access: ServerAccess,
	server: Pick<GameServerDoc, "complimentary">,
	input: UpdateInput
): void {
	if (
		input.inbound === "open" &&
		server.complimentary?.inbound === "closed" &&
		!hasPermission(access, "delete")
	) {
		throw forbidden("Only the owner can open this server to players");
	}
}

/**
 * Open or close every player port of a complimentary server: a network job
 * applies it to the running VM. Other servers share their firewall per
 * game, so one of them cannot be closed alone.
 */
function planInbound(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput
): void {
	if (input.inbound === undefined) {
		return;
	}
	if (!server.complimentary) {
		throw conflict(
			"Only a complimentary server can be closed to players",
			"inbound_unavailable"
		);
	}
	const { appliedInbound, inbound } = server.complimentary;
	// Asked again while the firewall does not have it yet: applied once more.
	const applied = inbound === undefined || appliedInbound === inbound;
	if (input.inbound === (inbound ?? "open") && applied) {
		return;
	}
	out.set["complimentary.inbound"] = input.inbound;
	out.changes.push(
		input.inbound === "closed" ? "closed to players" : "opened to players"
	);
	out.redeploy = true;
}

/** F9: the firewall port only follows agents that run the SFTP server. */
function planSftp(
	out: NetworkUpdate,
	server: GameServerDoc,
	input: UpdateInput,
	allowed: boolean
): void {
	if (
		input.sftpEnabled === undefined ||
		input.sftpEnabled === Boolean(server.sftpEnabled)
	) {
		return;
	}
	if (input.sftpEnabled && !allowed) {
		throw conflict("SFTP is not available on this plan", "sftp_unavailable");
	}
	out.set.sftpEnabled = input.sftpEnabled;
	out.changes.push(input.sftpEnabled ? "SFTP enabled" : "SFTP disabled");
	out.configChanged = true;
	out.redeploy ||= (server.agent?.features ?? []).includes("sftp");
}
