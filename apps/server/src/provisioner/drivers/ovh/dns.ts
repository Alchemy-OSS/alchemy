import type { ResolvedZone } from "@alchemy/infra/dns";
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

/** Label every record set of an OVH server carries (cleanup by label). */
export const DNS_SERVER_LABEL = "alchemy-game-cloud/server-id";

export interface GameDnsTarget {
	readonly game: Pick<GameDefinition, "id" | "ports">;
	/** Vanity label (`subdomain`), if any. */
	readonly label: string | undefined;
	readonly serverId: string;
	readonly slug: string;
}

/**
 * The game DNS records of servers whose VM is not managed by an Alchemy
 * stage (OVH). Same records as the Hetzner stack declares
 * (`gameDnsRecords`: A and SRV for the slug, the vanity label's records),
 * in the same Hetzner DNS zone.
 */
export interface GameDns {
	/** Point the records at the VM; returns the connect hostname. */
	apply(
		target: GameDnsTarget,
		addresses: { ipv4: string; ipv6: string | null }
	): Promise<string>;
	/** Remove every record of the server (asleep without a VM, or deleted). */
	remove(target: Pick<GameDnsTarget, "serverId">): Promise<void>;
}

interface RrSet {
	labels?: Record<string, string>;
	name: string;
	records: { value: string }[];
	type: string;
}

export interface HetznerGameDnsOptions {
	/** The normalized platform DNS domain (`GS_DNS_ZONE`). */
	readonly domain: string;
	readonly fetch?: FetchLike;
	/** Resolves the zone holding `domain` (`lookupZone` in production). */
	readonly resolveZone: () => Promise<ResolvedZone>;
	/** `HCLOUD_TOKEN` (the zone lives in the customer project, as for Hetzner servers). */
	readonly token: string;
}

const key = (name: string, type: string): string => `${name}/${type}`;

/** {@link GameDns} on the Hetzner DNS API (record sets labelled per server). */
export class HetznerGameDns implements GameDns {
	private readonly options: HetznerGameDnsOptions;
	private zone: ResolvedZone | null = null;

	constructor(options: HetznerGameDnsOptions) {
		this.options = options;
	}

	async apply(
		target: GameDnsTarget,
		addresses: { ipv4: string; ipv6: string | null }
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
		const wanted = new Set(desired.map((record) => key(record.name, record.type)));
		for (const rrset of existing) {
			if (!wanted.has(key(rrset.name, rrset.type))) {
				// biome-ignore lint/performance/noAwaitInLoops: a handful of record sets, one at a time
				await this.delete(zone, rrset);
			}
		}
		for (const record of desired) {
			const value = recordValue(record, addresses);
			const current = existing.find(
				(rrset) => rrset.name === record.name && rrset.type === record.type
			);
			// biome-ignore lint/performance/noAwaitInLoops: a handful of record sets, one at a time
			await this.upsert(zone, record, value, current, target.serverId);
		}
		return platformHostname(this.options.domain, target.slug, target.label);
	}

	async remove(target: Pick<GameDnsTarget, "serverId">): Promise<void> {
		const zone = await this.resolvedZone();
		for (const rrset of await this.listFor(zone, target.serverId)) {
			// biome-ignore lint/performance/noAwaitInLoops: a handful of record sets, one at a time
			await this.delete(zone, rrset);
		}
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
			{ label_selector: labelSelector({ [DNS_SERVER_LABEL]: serverId }) }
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
				labels: { [DNS_SERVER_LABEL]: serverId },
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

	private delete(zone: ResolvedZone, rrset: RrSet): Promise<void> {
		return hetznerDelete(
			`/zones/${zone.zoneId}/rrsets/${encodeURIComponent(rrset.name)}/${rrset.type}`,
			this.client()
		);
	}
}

function recordValue(
	record: DnsRecordPlan,
	addresses: { ipv4: string; ipv6: string | null }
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

