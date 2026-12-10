import {
	normalizeDomain,
	type ResolvedZone,
	resolveZone,
} from "@alchemy/infra/dns";
import {
	type DnsRecordPlan,
	gameDnsRecords,
	ipv6HostAddress,
	platformHostname,
} from "@alchemy/infra/game-network";
import {
	type FetchLike,
	hetznerDelete,
	hetznerList,
	hetznerPost,
	labelSelector,
} from "@alchemy/infra/hetzner-api";
import type { GameDefinition } from "@alchemy/shared/games";

/**
 * The game DNS records of `PROVISIONER_DRIVER=ovh` servers: the records
 * the Hetzner stack declares for its servers (`gameDnsRecords`: A and SRV
 * for the slug, the vanity label's records), in the same Hetzner DNS zone
 * (`GS_DNS_ZONE`, with `HCLOUD_TOKEN`). An OVH VM gets a new address on
 * every start, so a start points the records at it and a hibernate or a
 * destroy removes them. Every record set of a server carries
 * {@link OVH_DNS_SERVER_LABEL}, so it is found (and cleaned up) by it.
 */

/** Label every record set of an OVH game server carries. */
export const OVH_DNS_SERVER_LABEL = "alchemy-game-cloud/server-id";

export interface GameDnsTarget {
	readonly game: Pick<GameDefinition, "id" | "ports">;
	/** Vanity label (`subdomain`), if any. */
	readonly label: string | undefined;
	readonly serverId: string;
	readonly slug: string;
}

export interface GameDnsAddresses {
	ipv4: string;
	ipv6: string | null;
}

interface RrSet {
	labels?: Record<string, string>;
	name: string;
	records: { value: string }[];
	type: string;
}

export interface OvhGameDnsOptions {
	/** The normalized platform DNS domain (`GS_DNS_ZONE`). */
	readonly domain: string;
	readonly fetch?: FetchLike;
	/** Resolves the zone holding `domain` (`resolveZone` in production). */
	readonly resolveZone: () => Promise<ResolvedZone>;
	/** `HCLOUD_TOKEN` (the zone of the Hetzner servers' records). */
	readonly token: string;
}

const key = (name: string, type: string): string => `${name}/${type}`;

/** The value of a planned record for the VM's addresses. */
export function recordValue(
	record: DnsRecordPlan,
	addresses: GameDnsAddresses
): string {
	switch (record.value.kind) {
		case "literal":
			return record.value.value;
		case "ipv4":
			return addresses.ipv4;
		default:
			if (!addresses.ipv6) {
				throw new Error(`DNS record ${record.name} needs an IPv6 address`);
			}
			return ipv6HostAddress(addresses.ipv6);
	}
}

export class OvhGameDns {
	private readonly options: OvhGameDnsOptions;
	private zone: ResolvedZone | null = null;

	constructor(options: OvhGameDnsOptions) {
		this.options = options;
	}

	/** Points the server's records at the VM; answers the connect hostname. */
	async apply(
		target: GameDnsTarget,
		addresses: GameDnsAddresses
	): Promise<string> {
		const zone = await this.resolvedZone();
		const desired = gameDnsRecords({
			domain: this.options.domain,
			game: target.game,
			label: target.label,
			running: addresses.ipv6 !== null,
			slug: target.slug,
			zone,
		});
		const existing = await this.listFor(zone, target.serverId);
		const wanted = new Set(
			desired.map((record) => key(record.name, record.type))
		);
		await Promise.all(
			existing
				.filter((rrset) => !wanted.has(key(rrset.name, rrset.type)))
				.map((rrset) => this.delete(zone, rrset))
		);
		await Promise.all(
			desired.map((record) =>
				this.upsert(
					zone,
					record,
					recordValue(record, addresses),
					existing.find(
						(rrset) => rrset.name === record.name && rrset.type === record.type
					),
					target.serverId
				)
			)
		);
		return platformHostname(this.options.domain, target.slug, target.label);
	}

	/** Removes every record of the server (asleep without a VM, or deleted). */
	async remove(target: Pick<GameDnsTarget, "serverId">): Promise<void> {
		const zone = await this.resolvedZone();
		const existing = await this.listFor(zone, target.serverId);
		await Promise.all(existing.map((rrset) => this.delete(zone, rrset)));
	}

	private client() {
		return {
			...(this.options.fetch ? { fetch: this.options.fetch } : {}),
			token: this.options.token,
		};
	}

	private async resolvedZone(): Promise<ResolvedZone> {
		this.zone ??= await this.options.resolveZone();
		return this.zone;
	}

	private listFor(zone: ResolvedZone, serverId: string): Promise<RrSet[]> {
		return hetznerList<RrSet>(
			`/zones/${zone.zoneId}/rrsets`,
			"rrsets",
			this.client(),
			{ label_selector: labelSelector({ [OVH_DNS_SERVER_LABEL]: serverId }) }
		);
	}

	private async upsert(
		zone: ResolvedZone,
		record: DnsRecordPlan,
		value: string,
		current: RrSet | undefined,
		serverId: string
	): Promise<void> {
		const path = `/zones/${zone.zoneId}/rrsets`;
		if (!current) {
			await hetznerPost(path, this.client(), {
				labels: { [OVH_DNS_SERVER_LABEL]: serverId },
				name: record.name,
				records: [{ value }],
				ttl: record.ttl,
				type: record.type,
			});
			return;
		}
		if (current.records.length === 1 && current.records[0]?.value === value) {
			return;
		}
		await hetznerPost(
			`${path}/${encodeURIComponent(record.name)}/${record.type}/actions/set_records`,
			this.client(),
			{ records: [{ value }] }
		);
	}

	private async delete(zone: ResolvedZone, rrset: RrSet): Promise<void> {
		await hetznerDelete(
			`/zones/${zone.zoneId}/rrsets/${encodeURIComponent(rrset.name)}/${rrset.type}`,
			this.client()
		);
	}
}

/** The game records of OVH servers; null without `GS_DNS_ZONE` and `HCLOUD_TOKEN`. */
export function ovhGameDnsFor(config: {
	dnsZone: string | null;
	hcloudToken: string | null;
}): OvhGameDns | null {
	const { dnsZone, hcloudToken } = config;
	if (!(dnsZone && hcloudToken)) {
		return null;
	}
	return new OvhGameDns({
		domain: normalizeDomain(dnsZone),
		resolveZone: () => resolveZone(dnsZone, { token: hcloudToken }),
		token: hcloudToken,
	});
}
