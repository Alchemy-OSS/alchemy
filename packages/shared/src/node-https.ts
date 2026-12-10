import { z } from "zod";

import { NodeImageSchema } from "./node-image";
import type { NodeKind } from "./nodes";

/*
 * HTTPS name of a node (decision of 8 Dec 2026: a page on an https://
 * origin cannot call a node on http://<ip>). When the operator sets
 * `NODE_HTTPS_DOMAIN`, a node whose request asks for it (`https: true`,
 * with a workload) gets the name `<id>.<domain>`: a DNS record to its
 * address, and an HTTPS front on the node (a reverse proxy container its
 * agent runs) that terminates TLS on 443 and forwards to the workload's
 * port. Every other node has no name, no record and no front: a workload
 * reached through its own outbound tunnel needs none. Who issues the
 * certificate and who may reach 443 is the operator's config (apps/server
 * config-node-https.ts), never the caller's.
 */

/** The port of a node's HTTPS front (TCP). */
export const NODE_HTTPS_PORT = 443;
/**
 * Where the front's certificate comes from: `acme` (the node gets its own
 * from an ACME CA, Let's Encrypt by default, with the TLS-ALPN challenge on
 * 443), `internal` (self-signed on the node, for a proxy in front that does
 * not verify it) or `provided` (the operator's certificate and key, for
 * example a Cloudflare Origin CA wildcard).
 */
export const NODE_HTTPS_TLS_MODES = ["acme", "internal", "provided"] as const;
export const NodeHttpsTlsSchema = z.enum(NODE_HTTPS_TLS_MODES);
export type NodeHttpsTls = z.infer<typeof NodeHttpsTlsSchema>;
/** A lower-case DNS name of at least two labels (`node.example.com`). */
export const NODE_HTTPS_DOMAIN_PATTERN =
	/^(?=.{4,200}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/**
 * The https:// URL of an ACME directory. Only characters that mean nothing
 * to the proxy's config file: the agent writes it there as it is.
 */
export const NODE_HTTPS_ACME_CA_PATTERN =
	/^https:\/\/[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?(?:\/[A-Za-z0-9._~/-]{0,200})?$/;
/** An ACME account's contact address (the same rule: plain characters only). */
export const NODE_HTTPS_EMAIL_PATTERN =
	/^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9.-]{0,187}[A-Za-z0-9])?$/;
/** The HTTPS name of node `id` under `domain`. */
export const nodeHostname = (id: string, domain: string): string =>
	`${id.toLowerCase()}.${domain}`;
/** The URL a node's workload is served on. */
export const nodePublicUrl = (hostname: string): string =>
	`https://${hostname}`;
/**
 * The env a workload reads its allowed browser origins from, by node
 * kind: the control plane sets it to `NODE_HTTPS_CORS_ORIGINS` unless the
 * caller's env already names it.
 */
export const NODE_CORS_ENV: Partial<Record<NodeKind, string>> = {
	ryu_node: "RYU_CORS_ORIGINS",
};

/** Container of a node's HTTPS front. */
export const NODE_HTTPS_CONTAINER = "alchemy-https";
/** Longest certificate chain or key the control plane hands a node (PEM characters). */
export const NODE_HTTPS_PEM_MAX_CHARS = 32_768;

/**
 * The HTTPS front as the agent runs it: a reverse proxy container that
 * serves `host` on {@link NODE_HTTPS_PORT} and forwards to the workload.
 */
export const NodeAgentHttpsSchema = z.object({
	/** ACME directory URL (`acme` only); null: Let's Encrypt's production directory. */
	acmeCa: z.string().regex(NODE_HTTPS_ACME_CA_PATTERN).nullable(),
	/** Contact address of the ACME account (`acme` only); null: none. */
	acmeEmail: z.string().regex(NODE_HTTPS_EMAIL_PATTERN).nullable(),
	/** The operator's certificate chain, PEM (`provided` only). */
	certPem: z.string().max(NODE_HTTPS_PEM_MAX_CHARS).nullable(),
	host: z.string().regex(NODE_HTTPS_DOMAIN_PATTERN),
	/** The proxy's image, pinned by digest. */
	image: NodeImageSchema,
	/** The private key of `certPem`, PEM (`provided` only): secret. */
	keyPem: z.string().max(NODE_HTTPS_PEM_MAX_CHARS).nullable(),
	tls: NodeHttpsTlsSchema,
});
export type NodeAgentHttps = z.infer<typeof NodeAgentHttpsSchema>;
