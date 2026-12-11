import {
	NODE_HTTPS_ACME_CA_PATTERN,
	NODE_HTTPS_DOMAIN_PATTERN,
	NODE_HTTPS_EMAIL_PATTERN,
	NODE_HTTPS_PEM_MAX_CHARS,
	NODE_HTTPS_TLS_MODES,
	type NodeHttpsTls,
} from "@alchemy/shared/node-https";
import { NODE_IMAGE_PATTERN } from "@alchemy/shared/node-image";
import { IPV4_CIDR } from "@alchemy/shared/nodes";

import {
	checkEnv as check,
	splitList,
	envText as text,
	truthy,
} from "./config-values";

/**
 * HTTPS names of requested nodes (`NODE_HTTPS_*`). Off by default twice:
 * without `NODE_HTTPS_DOMAIN` nothing here exists (no name, no DNS call,
 * no front), and with it only a node whose request says `https: true` is
 * served on `https://<id>.<domain>`. For such a node the control plane
 * keeps a DNS record (Cloudflare, when the token and zone are set;
 * otherwise the operator's own wildcard or records), its provider opens
 * 443 to `NODE_HTTPS_SOURCES` where the provider keeps the node's
 * firewall (with `AZURE_NODE_NSG=subnet` the operator's subnet NSG
 * decides, and nothing here waits for a rule), and its agent runs a
 * reverse proxy container that terminates TLS and forwards to the
 * workload.
 *
 * The DNS and TLS design is the operator's, in three settings:
 * - `NODE_HTTPS_TLS=acme` (default): DNS-only records, each node gets its
 *   own certificate from an ACME CA (TLS-ALPN challenge on 443 alone:
 *   port 80 is never used, there is no HTTP challenge and no redirect
 *   listener). 443 is therefore open to the internet, so the workload
 *   behind the front must ask for its own credentials on every route. No
 *   certificate secret exists anywhere but on the node it belongs to.
 * - `NODE_HTTPS_TLS=provided` with `NODE_HTTPS_CERT` and `NODE_HTTPS_KEY`:
 *   the operator's certificate (a Cloudflare Origin CA wildcard behind
 *   proxied records, or a public wildcard) on every node. One private key
 *   on every node means one compromised node can serve as any other, so
 *   it also takes the explicit `NODE_HTTPS_SHARED_CERT=1`; `acme` and
 *   `internal` give each node a key of its own.
 * - `NODE_HTTPS_TLS=internal`: a self-signed certificate on the node, for a
 *   proxy in front that does not verify its origin (Cloudflare "Full").
 * Every name is listed here, in one place; the self-hosting docs
 * (configuration, "Node HTTPS names") describe them.
 */

export const NODE_HTTPS_ENV = {
	acmeCa: "NODE_HTTPS_ACME_CA",
	acmeEmail: "NODE_HTTPS_ACME_EMAIL",
	cert: "NODE_HTTPS_CERT",
	cloudflareProxied: "NODE_HTTPS_CLOUDFLARE_PROXIED",
	cloudflareToken: "NODE_HTTPS_CLOUDFLARE_TOKEN",
	cloudflareZoneId: "NODE_HTTPS_CLOUDFLARE_ZONE_ID",
	corsOrigins: "NODE_HTTPS_CORS_ORIGINS",
	domain: "NODE_HTTPS_DOMAIN",
	key: "NODE_HTTPS_KEY",
	proxyImage: "NODE_HTTPS_PROXY_IMAGE",
	sharedCert: "NODE_HTTPS_SHARED_CERT",
	sources: "NODE_HTTPS_SOURCES",
	tls: "NODE_HTTPS_TLS",
} as const;

/** "Anyone on the internet" as a source of the HTTPS port. */
export const INTERNET_CIDR = "0.0.0.0/0";
/**
 * Default of `NODE_HTTPS_PROXY_IMAGE`: the official Caddy 2.11.9 image
 * (multi-arch index, so x64 and Arm64 nodes pull the same reference).
 */
export const DEFAULT_NODE_HTTPS_PROXY_IMAGE =
	"docker.io/library/caddy@sha256:4851e54a46b206517c574821bb5cc67f170d2156041e9fbc4c9193b45e84a75b";

export interface NodeHttpsConfig {
	/** ACME directory URL (`acme` only); null: the proxy's default, Let's Encrypt production. */
	acmeCa: string | null;
	/** Contact address of the nodes' ACME accounts; null: none. */
	acmeEmail: string | null;
	/** The operator's certificate and key in PEM (`provided` only). */
	cert: { certPem: string; keyPem: string } | null;
	/** Cloudflare DNS the control plane keeps the records in; null: the operator's own DNS. */
	cloudflare: { proxied: boolean; token: string; zoneId: string } | null;
	/** Browser origins the workload allows (its CORS env), comma separated; null: not set. */
	corsOrigins: string | null;
	/** Nodes are named `<id>.<domain>`. */
	domain: string;
	/** The reverse proxy's image, pinned by digest. */
	proxyImage: string;
	/** IPv4 CIDRs 443 is open to ({@link INTERNET_CIDR}: everyone). */
	sources: readonly string[];
	tls: NodeHttpsTls;
}

const CLOUDFLARE_ZONE_ID = /^[0-9a-f]{32}$/;
/** A browser origin: scheme and host, an optional port, nothing after. */
const HTTPS_ORIGIN =
	/^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/;
const BASE64 = /^[A-Za-z0-9+/=\s]+$/;
const CERT_PEM =
	/^(?:-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+/=\n]+\n-----END CERTIFICATE-----\n?)+$/;
const KEY_PEM =
	/^-----BEGIN ((?:EC |RSA )?PRIVATE KEY)-----\n[A-Za-z0-9+/=\n]+\n-----END \1-----\n?$/;

/** A PEM document from its base64 env value (one line in the environment); null when it is not one. */
function pemFrom(value: string, shape: RegExp): string | null {
	if (!BASE64.test(value)) {
		return null;
	}
	const pem = Buffer.from(value, "base64")
		.toString("utf8")
		.replace(/\r\n/g, "\n")
		.trim();
	return shape.test(pem) ? `${pem}\n` : null;
}

/**
 * The HTTPS name configuration, or null when `NODE_HTTPS_DOMAIN` is unset.
 * Throws on a malformed value, on a setting that does not fit the TLS mode
 * and on any `NODE_HTTPS_*` set without the domain, so a typo fails the
 * boot instead of the first node.
 */
export function parseNodeHttpsConfig(
	env: Record<string, unknown>
): NodeHttpsConfig | null {
	const value = (key: keyof typeof NODE_HTTPS_ENV) =>
		text(env[NODE_HTTPS_ENV[key]]);
	const domain = value("domain")?.toLowerCase() ?? null;
	if (domain === null) {
		const stray = (
			Object.keys(NODE_HTTPS_ENV) as (keyof typeof NODE_HTTPS_ENV)[]
		).find((key) => value(key) !== null);
		check(
			stray === undefined,
			stray ? NODE_HTTPS_ENV[stray] : NODE_HTTPS_ENV.domain,
			`is set without ${NODE_HTTPS_ENV.domain}`
		);
		return null;
	}
	check(
		NODE_HTTPS_DOMAIN_PATTERN.test(domain),
		NODE_HTTPS_ENV.domain,
		'must be a DNS name such as "node.example.com"'
	);
	const tls = (value("tls")?.toLowerCase() ?? "acme") as NodeHttpsTls;
	check(
		NODE_HTTPS_TLS_MODES.includes(tls),
		NODE_HTTPS_ENV.tls,
		`must be one of ${NODE_HTTPS_TLS_MODES.join(", ")}`
	);
	return {
		...acmeSettings(value, tls),
		cert: certSettings(value, tls),
		cloudflare: cloudflareSettings(value, tls),
		corsOrigins: corsSettings(value("corsOrigins")),
		domain,
		proxyImage: proxyImageSetting(value("proxyImage")),
		sources: sourceSettings(value("sources"), tls),
		tls,
	};
}

type Read = (key: keyof typeof NODE_HTTPS_ENV) => string | null;

function acmeSettings(
	value: Read,
	tls: NodeHttpsTls
): Pick<NodeHttpsConfig, "acmeCa" | "acmeEmail"> {
	const acmeCa = value("acmeCa");
	const acmeEmail = value("acmeEmail");
	for (const [key, set] of [
		["acmeCa", acmeCa],
		["acmeEmail", acmeEmail],
	] as const) {
		check(
			set === null || tls === "acme",
			NODE_HTTPS_ENV[key],
			`only applies to ${NODE_HTTPS_ENV.tls}=acme`
		);
	}
	check(
		acmeCa === null || NODE_HTTPS_ACME_CA_PATTERN.test(acmeCa),
		NODE_HTTPS_ENV.acmeCa,
		"must be the https:// URL of an ACME directory (lower-case host, plain path)"
	);
	check(
		acmeEmail === null || NODE_HTTPS_EMAIL_PATTERN.test(acmeEmail),
		NODE_HTTPS_ENV.acmeEmail,
		"must be an email address"
	);
	return { acmeCa, acmeEmail };
}

function certSettings(value: Read, tls: NodeHttpsTls): NodeHttpsConfig["cert"] {
	const cert = value("cert");
	const key = value("key");
	const shared = value("sharedCert");
	if (tls !== "provided") {
		check(
			shared === null,
			NODE_HTTPS_ENV.sharedCert,
			`only applies to ${NODE_HTTPS_ENV.tls}=provided`
		);
		check(
			cert === null,
			NODE_HTTPS_ENV.cert,
			`only applies to ${NODE_HTTPS_ENV.tls}=provided`
		);
		check(
			key === null,
			NODE_HTTPS_ENV.key,
			`only applies to ${NODE_HTTPS_ENV.tls}=provided`
		);
		return null;
	}
	// One key on every node: a node that is taken over can pose as any other.
	check(
		shared === "1",
		NODE_HTTPS_ENV.sharedCert,
		`must be "1" with ${NODE_HTTPS_ENV.tls}=provided, which puts one private key on every node; use ${NODE_HTTPS_ENV.tls}=acme or internal for a key per node`
	);
	const certPem = cert === null ? null : pemFrom(cert, CERT_PEM);
	const keyPem = key === null ? null : pemFrom(key, KEY_PEM);
	check(
		certPem !== null,
		NODE_HTTPS_ENV.cert,
		"must be the base64 of a PEM certificate chain (needed by NODE_HTTPS_TLS=provided)"
	);
	check(
		keyPem !== null,
		NODE_HTTPS_ENV.key,
		"must be the base64 of a PEM private key (needed by NODE_HTTPS_TLS=provided)"
	);
	// A node's agent refuses a longer one: say so at boot, not on the node.
	for (const [name, pem] of [
		[NODE_HTTPS_ENV.cert, certPem],
		[NODE_HTTPS_ENV.key, keyPem],
	] as const) {
		check(
			(pem ?? "").length <= NODE_HTTPS_PEM_MAX_CHARS,
			name,
			`is over ${NODE_HTTPS_PEM_MAX_CHARS} characters of PEM`
		);
	}
	return { certPem: certPem as string, keyPem: keyPem as string };
}

function cloudflareSettings(
	value: Read,
	tls: NodeHttpsTls
): NodeHttpsConfig["cloudflare"] {
	const token = value("cloudflareToken");
	const zoneId = value("cloudflareZoneId")?.toLowerCase() ?? null;
	const proxiedRaw = value("cloudflareProxied")?.toLowerCase() ?? null;
	check(
		[null, "true", "false"].includes(proxiedRaw),
		NODE_HTTPS_ENV.cloudflareProxied,
		'must be "true" or "false"'
	);
	const proxied = truthy(proxiedRaw);
	if (token === null && zoneId === null) {
		check(
			proxiedRaw === null,
			NODE_HTTPS_ENV.cloudflareProxied,
			`needs ${NODE_HTTPS_ENV.cloudflareToken} and ${NODE_HTTPS_ENV.cloudflareZoneId}`
		);
		return null;
	}
	check(
		token !== null && zoneId !== null,
		`${NODE_HTTPS_ENV.cloudflareToken} / ${NODE_HTTPS_ENV.cloudflareZoneId}`,
		"must both be set, or neither"
	);
	check(
		CLOUDFLARE_ZONE_ID.test(zoneId as string),
		NODE_HTTPS_ENV.cloudflareZoneId,
		"must be a zone id (32 hex digits)"
	);
	// The TLS-ALPN challenge must reach the node itself, not Cloudflare's edge.
	check(
		!(proxied && tls === "acme"),
		NODE_HTTPS_ENV.cloudflareProxied,
		`cannot be true with ${NODE_HTTPS_ENV.tls}=acme (use provided or internal behind the proxy)`
	);
	return { proxied, token: token as string, zoneId: zoneId as string };
}

function corsSettings(raw: string | null): string | null {
	const origins = splitList(raw).map((origin) => origin.toLowerCase());
	for (const origin of origins) {
		check(
			HTTPS_ORIGIN.test(origin),
			NODE_HTTPS_ENV.corsOrigins,
			`has "${origin}", not an origin such as "https://chat.example.com"`
		);
	}
	return origins.length > 0 ? origins.join(",") : null;
}

function proxyImageSetting(raw: string | null): string {
	const image = raw ?? DEFAULT_NODE_HTTPS_PROXY_IMAGE;
	check(
		NODE_IMAGE_PATTERN.test(image),
		NODE_HTTPS_ENV.proxyImage,
		"must be an image pinned by digest (registry/repository@sha256:<64 hex>)"
	);
	return image;
}

function sourceSettings(raw: string | null, tls: NodeHttpsTls): string[] {
	const sources = splitList(raw);
	for (const source of sources) {
		check(
			IPV4_CIDR.test(source),
			NODE_HTTPS_ENV.sources,
			`has "${source}", not an IPv4 address or CIDR`
		);
	}
	// The CA's validation and every browser come from anywhere.
	check(
		tls !== "acme" || sources.every((source) => source === INTERNET_CIDR),
		NODE_HTTPS_ENV.sources,
		`cannot narrow 443 with ${NODE_HTTPS_ENV.tls}=acme (the certificate authority must reach the node)`
	);
	return sources.length > 0 ? [...new Set(sources)] : [INTERNET_CIDR];
}

/**
 * Cross-checks: a node needs its own public address to be named, and a
 * provider to live on.
 */
export function assertNodeHttpsConfig(config: {
	azure: { nodePublicIp: boolean } | null;
	hetznerNodes: unknown;
	nodeHttps: NodeHttpsConfig | null;
	ovh?: unknown;
}): void {
	if (!config.nodeHttps) {
		return;
	}
	check(
		Boolean(config.azure || config.hetznerNodes || config.ovh),
		NODE_HTTPS_ENV.domain,
		"needs a node provider (AZURE_*, NODE_HETZNER_* or OVH_*)"
	);
	check(
		!config.azure || config.azure.nodePublicIp,
		NODE_HTTPS_ENV.domain,
		"needs nodes with a public IPv4: it cannot be combined with AZURE_NODE_PUBLIC_IP=false"
	);
}
