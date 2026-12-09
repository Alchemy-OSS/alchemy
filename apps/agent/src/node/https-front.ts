/**
 * The HTTPS front of a Ryu node (`@alchemy/shared/node-https`): one Caddy
 * container next to the workload that terminates TLS for the node's name
 * on 443 and forwards to the workload by its name on the workload network.
 * Pure builders of its config file and `docker run` arguments (used by
 * ./workload-runner.ts through ./node-host.ts), and the probe that says
 * when the name answers.
 *
 * The front is one of the node's workload containers on purpose: it runs
 * in the workload's slice and on the workload's bridge, so the CPU, memory
 * and egress caps count what it serves, and the container egress policy
 * covers what it dials (its ACME CA). The certificate and its key never
 * touch a command line: they are files in a root-only directory the
 * container reads, and what the proxy obtains itself (`acme`, `internal`)
 * lives in its data directory under the agent's data dir, which survives
 * a new container and, on a Hetzner node, a new server.
 */
import { checkServerIdentity, connect } from "node:tls";
import {
	NODE_HTTPS_CONTAINER,
	NODE_HTTPS_PORT,
	type NodeAgentHttps,
} from "@alchemy/shared/node-https";
import {
	NODE_WORKLOAD_HOSTNAME,
	type NodeAgentWorkload,
} from "@alchemy/shared/nodes";

import { type ContainerRun, commonArgs, hashOf } from "./workload-args";

/** Where the container reads its config file, certificate and key (read-only). */
export const HTTPS_CONFIG_MOUNT = "/etc/alchemy-https";
export const HTTPS_CONFIG_FILE = "Caddyfile";
export const HTTPS_CERT_FILE = "cert.pem";
export const HTTPS_KEY_FILE = "key.pem";
/** Let's Encrypt's production directory, the default CA of `acme`. */
export const LETS_ENCRYPT_CA = "https://acme-v02.api.letsencrypt.org/directory";
/**
 * ZeroSSL's ACME directory: the second CA of `acme` when an account email
 * is set (the proxy registers there with it), so a refusal by the first CA
 * (a rate limit on the domain) does not leave the node without a name.
 */
export const ZEROSSL_CA = "https://acme.zerossl.com/v2/DV90";
const PROBE_TIMEOUT_MS = 5000;

/** The host directories of the front (./node-host.ts creates them root-only). */
export interface HttpsDirs {
	/** Config file, certificate and key; rewritten before every run. */
	config: string;
	/** The proxy's own storage (ACME account and certificates, the internal CA). */
	data: string;
}

/** One `issuer acme` block: the TLS-ALPN challenge only (port 80 is never open). */
function acmeIssuer(dir: string, email: string | null): string[] {
	return [
		"\t\tissuer acme {",
		`\t\t\tdir ${dir}`,
		...(email === null ? [] : [`\t\t\temail ${email}`]),
		"\t\t\tdisable_http_challenge",
		"\t\t}",
	];
}

/** The `tls` directive of the node's site, by where its certificate comes from. */
function tlsLines(https: NodeAgentHttps): string[] {
	if (https.tls === "internal") {
		return ["\ttls internal"];
	}
	if (https.tls === "provided") {
		return [
			`\ttls ${HTTPS_CONFIG_MOUNT}/${HTTPS_CERT_FILE} ${HTTPS_CONFIG_MOUNT}/${HTTPS_KEY_FILE}`,
		];
	}
	const fallback =
		https.acmeCa === null && https.acmeEmail !== null
			? acmeIssuer(ZEROSSL_CA, https.acmeEmail)
			: [];
	return [
		"\ttls {",
		...acmeIssuer(https.acmeCa ?? LETS_ENCRYPT_CA, https.acmeEmail),
		...fallback,
		"\t}",
	];
}

/**
 * The proxy's config: no admin endpoint, nothing saved besides its
 * certificates, no HTTP listener redirects, HTTP/1.1 and HTTP/2 only (UDP
 * 443 is not open), one site for the node's name that forwards everything
 * to the workload and flushes as it streams.
 */
export function httpsCaddyfile(https: NodeAgentHttps, port: number): string {
	return `${[
		"{",
		"\tadmin off",
		"\tpersist_config off",
		"\tauto_https disable_redirects",
		...(https.tls === "internal" ? ["\tskip_install_trust"] : []),
		"\tservers {",
		"\t\tprotocols h1 h2",
		"\t}",
		"}",
		"",
		`https://${https.host} {`,
		...tlsLines(https),
		`\treverse_proxy ${NODE_WORKLOAD_HOSTNAME}:${port} {`,
		"\t\tflush_interval -1",
		"\t}",
		"}",
	].join("\n")}\n`;
}

/** The files of the config directory (the certificate and key only when provided). */
export function httpsConfigFiles(
	https: NodeAgentHttps,
	port: number
): Record<string, string> {
	const files: Record<string, string> = {
		[HTTPS_CONFIG_FILE]: httpsCaddyfile(https, port),
	};
	if (https.tls === "provided") {
		if (!(https.certPem && https.keyPem)) {
			throw new Error(
				"The HTTPS front has no certificate: provided needs a certificate and its key"
			);
		}
		files[HTTPS_CERT_FILE] = https.certPem;
		files[HTTPS_KEY_FILE] = https.keyPem;
	}
	return files;
}

/**
 * The front's container, or null for a workload without one. Its hash
 * covers its image and every config file, so a new certificate or a new
 * setting recreates it and nothing else.
 */
export function httpsRun(
	workload: NodeAgentWorkload,
	dirs: HttpsDirs
): ContainerRun | null {
	const { https } = workload;
	if (!https) {
		return null;
	}
	const files = httpsConfigFiles(https, workload.port);
	const hash = hashOf({ files, image: https.image, port: NODE_HTTPS_PORT });
	return {
		args: [
			...commonArgs(NODE_HTTPS_CONTAINER, "https", hash),
			"--publish",
			`${NODE_HTTPS_PORT}:${NODE_HTTPS_PORT}/tcp`,
			// The image's own root is never written: config is read-only, its
			// autosave dir is memory, and only the data dir is kept.
			"--read-only",
			"--tmpfs",
			"/config",
			"--tmpfs",
			"/tmp",
			"--volume",
			`${dirs.config}:${HTTPS_CONFIG_MOUNT}:ro`,
			"--volume",
			`${dirs.data}:/data`,
		],
		command: [
			https.image,
			"caddy",
			"run",
			"--config",
			`${HTTPS_CONFIG_MOUNT}/${HTTPS_CONFIG_FILE}`,
			"--adapter",
			"caddyfile",
		],
		config: { dir: dirs.config, files },
		dataDir: dirs.data,
		env: {},
		hash,
		name: NODE_HTTPS_CONTAINER,
	};
}

/** The key of the front (a different one resets its "ready" time); null without a front. */
export const httpsKey = (https: NodeAgentHttps | null): string | null =>
	https ? hashOf(https) : null;

/**
 * Whether the node's name answers: a TLS handshake on the published port
 * with the name as SNI, and a certificate for that name. With Let's
 * Encrypt or ZeroSSL (`acme` without a directory of the operator's) the
 * chain must also be one browsers trust; the operator's own CA, the
 * operator's certificate (an origin certificate only its proxy trusts) and
 * the internal CA are not in the trust store, so there the name on the
 * certificate decides.
 */
export type TlsProbe = (https: NodeAgentHttps) => Promise<boolean>;

export const tlsProbeOn =
	(port: number, address = "127.0.0.1"): TlsProbe =>
	(https) =>
		new Promise<boolean>((resolve) => {
			const socket = connect({
				host: address,
				port,
				rejectUnauthorized: https.tls === "acme" && https.acmeCa === null,
				servername: https.host,
				timeout: PROBE_TIMEOUT_MS,
			});
			const done = (ok: boolean) => {
				socket.destroy();
				resolve(ok);
			};
			socket.once("secureConnect", () => {
				try {
					const named =
						checkServerIdentity(https.host, socket.getPeerCertificate()) ===
						undefined;
					done(named);
				} catch {
					done(false);
				}
			});
			socket.once("error", () => done(false));
			socket.once("timeout", () => done(false));
		});

export const tlsProbe: TlsProbe = tlsProbeOn(NODE_HTTPS_PORT);
