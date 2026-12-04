import type { CustomDomainFields } from "@alchemy/db/models/game-server.model";
import type { ServerStatus } from "@alchemy/shared/api";
import {
	type CustomDomainStatus,
	txtRecordsMatch,
	verificationRecordName,
} from "@alchemy/shared/domains";
import type { SiteUnavailableReason } from "@alchemy/shared/sites";

import type { SiteBlockContext } from "../sites/markdown";
import type { DomainResolver } from "./domains";
import type { SiteServerView } from "./sites-repo";

/** Server statuses whose site is shown. Unpaid, suspended and deleted servers have none. */
const LIVE_SERVER_STATUSES: ReadonlySet<ServerStatus> = new Set<ServerStatus>([
	"queued",
	"provisioning",
	"installing",
	"active",
	"hibernating",
	"hibernated",
	"waking",
	"unreachable",
	"error",
]);

/** Why a server cannot have (or show) a site; null when it can. */
export function siteServerProblem(
	server: Pick<SiteServerView, "status" | "suspendedAt" | "trialActive">
): Exclude<SiteUnavailableReason, "not_configured"> | null {
	if (server.trialActive) {
		return "plan_required";
	}
	if (!LIVE_SERVER_STATUSES.has(server.status) || server.suspendedAt) {
		return "server_inactive";
	}
	return null;
}

/** What visitors are told about the game server. */
export function serverState(
	server: Pick<SiteServerView, "powerState" | "status">
): SiteBlockContext["server"]["state"] {
	if (server.status === "hibernated" || server.status === "hibernating") {
		return "asleep";
	}
	if (server.status === "active" && server.powerState === "running") {
		return "online";
	}
	if (
		server.status === "waking" ||
		(server.status === "active" &&
			(server.powerState === "starting" || server.powerState === "installing"))
	) {
		return "starting";
	}
	return "offline";
}

const HOST_PORT = /:\d{1,5}$/;
const HOST_CHARS = /^[a-z0-9.-]{1,253}$/;
const TRAILING_DOT = /\.$/;

/**
 * The host of a request's `Host` header: lowercase, without a port or a
 * trailing dot. Null for anything that is not a plain host name.
 */
export function normalizeHostHeader(
	raw: string | null | undefined
): string | null {
	if (!raw) {
		return null;
	}
	const host = raw
		.trim()
		.toLowerCase()
		.replace(HOST_PORT, "")
		.replace(TRAILING_DOT, "");
	return HOST_CHARS.test(host) ? host : null;
}

const DNS_MISSING = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

function dnsProblem(error: unknown, kind: string): string {
	const code = (error as { code?: unknown } | null)?.code;
	return typeof code === "string" && DNS_MISSING.has(code)
		? `No ${kind} record found yet`
		: `The ${kind} lookup failed, try again in a minute`;
}

const lowerNoDot = (name: string): string =>
	name.toLowerCase().replace(TRAILING_DOT, "");

/**
 * Check a site's custom domain. The TXT record proves the customer owns
 * the domain; the host must then point at the site: a CNAME to the site's
 * platform address, or the same address as it (for DNS providers that
 * flatten the CNAME on a bare domain).
 */
export async function checkSiteDomain(
	resolver: DomainResolver,
	target: string,
	domain: Pick<CustomDomainFields, "host" | "verifyToken">
): Promise<{ error: string | null; status: CustomDomainStatus }> {
	let txt: string[][] = [];
	try {
		txt = await resolver.resolveTxt(verificationRecordName(domain.host));
	} catch (error) {
		return { error: dnsProblem(error, "TXT"), status: "pending" };
	}
	if (!txtRecordsMatch(txt, domain.verifyToken)) {
		return {
			error: "The TXT record does not contain the verification value yet",
			status: "pending",
		};
	}
	try {
		const cnames = await resolver.resolveCname(domain.host);
		if (cnames.some((name) => lowerNoDot(name) === target)) {
			return { error: null, status: "verified" };
		}
	} catch {
		// No CNAME: the same address as the site is fine too.
	}
	try {
		const [own, site] = await Promise.all([
			resolver.resolve4(domain.host),
			resolver.resolve4(target),
		]);
		if (own.some((address) => site.includes(address))) {
			return { error: null, status: "verified" };
		}
	} catch {
		// Falls through to the guidance below.
	}
	return {
		error: `${domain.host} must be a CNAME to ${target}`,
		status: "misconfigured",
	};
}
