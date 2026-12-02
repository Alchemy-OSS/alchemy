import { normalizeDomain, resolveZone } from "@alchemy/infra/dns";

import type { AppConfig } from "../../../config";
import type { OvhRuntime } from "../../../lib/providers";
import type { AgentBundleSource } from "../../../services/agent-bundle";
import { HetznerGameDns } from "./dns";
import { OvhDriver } from "./driver";

const LIST_SEPARATOR = /[,\n]/;
const CIDR = /^[0-9a-fA-F:.]+\/\d{1,3}$/;

/** `GS_SSH_ALLOWED_CIDRS` as a list; refuses an entry that is not a CIDR. */
function sshAllowedCidrs(value: string | undefined): string[] {
	const cidrs = (value ?? "")
		.split(LIST_SEPARATOR)
		.map((cidr) => cidr.trim())
		.filter((cidr) => cidr.length > 0);
	for (const cidr of cidrs) {
		if (!CIDR.test(cidr)) {
			throw new Error(`GS_SSH_ALLOWED_CIDRS entry "${cidr}" is not a CIDR`);
		}
	}
	return cidrs;
}

/**
 * The OVH driver from the control plane config. The platform knobs the
 * Hetzner stack reads from its environment (`GS_ALLOW_SMTP`,
 * `GS_USERNS_REMAP`, `GS_RETAIN_VOLUME`, `GS_SSH_ALLOWED_CIDRS`,
 * `GS_DNS_ZONE_ID`) mean the same on OVH. Game DNS records go to the same
 * Hetzner DNS zone with `HCLOUD_TOKEN`.
 */
export function createOvhDriver(
	config: Pick<AppConfig, "dnsZone" | "hcloudToken" | "publicApiUrl" | "sshKeys">,
	ovh: OvhRuntime,
	bundle: AgentBundleSource,
	env: Record<string, string | undefined> = process.env
): OvhDriver {
	const { dnsZone, hcloudToken } = config;
	const dns =
		dnsZone && hcloudToken
			? new HetznerGameDns({
					domain: normalizeDomain(dnsZone),
					resolveZone: () =>
						resolveZone(dnsZone, {
							token: hcloudToken,
							zoneIdOverride: env.GS_DNS_ZONE_ID?.trim() || undefined,
						}),
					token: hcloudToken,
				})
			: null;
	return new OvhDriver({
		agentBundle: async () => ({ sha256: (await bundle.current()).sha256 }),
		api: ovh.api,
		controlPlaneUrl: config.publicApiUrl,
		dns,
		dnsZone,
		host: {
			allowSmtp: env.GS_ALLOW_SMTP === "1",
			usernsRemap: env.GS_USERNS_REMAP === "1",
		},
		inbound: ovh.inbound,
		retainVolume: env.GS_RETAIN_VOLUME === "true",
		sshAllowedCidrs: sshAllowedCidrs(env.GS_SSH_ALLOWED_CIDRS),
		sshKeys: config.sshKeys,
	});
}
