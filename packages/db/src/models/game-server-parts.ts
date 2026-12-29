import type {
	AdminServerProvider,
	ServerInbound,
} from "@alchemy/shared/admin-servers";
import type { CustomDomainStatus } from "@alchemy/shared/domains";
import type { AgentInfo } from "@alchemy/shared/fleet";
import type { WakeSource } from "@alchemy/shared/observability";
import type { PlanId } from "@alchemy/shared/plans";

/**
 * Sub-document shapes of `GameServerFields`: EULA, quarantine, capacity
 * wait, Hetzner resources, custom domains, trial, ownership transfer, wake
 * request, last crash and agent info. The schema lives in game-server.model.
 */

/** v5 B7: who accepted the game's EULA (absent on pre-v5 servers = legacy). */
export interface GameServerEula {
	acceptedAt: Date | null;
	acceptedBy: string | null;
}

/** v5 M4: an operator quarantine of the server's wake address. */
export interface GameServerQuarantine {
	at: Date;
	/** Operator email (or "admin-token"). */
	by: string;
	reason: string | null;
}

/**
 * v5 B3: a wake waiting for Hetzner capacity (retries after 5, 15 and 60
 * minutes, then a CPX fallback). No running minutes are billed meanwhile.
 */
export interface GameServerWakeCapacity {
	/** Capacity failures of the current wake. */
	attempts: number;
	/** When the owner was notified (`server.wake_failed_capacity`). */
	notifiedAt: Date | null;
	/** First capacity failure of the current wake. */
	since: Date;
}

/**
 * Issue #99: where a Value server's compute is. It starts on an Azure Spot
 * VM of the offer's cheapest Spot size in stock; when Azure takes the Spot
 * capacity back (or a start finds none), the server moves to regular
 * capacity of the offer's regular size and keeps the Value price.
 */
export interface GameServerValueCapacity {
	/** When Azure last took the Spot capacity back; null: never. */
	evictedAt: Date | null;
	/** Times Azure took the Spot capacity back. */
	evictions: number;
	/** The Azure size the VM runs (or will run) on. */
	size: string;
	/** "azure-spot" or "azure-regular" (`ValueSource`). */
	source: "azure-regular" | "azure-spot";
}

export interface GameServerHetzner {
	firewallId: string | null;
	/** Floating IPv4 resource id (stack output `floatingIpId`). */
	floatingIpId: string | null;
	/**
	 * v7 L5: SHA256 fingerprint of the VM's pinned SSH host key (stack output
	 * `hostKeyFingerprint`, INFRA_HOST_KEYS); null / absent when unpinned.
	 */
	hostKeyFingerprint?: string | null;
	serverId: string | null;
	/** Current data Volume size in GB (stack output `volumeGb`); only grows. */
	volumeGb: number | null;
	volumeId: string | null;
}

/** A customer domain pointing at the server (v4 F5). */
export interface CustomDomainFields {
	createdAt: Date;
	/** Consecutive failed re-checks of a verified domain. */
	failures: number;
	/** Lowercase FQDN, unique across servers. */
	host: string;
	lastCheckedAt: Date | null;
	lastError: string | null;
	status: CustomDomainStatus;
	verifiedAt: Date | null;
	/** Random token of the `_alchemy-verify` TXT record. */
	verifyToken: string;
}

/** Free-trial state of a server (v4 F10); null for paid servers. */
export interface GameServerTrial {
	active: boolean;
	/** When the inactivity warning was sent (null: not warned for the current idle period). */
	deletionWarnedAt: Date | null;
	/** Snapshot of the owner's remaining free minutes (DTO; updated by the meter). */
	freeMinutesRemaining: number;
	/** Last running minute (inactivity deletion counts from here). */
	lastActiveAt: Date | null;
	/** Running minutes up to here were charged to the owner's free hours. */
	meteredThrough: Date | null;
	/** Plan the owner upgrades to through a pending checkout (subscription billing). */
	upgradePlanId: PlanId | null;
}

/**
 * A pending ownership transfer: the owner offered the server to the member
 * `toUserId`, who has until `expiresAt` to accept. Cleared when it is
 * accepted (in the same update that changes `userId`), canceled or declined.
 */
export interface GameServerOwnershipTransfer {
	/**
	 * Paid server: the target's checkout (`metadata.kind = "transfer"`). The
	 * webhook moves the server only for a payment of this checkout by the
	 * target. Absent until the target accepts.
	 */
	checkoutId?: string | null;
	/** Paid server: the open checkout's page, offered again on a retry. */
	checkoutUrl?: string | null;
	expiresAt: Date;
	/** Random id of this offer (paid servers; the checkout's metadata names it). */
	id?: string;
	/** Paid server: how the target pays (absent: free, moves on accept). */
	payment?: "subscription" | "usage";
	/** Paid server: the plan the target's checkout pays for. */
	planId?: string;
	startedAt: Date;
	/** `awaiting_payment` once the target's checkout is open. */
	status?: "offered" | "awaiting_payment";
	toUserId: string;
}

/** v6 L13: an open wake request (see `GameServerFields.wakeRequest`). */
export interface GameServerWakeRequest {
	/** When the wake was requested (the wake job was queued). */
	at: Date;
	source: WakeSource;
}

/** v7 P1: `GameServer.lastCrash` (denormalised from the newest `CrashIncident`). */
export interface GameServerLastCrash {
	at: Date;
	/** `CrashIncident` id. */
	id: string;
	lastAt: Date;
	signatureIds: string[];
	state: "crashed" | "crash_loop";
}

/** `GameServer.agent` (v4 F4): persisted from the last hello / health event. */
export type GameServerAgentInfo = Omit<
	AgentInfo,
	"connectedAt" | "egressCheckedAt"
> & {
	connectedAt: Date;
	egressCheckedAt: Date | null;
	/**
	 * Since when (ms) the agent's protected file names apply; null: it has
	 * none, absent: an older agent. Read for adopted servers only.
	 */
	hiddenNamesSince?: number | null;
	/** SFTP host key fingerprint last reported by the agent (F9). */
	sftpFingerprint?: string | null;
};

/**
 * An operator-created server outside checkout and billing
 * (`POST /api/admin/servers`): runs on `provider`'s `region` and `size`
 * instead of the plan's Hetzner server type.
 */
export interface GameServerComplimentary {
	/**
	 * The `inbound` the provider's firewall is known to have. Null while the
	 * ports are being opened; absent until a job applied `inbound`.
	 */
	appliedInbound?: ServerInbound | null;
	createdAt: Date;
	/** Email of the operator who created it. */
	createdBy: string;
	/** The API key that created it; that key reaches this server. */
	createdByKeyId?: string;
	/**
	 * Whether players should reach it; `appliedInbound` says whether the
	 * firewall is there yet. Absent: open since its creation, with no
	 * security group of its own unless `AZURE_NODE_NSG=node`.
	 */
	inbound?: ServerInbound;
	provider: AdminServerProvider;
	/** Azure region (`southeastasia`) or Hetzner location (`hel1`). */
	region: string;
	/** Azure VM size or Hetzner server type. */
	size: string;
	/**
	 * vCPUs of `size` (absent on servers created before it was stored). The
	 * game's CPU limit is capped to it: the plan is picked by memory, and
	 * docker refuses `--cpus` above the VM's CPU count.
	 */
	vcpu?: number;
}

/**
 * A machine Alchemy did not create (run by systemd, not by a provider job)
 * whose agent was installed by hand, so it can be watched and managed
 * through the API. Alchemy never bills, meters, suspends, hibernates,
 * wakes, redeploys or deletes it; an operator detaches it instead.
 */
export interface GameServerAdopted {
	at: Date;
	/** Email of the operator who adopted it. */
	by: string;
	/** The API key that adopted it; of all keys, only that one detaches it. */
	byKeyId?: string;
	/** `uid:gid` the game files belong to; absent: the game's default. */
	fileOwner?: string;
	note?: string;
	/** Ports the game listens on, as the operator gave them (a record only). */
	ports?: { port: number; protocol: "tcp" | "udp" }[];
	/** The machine's cloud region, as the operator gave it. */
	region?: string;
	/** systemd unit that runs the game (`tf2.service`). */
	unit: string;
}
