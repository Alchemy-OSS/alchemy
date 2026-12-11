import { describe, expect, test } from "bun:test";
import { NODE_HTTPS_PEM_MAX_CHARS } from "@alchemy/shared/node-https";

import {
	assertNodeHttpsConfig,
	DEFAULT_NODE_HTTPS_PROXY_IMAGE,
	INTERNET_CIDR,
	NODE_HTTPS_ENV,
	parseNodeHttpsConfig,
} from "../src/config-node-https";

/**
 * NODE_HTTPS_* parsing: off unless the domain is set, the three TLS modes
 * with what each needs and refuses, malformed values failing the boot
 * with the variable's name, and no error ever echoing the key or the
 * Cloudflare token.
 */

const E = NODE_HTTPS_ENV;
const TOKEN = "cf-token-not-real-0123456789abcdef";
const ZONE = "0123456789abcdef0123456789abcdef";
const DOMAIN = "node.example.com";
const IMAGE = `registry.example.com/caddy@sha256:${"d".repeat(64)}`;
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const CERT_PEM =
	"-----BEGIN CERTIFICATE-----\nbm90LWEtcmVhbC1jZXJ0\n-----END CERTIFICATE-----\n";
const KEY_PEM =
	"-----BEGIN PRIVATE KEY-----\nbm90LWEtcmVhbC1rZXk=\n-----END PRIVATE KEY-----\n";
const parse = (env: Record<string, unknown>) => parseNodeHttpsConfig(env);
const acme = (extra: Record<string, unknown> = {}) =>
	parse({ [E.domain]: DOMAIN, ...extra });
const provided = (extra: Record<string, unknown> = {}) =>
	parse({
		[E.cert]: b64(CERT_PEM),
		[E.domain]: DOMAIN,
		[E.key]: b64(KEY_PEM),
		[E.sharedCert]: "1",
		[E.tls]: "provided",
		...extra,
	});
const internal = (extra: Record<string, unknown> = {}) =>
	parse({ [E.domain]: DOMAIN, [E.tls]: "internal", ...extra });

describe("NODE_HTTPS_* config", () => {
	test("nothing set: no HTTPS names at all", () => {
		expect(parse({})).toBeNull();
		expect(parse({ [E.domain]: "  ", [E.tls]: "" })).toBeNull();
	});

	test("the domain alone is acme with DNS-only names, open to the internet, no DNS of ours", () => {
		expect(acme()).toEqual({
			acmeCa: null,
			acmeEmail: null,
			cert: null,
			cloudflare: null,
			corsOrigins: null,
			domain: DOMAIN,
			proxyImage: DEFAULT_NODE_HTTPS_PROXY_IMAGE,
			sources: [INTERNET_CIDR],
			tls: "acme",
		});
		expect(parse({ [E.domain]: " Node.Example.COM " })?.domain).toBe(DOMAIN);
		expect(acme({ [E.tls]: "ACME" })?.tls).toBe("acme");
	});

	test("acme: Cloudflare records are DNS-only, the CA and contact are the operator's", () => {
		const config = acme({
			[E.acmeCa]: "https://acme-staging-v02.api.letsencrypt.org/directory",
			[E.acmeEmail]: "ops@example.com",
			[E.cloudflareToken]: TOKEN,
			[E.cloudflareZoneId]: ZONE.toUpperCase(),
			[E.corsOrigins]: "https://Chat.example.com, https://app.example.com:8443",
			[E.proxyImage]: IMAGE,
			[E.sources]: INTERNET_CIDR,
		});
		expect(config).toMatchObject({
			acmeCa: "https://acme-staging-v02.api.letsencrypt.org/directory",
			acmeEmail: "ops@example.com",
			cloudflare: { proxied: false, token: TOKEN, zoneId: ZONE },
			corsOrigins: "https://chat.example.com,https://app.example.com:8443",
			proxyImage: IMAGE,
			sources: [INTERNET_CIDR],
		});
		expect(
			acme({
				[E.cloudflareProxied]: "false",
				[E.cloudflareToken]: TOKEN,
				[E.cloudflareZoneId]: ZONE,
			})?.cloudflare?.proxied
		).toBe(false);
	});

	test("acme refuses what would break the TLS-ALPN challenge: a proxied record, a narrowed 443", () => {
		expect(() =>
			acme({
				[E.cloudflareProxied]: "true",
				[E.cloudflareToken]: TOKEN,
				[E.cloudflareZoneId]: ZONE,
			})
		).toThrow(`${E.cloudflareProxied} cannot be true with ${E.tls}=acme`);
		expect(() => acme({ [E.sources]: "203.0.113.0/24" })).toThrow(
			`${E.sources} cannot narrow 443 with ${E.tls}=acme`
		);
		expect(() => acme({ [E.cert]: b64(CERT_PEM) })).toThrow(
			`${E.cert} only applies to ${E.tls}=provided`
		);
		expect(() => acme({ [E.key]: b64(KEY_PEM) })).toThrow(
			`${E.key} only applies to ${E.tls}=provided`
		);
	});

	test("provided: the operator's certificate and key, behind proxied records and narrowed sources", () => {
		const config = provided({
			[E.cloudflareProxied]: "true",
			[E.cloudflareToken]: TOKEN,
			[E.cloudflareZoneId]: ZONE,
			[E.sources]: "203.0.113.0/24, 198.51.100.7, 203.0.113.0/24",
		});
		expect(config).toMatchObject({
			acmeCa: null,
			cert: { certPem: CERT_PEM, keyPem: KEY_PEM },
			cloudflare: { proxied: true, token: TOKEN, zoneId: ZONE },
			sources: ["203.0.113.0/24", "198.51.100.7"],
			tls: "provided",
		});
		// Windows line ends in the PEM are normalised; EC and RSA keys pass.
		expect(
			provided({ [E.cert]: b64(CERT_PEM.replace(/\n/g, "\r\n")) })?.cert
				?.certPem
		).toBe(CERT_PEM);
		for (const kind of ["EC PRIVATE KEY", "RSA PRIVATE KEY"]) {
			const pem = KEY_PEM.replace(/PRIVATE KEY/g, kind);
			expect(provided({ [E.key]: b64(pem) })?.cert?.keyPem).toBe(pem);
		}
	});

	test("provided needs both halves, well formed and within the agent's size; the key is never echoed", () => {
		const errorOf = (extra: Record<string, unknown>) => {
			try {
				provided(extra);
				return "";
			} catch (error) {
				return (error as Error).message;
			}
		};
		expect(errorOf({ [E.cert]: undefined })).toContain(
			`${E.cert} must be the base64 of a PEM certificate chain`
		);
		expect(errorOf({ [E.key]: undefined })).toContain(
			`${E.key} must be the base64 of a PEM private key`
		);
		const rawKey = "not base64 at all: !!! secret-key-material";
		const notBase64 = errorOf({ [E.key]: rawKey });
		expect(notBase64).toContain(`${E.key} must be the base64`);
		expect(notBase64).not.toContain("secret-key-material");
		// A certificate where the key belongs, and the other way round.
		expect(errorOf({ [E.key]: b64(CERT_PEM) })).toContain(E.key);
		expect(errorOf({ [E.cert]: b64(KEY_PEM) })).toContain(E.cert);
		const long = `-----BEGIN CERTIFICATE-----\n${"A".repeat(NODE_HTTPS_PEM_MAX_CHARS)}\n-----END CERTIFICATE-----\n`;
		expect(errorOf({ [E.cert]: b64(long) })).toBe(
			`${E.cert} is over ${NODE_HTTPS_PEM_MAX_CHARS} characters of PEM`
		);
		expect(() => provided({ [E.acmeEmail]: "ops@example.com" })).toThrow(
			`${E.acmeEmail} only applies to ${E.tls}=acme`
		);
	});

	test("provided shares one key across the nodes, so it takes the explicit NODE_HTTPS_SHARED_CERT=1", () => {
		const refusal = `${E.sharedCert} must be "1" with ${E.tls}=provided, which puts one private key on every node; use ${E.tls}=acme or internal for a key per node`;
		for (const flag of [undefined, "", "0", "true", "yes"]) {
			expect(() => provided({ [E.sharedCert]: flag })).toThrow(refusal);
		}
		expect(provided()?.cert).toEqual({ certPem: CERT_PEM, keyPem: KEY_PEM });
		// acme and internal give each node its own key: the switch is refused there.
		expect(() => acme({ [E.sharedCert]: "1" })).toThrow(
			`${E.sharedCert} only applies to ${E.tls}=provided`
		);
		expect(() => internal({ [E.sharedCert]: "1" })).toThrow(
			`${E.sharedCert} only applies to ${E.tls}=provided`
		);
	});

	test("internal: a self-signed certificate on the node, for a proxy in front", () => {
		expect(
			internal({
				[E.cloudflareProxied]: "TRUE",
				[E.cloudflareToken]: TOKEN,
				[E.cloudflareZoneId]: ZONE,
				[E.sources]: "203.0.113.0/24",
			})
		).toMatchObject({
			cert: null,
			cloudflare: { proxied: true },
			sources: ["203.0.113.0/24"],
			tls: "internal",
		});
		expect(() =>
			internal({ [E.acmeCa]: "https://acme.example.com/directory" })
		).toThrow(`${E.acmeCa} only applies to ${E.tls}=acme`);
		expect(() => internal({ [E.cert]: b64(CERT_PEM) })).toThrow(
			`${E.cert} only applies to ${E.tls}=provided`
		);
	});

	test("every NODE_HTTPS_ name set without the domain fails the boot, by name", () => {
		const values: Record<keyof typeof E, string> = {
			acmeCa: "https://acme.example.com/directory",
			acmeEmail: "ops@example.com",
			cert: b64(CERT_PEM),
			cloudflareProxied: "false",
			cloudflareToken: TOKEN,
			cloudflareZoneId: ZONE,
			corsOrigins: "https://chat.example.com",
			domain: DOMAIN,
			key: b64(KEY_PEM),
			proxyImage: IMAGE,
			sharedCert: "1",
			sources: INTERNET_CIDR,
			tls: "acme",
		};
		for (const key of Object.keys(E) as (keyof typeof E)[]) {
			if (key === "domain") {
				continue;
			}
			let message = "";
			try {
				parse({ [E[key]]: values[key] });
			} catch (error) {
				({ message } = error as Error);
			}
			expect(message).toBe(`${E[key]} is set without ${E.domain}`);
			expect(message).not.toContain(TOKEN);
		}
	});

	test("malformed values fail the boot with the variable's name", () => {
		const bad: [Record<string, unknown>, string][] = [
			[{ [E.domain]: "localhost" }, `${E.domain} must be a DNS name`],
			[
				{ [E.domain]: "https://node.example.com" },
				`${E.domain} must be a DNS name`,
			],
			[{ [E.domain]: "*.node.example.com" }, `${E.domain} must be a DNS name`],
			[
				{ [E.tls]: "letsencrypt" },
				`${E.tls} must be one of acme, internal, provided`,
			],
			[
				{ [E.acmeCa]: "http://acme.example.com/dir" },
				`${E.acmeCa} must be the https:// URL`,
			],
			[
				{ [E.acmeCa]: "https://acme.example.com/dir {\n}" },
				`${E.acmeCa} must be the https:// URL`,
			],
			[
				{ [E.acmeEmail]: "ops at example" },
				`${E.acmeEmail} must be an email address`,
			],
			[{ [E.cloudflareToken]: TOKEN }, "must both be set, or neither"],
			[{ [E.cloudflareZoneId]: ZONE }, "must both be set, or neither"],
			[
				{ [E.cloudflareToken]: TOKEN, [E.cloudflareZoneId]: "example.com" },
				`${E.cloudflareZoneId} must be a zone id (32 hex digits)`,
			],
			[
				{
					[E.cloudflareProxied]: "yes",
					[E.cloudflareToken]: TOKEN,
					[E.cloudflareZoneId]: ZONE,
				},
				`${E.cloudflareProxied} must be "true" or "false"`,
			],
			[
				{ [E.cloudflareProxied]: "false" },
				`${E.cloudflareProxied} needs ${E.cloudflareToken}`,
			],
			[
				{ [E.sources]: "everyone" },
				`${E.sources} has "everyone", not an IPv4 address or CIDR`,
			],
			[
				{ [E.corsOrigins]: "http://chat.example.com" },
				`${E.corsOrigins} has "http://chat.example.com"`,
			],
			[
				{ [E.corsOrigins]: "https://chat.example.com/path" },
				`${E.corsOrigins} has`,
			],
			[{ [E.corsOrigins]: "*" }, `${E.corsOrigins} has "*"`],
			[
				{ [E.proxyImage]: "caddy:2" },
				`${E.proxyImage} must be an image pinned by digest`,
			],
		];
		for (const [extra, message] of bad) {
			let thrown = "";
			try {
				parse({ [E.domain]: DOMAIN, ...extra });
			} catch (error) {
				thrown = (error as Error).message;
			}
			expect(thrown).toContain(message);
			expect(thrown).not.toContain(TOKEN);
		}
	});

	test("names need a node provider, and nodes with a public address", () => {
		const nodeHttps = acme();
		const none = { azure: null, hetznerNodes: null };
		expect(() =>
			assertNodeHttpsConfig({ ...none, nodeHttps: null })
		).not.toThrow();
		expect(() => assertNodeHttpsConfig({ ...none, nodeHttps })).toThrow(
			`${E.domain} needs a node provider`
		);
		expect(() =>
			assertNodeHttpsConfig({
				azure: { nodePublicIp: false },
				hetznerNodes: null,
				nodeHttps,
			})
		).toThrow("AZURE_NODE_PUBLIC_IP=false");
		for (const config of [
			{ azure: { nodePublicIp: true }, hetznerNodes: null },
			{ azure: null, hetznerNodes: {} },
		]) {
			expect(() =>
				assertNodeHttpsConfig({ ...config, nodeHttps })
			).not.toThrow();
		}
	});
});
